import {
  checkRemoval,
  checkRoleChange,
  type MemberChangeResult,
  ROLES,
} from "@commitpano/shared";
import { Router } from "express";
import { z } from "zod";
import {
  forbidden,
  isUuid,
  loadMembership,
  notFound,
  requireRole,
} from "./access.js";
import { prisma } from "./db.js";
import { HttpError } from "./errors.js";
import type { Prisma } from "./generated/prisma/client.js";
import { leaveWorkspaceRooms } from "./realtime.js";
import { requireAuth } from "./session.js";
import { parse } from "./validate.js";

export const membersRouter = Router();

membersRouter.use("/workspaces", requireAuth);

// Üye listesinde e-posta yok: takım arkadaşının adresini görmek gerekmiyor.
const memberSelect = {
  role: true,
  createdAt: true,
  user: { select: { id: true, name: true, username: true, avatarUrl: true } },
} satisfies Prisma.MembershipSelect;

type MemberRow = Prisma.MembershipGetPayload<{ select: typeof memberSelect }>;

function toMember({ user, role, createdAt }: MemberRow) {
  return { ...user, role, joinedAt: createdAt };
}

const updateMemberSchema = z.object({ role: z.enum(ROLES) });

// Değişiklikten önce, kilit altında okunan güncel durum.
async function readMemberState(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  actorId: string,
  targetId: string,
) {
  // Aynı çalışma alanındaki üyelik değişikliklerini sıraya sokar: iki owner aynı anda
  // birbirini düşürürse ikisi de "2 owner var" görüp çalışma alanını sahipsiz bırakamaz.
  // İkinci işlem, birincinin commit'ini bekler ve owner sayısını güncel haliyle okur.
  // FOR NO KEY UPDATE (FOR UPDATE değil): iki değişiklik yine birbirini bekler, ama bu
  // çalışma alanına FK ile bağlanan eklemeler (davet kabulü, proje oluşturma) beklemez.
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM workspaces WHERE id = ${workspaceId}::uuid FOR NO KEY UPDATE`;
  if (locked.length === 0) throw notFound();

  // Rolleri kilitten sonra yeniden oku: middleware'in okuduğu rol arada değişmiş olabilir.
  const find = (userId: string) =>
    tx.membership.findUnique({
      where: { userId_workspaceId: { userId, workspaceId } },
      select: { role: true },
    });
  const actor = await find(actorId);
  const target = actorId === targetId ? actor : await find(targetId);
  if (!actor || !target) throw notFound();

  const ownerCount = await tx.membership.count({
    where: { workspaceId, role: "owner" },
  });
  return { actorRole: actor.role, targetRole: target.role, ownerCount };
}

function assertAllowed(result: MemberChangeResult): void {
  if (result === "forbidden") {
    throw forbidden();
  }
  if (result === "last_owner") {
    throw new HttpError(
      409,
      "CONFLICT",
      "Çalışma alanının son owner'ı; önce başka birini owner yapın",
    );
  }
}

// Her üye (viewer dahil) listeyi görür.
membersRouter.get(
  "/workspaces/:id/members",
  loadMembership,
  async (req, res) => {
    const members = await prisma.membership.findMany({
      where: { workspaceId: req.membership!.workspaceId },
      select: memberSelect,
      orderBy: { createdAt: "asc" },
    });
    res.json({ members: members.map(toMember) });
  },
);

// Rol değiştirme. Kurallar (admin+, owner'a sadece owner dokunur, son owner) checkRoleChange'de.
// requireRole("admin") burada ön eleme: yetkisiz kullanıcı kilit almasın, geçersiz
// gövdede de 400 değil 403 alsın. Asıl karar kilit altında, güncel rolle veriliyor.
// (DELETE'te yok: herkes kendi üyeliğinden ayrılabilir.)
membersRouter.patch(
  "/workspaces/:id/members/:userId",
  loadMembership,
  requireRole("admin"),
  async (req, res) => {
    const { role: newRole } = parse(updateMemberSchema, req.body);
    const { workspaceId, userId: actorId } = req.membership!;
    const targetId = req.params.userId;
    if (!isUuid(targetId)) throw notFound();

    const member = await prisma.$transaction(async (tx) => {
      const state = await readMemberState(tx, workspaceId, actorId, targetId);
      assertAllowed(checkRoleChange({ ...state, newRole }));
      return tx.membership.update({
        where: { userId_workspaceId: { userId: targetId, workspaceId } },
        data: { role: newRole },
        select: memberSelect,
      });
    });
    res.json({ member: toMember(member) });
  },
);

// Üye çıkarma ya da (kendi ID'siyle) ayrılma. Kurallar checkRemoval'da.
membersRouter.delete(
  "/workspaces/:id/members/:userId",
  loadMembership,
  async (req, res) => {
    const { workspaceId, userId: actorId } = req.membership!;
    const targetId = req.params.userId;
    if (!isUuid(targetId)) throw notFound();

    await prisma.$transaction(async (tx) => {
      const state = await readMemberState(tx, workspaceId, actorId, targetId);
      assertAllowed(checkRemoval({ ...state, isSelf: actorId === targetId }));
      await tx.membership.delete({
        where: { userId_workspaceId: { userId: targetId, workspaceId } },
      });
    });
    // Üyelik silindikten sonra: arada katılma denemesi olursa veritabanı zaten reddeder.
    await leaveWorkspaceRooms(targetId, workspaceId);
    res.status(204).end();
  },
);
