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

// Faz 1 sonu uç durumları.
describe("invite creation: edge cases", () => {
  it("admin may create an admin invite", async () => {
    const admin = await signUp(app, "Admin");
    await addMember(admin, "admin");

    const res = await createInvite(admin, "admin");

    expect(res.status).toBe(201);
    expect(res.body.invite.role).toBe("admin");
  });

  it.each([
    ["missing role", {}],
    ["unknown role", { role: "superadmin" }],
    ["role with different case", { role: "Member" }],
  ])("%s → 400 and no invite stored", async (_, body) => {
    const res = await request(app)
      .post(`/workspaces/${workspaceId}/invites`)
      .set("Cookie", ayse.cookie)
      .send(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(await prisma.invite.count()).toBe(0);
  });

  it("viewer with an owner-role body gets 403, not 400 (role checked first)", async () => {
    const viewer = await signUp(app, "Viewer");
    await addMember(viewer, "viewer");

    const res = await createInvite(viewer, "owner");

    expect(res.status).toBe(403);
    expect(await prisma.invite.count()).toBe(0);
  });

  it("response never exposes the stored token hash", async () => {
    const res = await createInvite(ayse, "member");
    const stored = await prisma.invite.findFirstOrThrow();

    expect(JSON.stringify(res.body)).not.toContain(stored.tokenHash);
  });

  it("invite URL token matches the 43-char base64url format accepted by /accept", async () => {
    const token = await inviteToken();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("invite acceptance: edge cases", () => {
  it("role sent in the accept body is ignored; the invite's role wins", async () => {
    const token = await inviteToken("viewer");
    const mehmet = await signUp(app, "Mehmet");

    const res = await request(app)
      .post(`/invites/${token}/accept`)
      .set("Cookie", mehmet.cookie)
      .send({
        role: "owner",
        workspaceId: "11111111-1111-4111-8111-111111111111",
      });

    expect(res.status).toBe(200);
    expect(res.body.workspace).toMatchObject({
      id: workspaceId,
      role: "viewer",
    });
    const m = await prisma.membership.findUniqueOrThrow({
      where: { userId_workspaceId: { userId: mehmet.id, workspaceId } },
    });
    expect(m.role).toBe("viewer");
  });

  it("invite still valid one minute before expiry is accepted", async () => {
    const token = await inviteToken();
    await prisma.invite.updateMany({
      data: { expiresAt: new Date(Date.now() + 60_000) },
    });

    const res = await accept(await signUp(app, "Mehmet"), token);

    expect(res.status).toBe(200);
  });

  it("expired invite stays unused (410 does not mark it used)", async () => {
    const token = await inviteToken();
    await prisma.invite.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    await accept(await signUp(app, "Mehmet"), token);

    expect((await prisma.invite.findFirstOrThrow()).usedAt).toBeNull();
  });

  it("the user who accepted cannot accept the same token again (410, not 409)", async () => {
    const token = await inviteToken();
    const mehmet = await signUp(app, "Mehmet");
    await accept(mehmet, token);

    const again = await accept(mehmet, token);

    expect(again.status).toBe(410);
  });

  it("invite of a deleted workspace is 404 and creates no membership", async () => {
    const token = await inviteToken();
    await request(app)
      .delete(`/workspaces/${workspaceId}`)
      .set("Cookie", ayse.cookie);
    const mehmet = await signUp(app, "Mehmet");

    const res = await accept(mehmet, token);

    expect(res.status).toBe(404);
    expect(
      await prisma.membership.count({ where: { userId: mehmet.id } }),
    ).toBe(0);
  });

  it("a removed member can rejoin with a fresh invite and gets the new invite's role", async () => {
    const mehmet = await signUp(app, "Mehmet");
    await addMember(mehmet, "admin");
    await request(app)
      .delete(`/workspaces/${workspaceId}/members/${mehmet.id}`)
      .set("Cookie", ayse.cookie);
    const token = await inviteToken("viewer");

    const res = await accept(mehmet, token);

    expect(res.status).toBe(200);
    expect(res.body.workspace.role).toBe("viewer");
  });

  it.each([
    ["44 chars", "A".repeat(44)],
    ["42 chars", "A".repeat(42)],
    ["43 chars with a dot", `${"A".repeat(42)}.`],
    ["43 chars with a plus", `${"A".repeat(42)}+`],
  ])(
    "token of the wrong shape (%s) is 404 and touches no invite",
    async (_, token) => {
      const valid = await inviteToken();

      const res = await accept(ayse, token);

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
      // Gerçek davet etkilenmedi.
      expect((await accept(await signUp(app, "Mehmet"), valid)).status).toBe(
        200,
      );
    },
  );

  it("a valid token with an extra character appended does not match the invite", async () => {
    const token = await inviteToken();

    const res = await accept(await signUp(app, "Mehmet"), `${token}A`);

    expect(res.status).toBe(404);
    expect((await prisma.invite.findFirstOrThrow()).usedAt).toBeNull();
  });

  it("once rate-limited, even a valid token is refused with 429 and the invite is not consumed", async () => {
    const token = await inviteToken();
    const mehmet = await signUp(app, "Mehmet");
    for (let i = 0; i < 10; i++) await accept(mehmet, "A".repeat(43));

    const res = await accept(mehmet, token);

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("RATE_LIMITED");
    expect((await prisma.invite.findFirstOrThrow()).usedAt).toBeNull();
    expect(
      await prisma.membership.count({ where: { userId: mehmet.id } }),
    ).toBe(0);
  });

  it("five users accepting the same token concurrently: exactly one joins", async () => {
    const token = await inviteToken();
    const users = await Promise.all(
      ["U1", "U2", "U3", "U4", "U5"].map((n) => signUp(app, n)),
    );

    const results = await Promise.all(users.map((u) => accept(u, token)));

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 410)).toHaveLength(4);
    expect(await prisma.membership.count({ where: { workspaceId } })).toBe(2);
  });
});

describe("invite acceptance: creator must still be admin+", () => {
  // Ayşe (owner) Mehmet'i admin yapar, Mehmet davet oluşturur; sonra Mehmet'in
  // yetkisi gider. Davet artık kabul edilmemeli ve harcanmamalı.
  async function mehmetsInvite(): Promise<{ mehmet: TestUser; token: string }> {
    const mehmet = await signUp(app, "Mehmet");
    await addMember(mehmet, "admin");
    const res = await createInvite(mehmet, "admin");
    const token = (res.body.invite.url as string).split("/invite/")[1]!;
    return { mehmet, token };
  }

  async function expectRefused(token: string) {
    const zeynep = await signUp(app, "Zeynep");

    const res = await accept(zeynep, token);

    expect(res.status).toBe(410);
    expect(
      await prisma.membership.findUnique({
        where: { userId_workspaceId: { userId: zeynep.id, workspaceId } },
      }),
    ).toBeNull();
    const invite = await prisma.invite.findFirstOrThrow({
      where: { tokenHash: createHash("sha256").update(token).digest("hex") },
    });
    expect(invite.usedAt).toBeNull();
  }

  it("creator removed from the workspace → 410, no membership, invite not used", async () => {
    const { mehmet, token } = await mehmetsInvite();
    await prisma.membership.delete({
      where: { userId_workspaceId: { userId: mehmet.id, workspaceId } },
    });

    await expectRefused(token);
  });

  it("creator demoted to member → 410", async () => {
    const { mehmet, token } = await mehmetsInvite();
    await prisma.membership.update({
      where: { userId_workspaceId: { userId: mehmet.id, workspaceId } },
      data: { role: "member" },
    });

    await expectRefused(token);
  });

  it("creator promoted to owner → invite still works", async () => {
    const { mehmet, token } = await mehmetsInvite();
    await prisma.membership.update({
      where: { userId_workspaceId: { userId: mehmet.id, workspaceId } },
      data: { role: "owner" },
    });
    const zeynep = await signUp(app, "Zeynep");

    const res = await accept(zeynep, token);

    expect(res.status).toBe(200);
    expect(res.body.workspace.role).toBe("admin");
  });

  it("creator removed via the API in parallel with acceptance: never joins after the removal is visible", async () => {
    const { mehmet, token } = await mehmetsInvite();
    const zeynep = await signUp(app, "Zeynep");

    const [removed, accepted] = await Promise.all([
      request(app)
        .delete(`/workspaces/${workspaceId}/members/${mehmet.id}`)
        .set("Cookie", ayse.cookie),
      accept(zeynep, token),
    ]);

    expect(removed.status).toBe(204);
    // Sıra kilide bağlı: kabul önce biterse 200, çıkarma önce biterse 410.
    expect([200, 410]).toContain(accepted.status);
    const joined = await prisma.membership.findUnique({
      where: { userId_workspaceId: { userId: zeynep.id, workspaceId } },
    });
    expect(joined !== null).toBe(accepted.status === 200);
  });
});
