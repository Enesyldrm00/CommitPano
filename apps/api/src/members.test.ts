import type { Role } from "@commitpano/shared";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { signUp, type TestUser } from "../test/helpers.js";
import { createApp } from "./app.js";
import { prisma } from "./db.js";

const app = createApp();

// Ayşe owner; diğerleri her testte gereken rolle eklenir.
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

// Yeni bir kullanıcıyı verilen rolle çalışma alanına ekler (davet akışı ayrı test ediliyor).
async function member(name: string, role: Role, wsId = workspaceId) {
  const user = await signUp(app, name);
  await prisma.membership.create({
    data: { workspaceId: wsId, userId: user.id, role },
  });
  return user;
}

function changeRole(actor: TestUser, targetId: string, role: string) {
  return request(app)
    .patch(`/workspaces/${workspaceId}/members/${targetId}`)
    .set("Cookie", actor.cookie)
    .send({ role });
}

function remove(actor: TestUser, targetId: string) {
  return request(app)
    .delete(`/workspaces/${workspaceId}/members/${targetId}`)
    .set("Cookie", actor.cookie);
}

async function roleOf(user: TestUser): Promise<Role | undefined> {
  const m = await prisma.membership.findUnique({
    where: { userId_workspaceId: { userId: user.id, workspaceId } },
  });
  return m?.role;
}

describe("GET /workspaces/:id/members", () => {
  it("viewer da üyeleri katılma sırasıyla görür; e-posta dönmez", async () => {
    const mehmet = await member("Mehmet", "viewer");

    const res = await request(app)
      .get(`/workspaces/${workspaceId}/members`)
      .set("Cookie", mehmet.cookie);

    expect(res.status).toBe(200);
    expect(res.body.members).toEqual([
      {
        id: ayse.id,
        name: "Ayse",
        username: "ayse",
        avatarUrl: null,
        role: "owner",
        joinedAt: expect.any(String),
      },
      expect.objectContaining({ id: mehmet.id, role: "viewer" }),
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/@example\.com|password/);
  });

  it("üye olmayana 404", async () => {
    const yabanci = await signUp(app, "Yabanci");

    const res = await request(app)
      .get(`/workspaces/${workspaceId}/members`)
      .set("Cookie", yabanci.cookie);

    expect(res.status).toBe(404);
  });

  it("oturumsuz 401", async () => {
    const res = await request(app).get(`/workspaces/${workspaceId}/members`);

    expect(res.status).toBe(401);
  });
});

describe("PATCH /workspaces/:id/members/:userId", () => {
  it("admin bir üyenin rolünü değiştirir", async () => {
    const admin = await member("Admin", "admin");
    const mehmet = await member("Mehmet", "member");

    const res = await changeRole(admin, mehmet.id, "viewer");

    expect(res.status).toBe(200);
    expect(res.body.member).toMatchObject({ id: mehmet.id, role: "viewer" });
    expect(await roleOf(mehmet)).toBe("viewer");
  });

  it("admin başka bir admin'i düşürür", async () => {
    const admin = await member("Admin", "admin");
    const diger = await member("Diger", "admin");

    const res = await changeRole(admin, diger.id, "member");

    expect(res.status).toBe(200);
    expect(await roleOf(diger)).toBe("member");
  });

  it("viewer geçersiz gövdeyle de 403 alır (400 değil)", async () => {
    const viewer = await member("Viewer", "viewer");

    const res = await changeRole(viewer, ayse.id, "superadmin");

    expect(res.status).toBe(403);
  });

  it.each<Role>(["member", "viewer"])(
    "%s rol değiştiremez (403)",
    async (role) => {
      const actor = await member("Actor", role);
      const mehmet = await member("Mehmet", "viewer");

      const res = await changeRole(actor, mehmet.id, "admin");

      expect(res.status).toBe(403);
      expect(await roleOf(mehmet)).toBe("viewer");
    },
  );

  it("member kendini admin yapamaz", async () => {
    const mehmet = await member("Mehmet", "member");

    const res = await changeRole(mehmet, mehmet.id, "admin");

    expect(res.status).toBe(403);
    expect(await roleOf(mehmet)).toBe("member");
  });

  it("admin owner'ı düşüremez (403)", async () => {
    const admin = await member("Admin", "admin");
    await member("Ikinci", "owner");

    const res = await changeRole(admin, ayse.id, "member");

    expect(res.status).toBe(403);
    expect(await roleOf(ayse)).toBe("owner");
  });

  it("admin kimseyi owner yapamaz, kendini de (403)", async () => {
    const admin = await member("Admin", "admin");
    const mehmet = await member("Mehmet", "member");

    expect((await changeRole(admin, mehmet.id, "owner")).status).toBe(403);
    expect((await changeRole(admin, admin.id, "owner")).status).toBe(403);
    expect(await roleOf(admin)).toBe("admin");
  });

  it("owner birini owner yapar", async () => {
    const mehmet = await member("Mehmet", "member");

    const res = await changeRole(ayse, mehmet.id, "owner");

    expect(res.status).toBe(200);
    expect(await roleOf(mehmet)).toBe("owner");
  });

  it("son owner kendini düşüremez (409)", async () => {
    const res = await changeRole(ayse, ayse.id, "admin");

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
    expect(await roleOf(ayse)).toBe("owner");
  });

  it("başka owner varken owner kendini düşürebilir", async () => {
    await member("Ikinci", "owner");

    const res = await changeRole(ayse, ayse.id, "admin");

    expect(res.status).toBe(200);
    expect(await roleOf(ayse)).toBe("admin");
  });

  it("iki owner aynı anda birbirini düşürürse biri başarılı, çalışma alanı sahipsiz kalmaz", async () => {
    const ikinci = await member("Ikinci", "owner");

    const results = await Promise.all([
      changeRole(ayse, ikinci.id, "member"),
      changeRole(ikinci, ayse.id, "member"),
    ]);

    // İkinci istek kilidi beklerken rolü member'a düştü; rol kilit altında yeniden
    // okunduğu için artık yetkisi yok (403). Eski rolüyle devam etseydi ikisi de geçerdi.
    expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(
      await prisma.membership.count({ where: { workspaceId, role: "owner" } }),
    ).toBe(1);
  });

  it("hedef bu çalışma alanının üyesi değilse 404 (başka çalışma alanının üyesi olsa da)", async () => {
    const mehmet = await signUp(app, "Mehmet");
    const other = await request(app)
      .post("/workspaces")
      .set("Cookie", mehmet.cookie)
      .send({ name: "Diger", slug: "diger" });

    const res = await changeRole(ayse, mehmet.id, "viewer");

    expect(res.status).toBe(404);
    // Mehmet'in kendi çalışma alanındaki rolü değişmedi.
    const m = await prisma.membership.findUniqueOrThrow({
      where: {
        userId_workspaceId: {
          userId: mehmet.id,
          workspaceId: other.body.workspace.id as string,
        },
      },
    });
    expect(m.role).toBe("owner");
  });

  it("UUID olmayan kullanıcı ID'si 404", async () => {
    const res = await changeRole(ayse, "abc", "viewer");

    expect(res.status).toBe(404);
  });

  it("geçersiz rol 400", async () => {
    const mehmet = await member("Mehmet", "member");

    const res = await changeRole(ayse, mehmet.id, "superadmin");

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("role");
  });

  it("üye olmayan, rol değiştirmeye çalışırsa 404", async () => {
    const yabanci = await signUp(app, "Yabanci");

    const res = await changeRole(yabanci, ayse.id, "viewer");

    expect(res.status).toBe(404);
    expect(await roleOf(ayse)).toBe("owner");
  });
});

describe("DELETE /workspaces/:id/members/:userId", () => {
  it.each<Role>(["viewer", "member", "admin"])(
    "%s kendi üyeliğinden ayrılır",
    async (role) => {
      const mehmet = await member("Mehmet", role);

      const res = await remove(mehmet, mehmet.id);

      expect(res.status).toBe(204);
      expect(await roleOf(mehmet)).toBeUndefined();
    },
  );

  it("son owner ayrılamaz (409)", async () => {
    await member("Mehmet", "admin");

    const res = await remove(ayse, ayse.id);

    expect(res.status).toBe(409);
    expect(await roleOf(ayse)).toBe("owner");
  });

  it("başka owner varken owner ayrılabilir", async () => {
    await member("Ikinci", "owner");

    expect((await remove(ayse, ayse.id)).status).toBe(204);
  });

  it("iki owner aynı anda ayrılırsa biri kalır", async () => {
    const ikinci = await member("Ikinci", "owner");

    const results = await Promise.all([
      remove(ayse, ayse.id),
      remove(ikinci, ikinci.id),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
    expect(
      await prisma.membership.count({ where: { workspaceId, role: "owner" } }),
    ).toBe(1);
  });

  it("admin bir üyeyi çıkarır; çıkarılan hemen erişimini kaybeder", async () => {
    const admin = await member("Admin", "admin");
    const mehmet = await member("Mehmet", "member");

    const res = await remove(admin, mehmet.id);

    expect(res.status).toBe(204);
    const after = await request(app)
      .get(`/workspaces/${workspaceId}`)
      .set("Cookie", mehmet.cookie);
    expect(after.status).toBe(404);
  });

  it("admin başka bir admin'i çıkarır", async () => {
    const admin = await member("Admin", "admin");
    const diger = await member("Diger", "admin");

    expect((await remove(admin, diger.id)).status).toBe(204);
    expect(await roleOf(diger)).toBeUndefined();
  });

  it("admin owner'ı çıkaramaz (403)", async () => {
    const admin = await member("Admin", "admin");

    const res = await remove(admin, ayse.id);

    expect(res.status).toBe(403);
    expect(await roleOf(ayse)).toBe("owner");
  });

  it.each<Role>(["member", "viewer"])(
    "%s başkasını çıkaramaz (403)",
    async (role) => {
      const actor = await member("Actor", role);
      const mehmet = await member("Mehmet", "viewer");

      const res = await remove(actor, mehmet.id);

      expect(res.status).toBe(403);
      expect(await roleOf(mehmet)).toBe("viewer");
    },
  );

  it("owner başka bir owner'ı çıkarır", async () => {
    const ikinci = await member("Ikinci", "owner");

    const res = await remove(ayse, ikinci.id);

    expect(res.status).toBe(204);
    expect(await roleOf(ikinci)).toBeUndefined();
  });

  it("hedef üye değilse 404", async () => {
    const yabanci = await signUp(app, "Yabanci");

    const res = await remove(ayse, yabanci.id);

    expect(res.status).toBe(404);
  });

  it("üye olmayan, bir üyeyi çıkarmaya çalışırsa 404", async () => {
    const mehmet = await member("Mehmet", "member");
    const yabanci = await signUp(app, "Yabanci");

    const res = await remove(yabanci, mehmet.id);

    expect(res.status).toBe(404);
    expect(await roleOf(mehmet)).toBe("member");
  });
});
