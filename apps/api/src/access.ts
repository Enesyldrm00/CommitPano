import { hasRole, type Role } from "@commitpano/shared";
import type { RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "./db.js";
import { HttpError } from "./errors.js";

// Yetki katmanı (ROADMAP Bölüm 6): üye değilse 404, rolü yetmiyorsa 403.

// Express'in Request tipine alan ekleme (@types/express bu global arayüzle genişletilir).
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express tiplerini genişletmenin tek yolu
  namespace Express {
    interface Request {
      // loadMembership'in yüklediği, oturumdaki kullanıcının bu çalışma alanındaki üyeliği.
      membership?: { workspaceId: string; userId: string; role: Role };
    }
  }
}

// Kaynağın varlığı sızmasın: "yok" ile "üye değilsin" aynı yanıt.
export function notFound(): HttpError {
  return new HttpError(404, "NOT_FOUND", "Kaynak bulunamadı");
}

// Geçersiz UUID de 404: öyle bir kaynak olamaz; 400 dönmek ID biçimi hakkında
// bilgi vermekten öte işe yaramaz.
const uuid = z.uuid();
export function isUuid(value: unknown): value is string {
  return uuid.safeParse(value).success;
}

// Oturumdaki kullanıcının `:id` parametresindeki çalışma alanındaki üyeliğini yükler.
// requireAuth'tan sonra çalışır. Rol oturumdan değil her istekte veritabanından okunur:
// rolü düşürülen ya da çıkarılan kişi eski yetkisiyle devam edemez.
export const loadMembership: RequestHandler = async (req, _res, next) => {
  const workspaceId = req.params.id;
  if (!isUuid(workspaceId)) throw notFound();

  const membership = await prisma.membership.findUnique({
    where: {
      userId_workspaceId: { userId: req.session.userId!, workspaceId },
    },
    select: { workspaceId: true, userId: true, role: true },
  });
  if (!membership) throw notFound();

  req.membership = membership;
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
      throw new HttpError(403, "FORBIDDEN", "Bu işlem için yetkiniz yok");
    }
    next();
  };
}
