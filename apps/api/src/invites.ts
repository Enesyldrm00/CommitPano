import { createHash, randomBytes } from "node:crypto";
import { hasRole, type Role } from "@commitpano/shared";
import { Router } from "express";
import { z } from "zod";
import { loadMembership, notFound, requireRole } from "./access.js";
import { config } from "./config.js";
import { isForeignKeyViolation, isUniqueViolation, prisma } from "./db.js";
import { HttpError } from "./errors.js";
import { inviteAcceptRateLimit, inviteCreateRateLimit } from "./rate-limit.js";
import { requireAuth } from "./session.js";
import { parse } from "./validate.js";

export const invitesRouter = Router();

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 gün

// Davetle owner verilemez (ROADMAP Bölüm 6); owner'lık sadece rol değiştirmeyle.
const createInviteSchema = z.object({
  role: z.enum(["viewer", "member", "admin"]),
});

// Veritabanında token'ın kendisi değil SHA-256 hash'i durur: veritabanı sızsa da
// geçerli davet linki üretilemez. Token 32 bayt rastgele olduğu için tuz gerekmez
// (şifre gibi tahmin edilebilir değil, sözlük saldırısı işe yaramaz) ve hash'le
// doğrudan arama yapılabilir.
// 32 bayt base64url ile 43 karakter.
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function inviteGone(): HttpError {
  return new HttpError(410, "GONE", "Davetin süresi dolmuş ya da kullanılmış");
}

invitesRouter.post(
  "/workspaces/:id/invites",
  requireAuth,
  inviteCreateRateLimit,
  loadMembership,
  requireRole("admin"),
  async (req, res) => {
    const { role } = parse(createInviteSchema, req.body);
    const { workspaceId, userId } = req.membership!;

    // 32 bayt (256 bit) rastgele; base64url URL'de kaçış gerektirmez.
    const token = randomBytes(32).toString("base64url");
    const invite = await prisma.invite.create({
      data: {
        workspaceId,
        role,
        tokenHash: hashToken(token),
        createdById: userId,
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      },
      select: { id: true, role: true, expiresAt: true },
    });

    // Link sadece bu yanıtta var; sonradan veritabanından geri üretilemez.
    res.status(201).json({
      invite: { ...invite, url: `${config.WEB_ORIGIN}/invite/${token}` },
    });
  },
);

invitesRouter.post(
  "/invites/:token/accept",
  requireAuth,
  inviteAcceptRateLimit,
  async (req, res) => {
    const userId = req.session.userId!;
    const token = req.params.token;
    // Biçimi tutmayan token hiçbir davete karşılık gelemez; veritabanına hiç sorma.
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) {
      throw notFound();
    }
    const invite = await prisma.invite.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        id: true,
        workspaceId: true,
        role: true,
        createdById: true,
        usedAt: true,
        expiresAt: true,
      },
    });
    if (!invite) throw notFound();
    if (invite.usedAt || invite.expiresAt <= new Date()) throw inviteGone();

    try {
      // Üyelik ve "kullanıldı" işareti aynı transaction'da: biri olmazsa ikisi de olmaz.
      await prisma.$transaction(async (tx) => {
        // Daveti oluşturan hâlâ admin+ olmalı: çıkarılan ya da rolü düşürülen biri
        // önceden aldığı linkle başka bir hesaptan geri giremesin. FOR SHARE: aynı anda
        // çalışan çıkarma/rol değişikliği ya önce biter (burada görülür) ya da bu
        // transaction'ın bitmesini bekler.
        const [creator] = await tx.$queryRaw<{ role: Role }[]>`
          SELECT role FROM memberships
          WHERE workspace_id = ${invite.workspaceId}::uuid
            AND user_id = ${invite.createdById}::uuid
          FOR SHARE`;
        if (!creator || !hasRole(creator.role, "admin")) {
          throw new HttpError(410, "GONE", "Bu davet artık geçerli değil");
        }

        await tx.membership.create({
          data: { workspaceId: invite.workspaceId, userId, role: invite.role },
        });
        // Koşullu güncelleme: yukarıdaki kontrolden sonra başka bir istek daveti
        // kullanmış olabilir. Aynı anda iki kabulde ikincisi satır kilidini bekler,
        // sonra used_at artık null olmadığı için 0 satır günceller → 410, üyeliği geri alınır.
        const { count } = await tx.invite.updateMany({
          where: { id: invite.id, usedAt: null, expiresAt: { gt: new Date() } },
          data: { usedAt: new Date() },
        });
        if (count === 0) throw inviteGone();
      });
    } catch (err) {
      // Zaten üye: davet harcanmaz (transaction geri alındı), başkası kullanabilir.
      if (isUniqueViolation(err)) {
        throw new HttpError(
          409,
          "CONFLICT",
          "Bu çalışma alanının zaten üyesisiniz",
        );
      }
      // Davet okunduktan sonra çalışma alanı silindi (davet de cascade ile gitti).
      if (isForeignKeyViolation(err)) throw notFound();
      throw err;
    }

    const workspace = await prisma.workspace.findUnique({
      where: { id: invite.workspaceId },
      select: { id: true, name: true, slug: true, createdAt: true },
    });
    // Katıldıktan hemen sonra çalışma alanı silinmiş olabilir.
    if (!workspace) throw notFound();
    res.json({ workspace: { ...workspace, role: invite.role } });
  },
);
