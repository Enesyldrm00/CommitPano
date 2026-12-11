import { createHash } from "node:crypto";
import type { Role } from "@commitpano/shared";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { signUp, type TestUser } from "../test/helpers.js";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { prisma } from "./db.js";

const app = createApp();

let ayse: TestUser;
let workspaceId: string;

beforeEach(async () => {
  ayse = await signUp(app, "Ayse");
  const res = await request(app)
    .post("/workspaces")
    .set("Cookie", ayse.cookie)
    .send({ name: "Acme", slug: "acme" });
  workspaceId = res.body.workspace.id as string;
});

function createInvite(actor: TestUser, role: string) {
  return request(app)
    .post(`/workspaces/${workspaceId}/invites`)
    .set("Cookie", actor.cookie)
    .send({ role });
}

// Ayşe'nin (owner) oluşturduğu davetin token'ı (linkin son parçası).
async function inviteToken(role: Role = "member"): Promise<string> {
  const res = await createInvite(ayse, role);
  return (res.body.invite.url as string).split("/invite/")[1]!;
}

function accept(user: TestUser, token: string) {
  return request(app)
    .post(`/invites/${token}/accept`)
    .set("Cookie", user.cookie);
}

async function addMember(user: TestUser, role: Role) {
  await prisma.membership.create({
    data: { workspaceId, userId: user.id, role },
  });
}

describe("POST /workspaces/:id/invites", () => {
  it("admin davet linki oluşturur; 7 gün geçerli", async () => {
    const admin = await signUp(app, "Admin");
    await addMember(admin, "admin");

    const res = await createInvite(admin, "member");

    expect(res.status).toBe(201);
    expect(res.body.invite).toEqual({
      id: expect.any(String),
      role: "member",
      expiresAt: expect.any(String),
      url: expect.stringMatching(
        new RegExp(`^${config.WEB_ORIGIN}/invite/[A-Za-z0-9_-]{43}$`),
      ),
    });
    const ttl =
      new Date(res.body.invite.expiresAt as string).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(7 * 24 * 3600_000 - 60_000);
    expect(ttl).toBeLessThanOrEqual(7 * 24 * 3600_000);
  });

  it("veritabanında token değil SHA-256 hash'i durur", async () => {
    const token = await inviteToken();

    const invite = await prisma.invite.findFirstOrThrow();
    expect(invite.tokenHash).toBe(
      createHash("sha256").update(token).digest("hex"),
    );
    expect(JSON.stringify(invite)).not.toContain(token);
  });

  it("her davet farklı token alır", async () => {
    const a = await inviteToken();
    const b = await inviteToken();

    expect(a).not.toBe(b);
  });

  it("owner rolüyle davet 400", async () => {
    const res = await createInvite(ayse, "owner");

    expect(res.status).toBe(400);
    expect(await prisma.invite.count()).toBe(0);
  });

  it.each<Role>(["member", "viewer"])(
    "%s davet oluşturamaz (403)",
    async (role) => {
      const user = await signUp(app, "Mehmet");
      await addMember(user, role);

      const res = await createInvite(user, "viewer");

      expect(res.status).toBe(403);
      expect(await prisma.invite.count()).toBe(0);
    },
  );

  it("üye olmayana 404", async () => {
    const yabanci = await signUp(app, "Yabanci");

    const res = await createInvite(yabanci, "viewer");

    expect(res.status).toBe(404);
  });

  it("oturumsuz 401", async () => {
    const res = await request(app)
      .post(`/workspaces/${workspaceId}/invites`)
      .send({ role: "member" });

    expect(res.status).toBe(401);
  });

  it("21. davet 429 (15 dakikada 20)", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await createInvite(ayse, "member")).status).toBe(201);
    }

    const res = await createInvite(ayse, "member");

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("RATE_LIMITED");
  });
});

describe("POST /invites/:token/accept", () => {
  it("davetteki rolle üye yapar ve daveti kullanılmış işaretler", async () => {
    const token = await inviteToken("admin");
    const mehmet = await signUp(app, "Mehmet");

    const res = await accept(mehmet, token);

    expect(res.status).toBe(200);
    expect(res.body.workspace).toMatchObject({
      id: workspaceId,
      slug: "acme",
      role: "admin",
    });
    const m = await prisma.membership.findUniqueOrThrow({
      where: { userId_workspaceId: { userId: mehmet.id, workspaceId } },
    });
    expect(m.role).toBe("admin");
    expect((await prisma.invite.findFirstOrThrow()).usedAt).not.toBeNull();
  });

  it("kullanılmış davet 410", async () => {
    const token = await inviteToken();
    await accept(await signUp(app, "Mehmet"), token);

    const res = await accept(await signUp(app, "Zeynep"), token);

    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe("GONE");
  });

  it("süresi geçmiş davet 410, üyelik oluşmaz", async () => {
    const token = await inviteToken();
    await prisma.invite.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const mehmet = await signUp(app, "Mehmet");

    const res = await accept(mehmet, token);

    expect(res.status).toBe(410);
    expect(
      await prisma.membership.count({ where: { userId: mehmet.id } }),
    ).toBe(0);
  });

  it("zaten üye 409 ve davet harcanmaz", async () => {
    const token = await inviteToken();

    const res = await accept(ayse, token);

    expect(res.status).toBe(409);
    expect((await prisma.invite.findFirstOrThrow()).usedAt).toBeNull();
    // Rolü davetteki role düşmedi.
    const m = await prisma.membership.findUniqueOrThrow({
      where: { userId_workspaceId: { userId: ayse.id, workspaceId } },
    });
    expect(m.role).toBe("owner");
    // Davet başkası tarafından hâlâ kullanılabilir.
    expect((await accept(await signUp(app, "Mehmet"), token)).status).toBe(200);
  });

  it("bilinmeyen token 404", async () => {
    const res = await accept(ayse, "A".repeat(43));

    expect(res.status).toBe(404);
  });

  it("biçimi bozuk token 404", async () => {
    const res = await accept(ayse, "kisa");

    expect(res.status).toBe(404);
  });

  it("oturumsuz 401 ve davet harcanmaz", async () => {
    const token = await inviteToken();

    const res = await request(app).post(`/invites/${token}/accept`);

    expect(res.status).toBe(401);
    expect((await prisma.invite.findFirstOrThrow()).usedAt).toBeNull();
  });

  it("aynı token'ı iki kişi aynı anda kabul eder: yalnızca biri üye olur", async () => {
    const token = await inviteToken();
    const mehmet = await signUp(app, "Mehmet");
    const zeynep = await signUp(app, "Zeynep");

    const results = await Promise.all([
      accept(mehmet, token),
      accept(zeynep, token),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 410]);
    // Ayşe (owner) + tek yeni üye.
    expect(await prisma.membership.count({ where: { workspaceId } })).toBe(2);
  });

  it("aynı kişi aynı token'ı aynı anda iki kez kabul eder: tek üyelik", async () => {
    const token = await inviteToken();
    const mehmet = await signUp(app, "Mehmet");

    const results = await Promise.all([
      accept(mehmet, token),
      accept(mehmet, token),
    ]);

    expect(results.map((r) => r.status)).toContain(200);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await prisma.membership.count({ where: { workspaceId } })).toBe(2);
  });

  it("11. kabul denemesi 429 (15 dakikada 10)", async () => {
    for (let i = 0; i < 10; i++) {
      expect((await accept(ayse, "A".repeat(43))).status).toBe(404);
    }

    const res = await accept(ayse, "A".repeat(43));

    expect(res.status).toBe(429);
  });
});
