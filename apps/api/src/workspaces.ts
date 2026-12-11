import type { Role } from "@commitpano/shared";
import { Router } from "express";
import { z } from "zod";
import { loadMembership, notFound, requireRole } from "./access.js";
import { isForeignKeyViolation, isUniqueViolation, prisma } from "./db.js";
import { HttpError } from "./errors.js";
import { logOut, requireAuth } from "./session.js";
import { parse } from "./validate.js";

export const workspacesRouter = Router();

// Bu router'daki her uç oturum ister.
workspacesRouter.use("/workspaces", requireAuth);

const workspaceSelect = {
  id: true,
  name: true,
  slug: true,
  createdAt: true,
} as const;

const nameSchema = z.string().trim().min(1).max(100);
// URL'de kullanılabilecek kısa ad: küçük harf, rakam ve tek tire (ör. "acme-yazilim").
const slugSchema = z
  .string()
  .min(3)
  .max(40)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    error: "Sadece küçük harf, rakam ve tek tire kullanılabilir",
  });

const createWorkspaceSchema = z.object({ name: nameSchema, slug: slugSchema });

const updateWorkspaceSchema = z
  .object({ name: nameSchema, slug: slugSchema })
  .partial()
  // Boş gövdeyle PATCH anlamsız; hata olarak dön.
  .refine((body) => Object.keys(body).length > 0, {
    error: "En az bir alan gönderilmeli",
  });

function slugTaken(): HttpError {
  return new HttpError(409, "CONFLICT", "Bu kısa ad alınmış");
}

type WorkspaceRow = { id: string; name: string; slug: string; createdAt: Date };

// İstemci her çalışma alanında kendi rolünü de bilsin (hangi butonları göstereceği buna bağlı).
function toWorkspace(workspace: WorkspaceRow, role: Role) {
  return { ...workspace, role };
}

// Kullanıcının üyesi olduğu çalışma alanları; başkalarınınki hiç görünmez.
workspacesRouter.get("/workspaces", async (req, res) => {
  const memberships = await prisma.membership.findMany({
    where: { userId: req.session.userId! },
    select: { role: true, workspace: { select: workspaceSelect } },
    orderBy: { workspace: { name: "asc" } },
  });
  res.json({
    workspaces: memberships.map((m) => toWorkspace(m.workspace, m.role)),
  });
});

workspacesRouter.post("/workspaces", async (req, res) => {
  const body = parse(createWorkspaceSchema, req.body);

  try {
    // Çalışma alanı ve oluşturanın owner üyeliği tek sorguda (iç içe create
    // tek transaction): sahipsiz çalışma alanı kalamaz.
    const workspace = await prisma.workspace.create({
      data: {
        ...body,
        memberships: { create: { userId: req.session.userId!, role: "owner" } },
      },
      select: workspaceSelect,
    });
    res.status(201).json({ workspace: toWorkspace(workspace, "owner") });
  } catch (err) {
    // Slug'ı önceden sorgulamak yarışa açık olurdu; unique kısıtı tek doğru kaynak.
    if (isUniqueViolation(err)) throw slugTaken();
    // Oturumdaki kullanıcı silinmiş: üyelik bağlanacak satırı bulamaz. /me gibi
    // oturumu silip 401 döner.
    if (isForeignKeyViolation(err)) {
      await logOut(req, res);
      throw new HttpError(401, "UNAUTHORIZED", "Oturum açmanız gerekiyor");
    }
    throw err;
  }
});

workspacesRouter.get("/workspaces/:id", loadMembership, async (req, res) => {
  const { workspaceId, role } = req.membership!;
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: workspaceSelect,
  });
  // Üyelik okunduktan hemen sonra başka bir istek çalışma alanını silmiş olabilir.
  if (!workspace) throw notFound();
  res.json({ workspace: toWorkspace(workspace, role) });
});

workspacesRouter.patch(
  "/workspaces/:id",
  loadMembership,
  requireRole("admin"),
  async (req, res) => {
    const body = parse(updateWorkspaceSchema, req.body);
    const { workspaceId, role } = req.membership!;

    try {
      const workspace = await prisma.workspace.update({
        where: { id: workspaceId },
        data: body,
        select: workspaceSelect,
      });
      res.json({ workspace: toWorkspace(workspace, role) });
    } catch (err) {
      if (isUniqueViolation(err)) throw slugTaken();
      throw err;
    }
  },
);

// Geri alınamaz: projeler, görevler, davetler, üyelikler... hepsi cascade ile silinir
// (şemada onDelete: Cascade). Sadece owner.
workspacesRouter.delete(
  "/workspaces/:id",
  loadMembership,
  requireRole("owner"),
  async (req, res) => {
    await prisma.workspace.delete({
      where: { id: req.membership!.workspaceId },
    });
    res.status(204).end();
  },
);
