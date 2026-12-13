import { hasRole, type Role } from "@commitpano/shared";
import type { Request, RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "./db.js";
import { HttpError } from "./errors.js";
import type { Prisma } from "./generated/prisma/client.js";

// Yetki katmanı (ROADMAP Bölüm 6): üye değilse 404, rolü yetmiyorsa 403.

// Express'in Request tipine alan ekleme (@types/express bu global arayüzle genişletilir).
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express tiplerini genişletmenin tek yolu
  namespace Express {
    interface Request {
      // loadMembership'in yüklediği, oturumdaki kullanıcının bu çalışma alanındaki üyeliği.
      membership?: { workspaceId: string; userId: string; role: Role };
      // loadProjectMembership'in doğruladığı (UUID, üyesi olunan) proje ID'si.
      projectId?: string;
      // loadLabelMembership'in doğruladığı etiket ID'si.
      labelId?: string;
      // loadIssueMembership'in doğruladığı görev ID'si.
      issueId?: string;
      // loadCommentMembership'in doğruladığı yorum ID'si.
      commentId?: string;
    }
  }
}

// Kaynağın varlığı sızmasın: "yok" ile "üye değilsin" aynı yanıt.
export function notFound(): HttpError {
  return new HttpError(404, "NOT_FOUND", "Kaynak bulunamadı");
}

export function forbidden(): HttpError {
  return new HttpError(403, "FORBIDDEN", "Bu işlem için yetkiniz yok");
}

// Geçersiz UUID de 404: öyle bir kaynak olamaz; 400 dönmek ID biçimi hakkında
// bilgi vermekten öte işe yaramaz.
const uuid = z.uuid();
export function isUuid(value: unknown): value is string {
  return uuid.safeParse(value).success;
}

// Oturumdaki kullanıcının, `where`'e uyan çalışma alanındaki üyeliğini req.membership'e yazar;
// yoksa 404. Rol oturumdan değil her istekte veritabanından okunur: rolü düşürülen
// ya da çıkarılan kişi eski yetkisiyle devam edemez.
async function attachMembership(
  req: Request,
  where: Prisma.MembershipWhereInput,
): Promise<void> {
  const membership = await prisma.membership.findFirst({
    where: { ...where, userId: req.session.userId! },
    select: { workspaceId: true, userId: true, role: true },
  });
  if (!membership) throw notFound();
  req.membership = membership;
}

// `:id` bir çalışma alanı ID'si. requireAuth'tan sonra çalışır.
export const loadMembership: RequestHandler = async (req, _res, next) => {
  const workspaceId = req.params.id;
  if (!isUuid(workspaceId)) throw notFound();
  await attachMembership(req, { workspaceId });
  next();
};

// `:id` bir proje ID'si: üyelik, projenin bağlı olduğu çalışma alanında aranır.
// Tek sorgu: proje yoksa da, başka çalışma alanındaysa da sonuç aynı (404).
export const loadProjectMembership: RequestHandler = async (
  req,
  _res,
  next,
) => {
  const projectId = req.params.id;
  if (!isUuid(projectId)) throw notFound();
  await attachMembership(req, {
    workspace: { projects: { some: { id: projectId } } },
  });
  req.projectId = projectId;
  next();
};

// `:id` bir etiket ID'si: etiket → proje → çalışma alanı üyeliği, yine tek sorgu.
export const loadLabelMembership: RequestHandler = async (req, _res, next) => {
  const labelId = req.params.id;
  if (!isUuid(labelId)) throw notFound();
  await attachMembership(req, {
    workspace: { projects: { some: { labels: { some: { id: labelId } } } } },
  });
  req.labelId = labelId;
  next();
};

// `:id` bir görev ID'si: görev → proje → çalışma alanı üyeliği, tek sorgu.
export const loadIssueMembership: RequestHandler = async (req, _res, next) => {
  const issueId = req.params.id;
  if (!isUuid(issueId)) throw notFound();
  await attachMembership(req, {
    workspace: { projects: { some: { issues: { some: { id: issueId } } } } },
  });
  req.issueId = issueId;
  next();
};

// `:id` bir yorum ID'si: yorum → görev → proje → çalışma alanı üyeliği, tek sorgu.
export const loadCommentMembership: RequestHandler = async (
  req,
  _res,
  next,
) => {
  const commentId = req.params.id;
  if (!isUuid(commentId)) throw notFound();
  await attachMembership(req, {
    workspace: {
      projects: {
        some: { issues: { some: { comments: { some: { id: commentId } } } } },
      },
    },
  });
  req.commentId = commentId;
  next();
};

// loadMembership'ten sonra: rol `min`'den düşükse 403. Üye olduğu zaten belli,
// kaynağın varlığını bilmesinde sakınca yok.
export function requireRole(min: Role): RequestHandler {
  return (req, _res, next) => {
    if (!req.membership) {
      // Programlama hatası: route'ta loadMembership unutulmuş. Sessizce geçmesin.
      throw new Error("requireRole, loadMembership'ten sonra kullanılmalı");
    }
    if (!hasRole(req.membership.role, min)) {
      throw forbidden();
    }
    next();
  };
}
