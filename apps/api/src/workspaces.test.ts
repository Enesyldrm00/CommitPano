import type { Role } from "@commitpano/shared";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { signUp, type TestUser } from "../test/helpers.js";
import { createApp } from "./app.js";
import { prisma } from "./db.js";

const app = createApp();

let ayse: TestUser;

beforeEach(async () => {
  ayse = await signUp(app, "Ayse");
});

function createWorkspace(user: TestUser, body: object) {
  return request(app).post("/workspaces").set("Cookie", user.cookie).send(body);
}

// Ayşe'nin owner olduğu bir çalışma alanı; ID'sini döner.
async function ayseWorkspace(slug = "acme"): Promise<string> {
  const res = await createWorkspace(ayse, { name: "Acme", slug });
  return res.body.workspace.id as string;
}

// Rolleri test etmek için üyeliği doğrudan veritabanına yazar (davet akışı ayrı test ediliyor).
async function addMember(workspaceId: string, user: TestUser, role: Role) {
  await prisma.membership.create({
    data: { workspaceId, userId: user.id, role },
  });
}

describe("POST /workspaces", () => {
  it("oluşturur ve oluşturanı owner yapar", async () => {
    const res = await createWorkspace(ayse, {
      name: "  Acme Yazılım  ",
      slug: "acme-yazilim",
    });

    expect(res.status).toBe(201);
    expect(res.body.workspace).toEqual({
      id: expect.any(String),
      name: "Acme Yazılım",
      slug: "acme-yazilim",
      createdAt: expect.any(String),
      role: "owner",
    });
    const memberships = await prisma.membership.findMany();
    expect(memberships).toEqual([
      expect.objectContaining({
        userId: ayse.id,
        workspaceId: res.body.workspace.id,
        role: "owner",
      }),
    ]);
  });

  it.each([
    ["büyük harf", "Acme"],
    ["boşluk", "acme yazilim"],
    ["çift tire", "acme--yazilim"],
    ["tireyle başlama", "-acme"],
    ["tireyle bitme", "acme-"],
    ["Türkçe karakter", "çalışma"],
    ["çok kısa", "ab"],
    ["çok uzun", "a".repeat(41)],
  ])("geçersiz slug (%s) 400", async (_, slug) => {
    const res = await createWorkspace(ayse, { name: "Acme", slug });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("slug");
  });

  it("boş ad 400", async () => {
    const res = await createWorkspace(ayse, { name: "   ", slug: "acme" });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("name");
  });

  it("alınmış slug 409, başkası almış olsa da", async () => {
    await ayseWorkspace("acme");
    const mehmet = await signUp(app, "Mehmet");

    const res = await createWorkspace(mehmet, { name: "Başka", slug: "acme" });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
    expect(await prisma.workspace.count()).toBe(1);
  });

  it("aynı slug ile paralel iki istek: biri 201, diğeri 409, sahipsiz kayıt kalmaz", async () => {
    const results = await Promise.all([
      createWorkspace(ayse, { name: "A", slug: "acme" }),
      createWorkspace(ayse, { name: "B", slug: "acme" }),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.workspace.count()).toBe(1);
    expect(await prisma.membership.count()).toBe(1);
  });

  it("oturumsuz 401", async () => {
    const res = await request(app)
      .post("/workspaces")
      .send({ name: "Acme", slug: "acme" });

    expect(res.status).toBe(401);
  });
});

describe("GET /workspaces", () => {
  it("sadece üyesi olunanları rolüyle, ada göre sıralı döner", async () => {
    const mehmet = await signUp(app, "Mehmet");
    await createWorkspace(ayse, { name: "Zeta", slug: "zeta" });
    const beta = await createWorkspace(mehmet, { name: "Beta", slug: "beta" });
    await addMember(beta.body.workspace.id as string, ayse, "viewer");
    // Mehmet'in Ayşe'nin üyesi olmadığı çalışma alanı listede görünmemeli.
    await createWorkspace(mehmet, { name: "Gizli", slug: "gizli" });

    const res = await request(app)
      .get("/workspaces")
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(200);
    const workspaces = res.body.workspaces as { slug: string; role: string }[];
    expect(workspaces.map((w) => [w.slug, w.role])).toEqual([
      ["beta", "viewer"],
      ["zeta", "owner"],
    ]);
  });

  it("hiç üyelik yoksa boş liste", async () => {
    const res = await request(app)
      .get("/workspaces")
      .set("Cookie", ayse.cookie);

    expect(res.body).toEqual({ workspaces: [] });
  });

  it("oturumsuz 401", async () => {
    expect((await request(app).get("/workspaces")).status).toBe(401);
  });
});

describe("GET /workspaces/:id", () => {
  it("üye çalışma alanını kendi rolüyle görür", async () => {
    const id = await ayseWorkspace();
    const mehmet = await signUp(app, "Mehmet");
    await addMember(id, mehmet, "viewer");

    const res = await request(app)
      .get(`/workspaces/${id}`)
      .set("Cookie", mehmet.cookie);

    expect(res.status).toBe(200);
    expect(res.body.workspace).toMatchObject({
      id,
      slug: "acme",
      role: "viewer",
    });
  });

  it("üye olmayana 404 (var olduğu sızmaz)", async () => {
    const id = await ayseWorkspace();
    const mehmet = await signUp(app, "Mehmet");

    const res = await request(app)
      .get(`/workspaces/${id}`)
      .set("Cookie", mehmet.cookie);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("var olmayan ID ile üye olmayanınki aynı yanıtı alır", async () => {
    const id = await ayseWorkspace();
    const mehmet = await signUp(app, "Mehmet");

    const existing = await request(app)
      .get(`/workspaces/${id}`)
      .set("Cookie", mehmet.cookie);
    const missing = await request(app)
      .get(`/workspaces/${crypto.randomUUID()}`)
      .set("Cookie", mehmet.cookie);

    expect(missing.status).toBe(404);
    expect(missing.body).toEqual(existing.body);
  });

  it("UUID olmayan ID 404 (500 değil)", async () => {
    const res = await request(app)
      .get("/workspaces/acme")
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(404);
  });

  it("oturumsuz 401", async () => {
    const id = await ayseWorkspace();

    expect((await request(app).get(`/workspaces/${id}`)).status).toBe(401);
  });
});

describe("PATCH /workspaces/:id", () => {
  function patch(id: string, user: TestUser, body: object) {
    return request(app)
      .patch(`/workspaces/${id}`)
      .set("Cookie", user.cookie)
      .send(body);
  }

  it("admin adı ve slug'ı değiştirir", async () => {
    const id = await ayseWorkspace();
    const mehmet = await signUp(app, "Mehmet");
    await addMember(id, mehmet, "admin");

    const res = await patch(id, mehmet, { name: "Acme A.Ş.", slug: "acme-as" });

    expect(res.status).toBe(200);
    expect(res.body.workspace).toMatchObject({
      name: "Acme A.Ş.",
      slug: "acme-as",
      role: "admin",
    });
  });

  it("sadece ad gönderilirse slug değişmez", async () => {
    const id = await ayseWorkspace();

    const res = await patch(id, ayse, { name: "Yeni" });

    expect(res.body.workspace).toMatchObject({ name: "Yeni", slug: "acme" });
  });

  it.each<Role>(["member", "viewer"])(
    "%s 403 ve hiçbir şey değişmez",
    async (role) => {
      const id = await ayseWorkspace();
      const mehmet = await signUp(app, "Mehmet");
      await addMember(id, mehmet, role);

      const res = await patch(id, mehmet, { name: "Ele geçirildi" });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("FORBIDDEN");
      const ws = await prisma.workspace.findUniqueOrThrow({ where: { id } });
      expect(ws.name).toBe("Acme");
    },
  );

  it("üye olmayana 404 (rol kontrolünden önce)", async () => {
    const id = await ayseWorkspace();
    const mehmet = await signUp(app, "Mehmet");

    const res = await patch(id, mehmet, { name: "Ele geçirildi" });

    expect(res.status).toBe(404);
  });

  it("alınmış slug 409", async () => {
    await ayseWorkspace("acme");
    const other = await ayseWorkspace("baska");

    const res = await patch(other, ayse, { slug: "acme" });

    expect(res.status).toBe(409);
  });

  it("boş gövde 400", async () => {
    const id = await ayseWorkspace();

    const res = await patch(id, ayse, {});

    expect(res.status).toBe(400);
  });
});

describe("DELETE /workspaces/:id", () => {
  function del(id: string, user: TestUser) {
    return request(app).delete(`/workspaces/${id}`).set("Cookie", user.cookie);
  }

  it("owner siler; üyelikler, davetler ve projeler de silinir", async () => {
    const id = await ayseWorkspace();
    const mehmet = await signUp(app, "Mehmet");
    await addMember(id, mehmet, "member");
    await prisma.project.create({
      data: { workspaceId: id, name: "Web", key: "WEB" },
    });
    await prisma.invite.create({
      data: {
        workspaceId: id,
        tokenHash: "x",
        role: "member",
        createdById: ayse.id,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const res = await del(id, ayse);

    expect(res.status).toBe(204);
    expect(await prisma.workspace.count()).toBe(0);
    expect(await prisma.membership.count()).toBe(0);
    expect(await prisma.project.count()).toBe(0);
    expect(await prisma.invite.count()).toBe(0);
    // Kullanıcılar silinmez.
    expect(await prisma.user.count()).toBe(2);
  });

  it("admin 403, çalışma alanı yerinde", async () => {
    const id = await ayseWorkspace();
    const mehmet = await signUp(app, "Mehmet");
    await addMember(id, mehmet, "admin");

    const res = await del(id, mehmet);

    expect(res.status).toBe(403);
    expect(await prisma.workspace.count()).toBe(1);
  });

  it("üye olmayana 404, çalışma alanı yerinde", async () => {
    const id = await ayseWorkspace();
    const mehmet = await signUp(app, "Mehmet");

    const res = await del(id, mehmet);

    expect(res.status).toBe(404);
    expect(await prisma.workspace.count()).toBe(1);
  });

  it("silinen çalışma alanına sonra 404", async () => {
    const id = await ayseWorkspace();
    await del(id, ayse);

    const res = await request(app)
      .get(`/workspaces/${id}`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(404);
  });
});

// Faz 1 sonu uç durumları.
describe("workspace validation and boundary values", () => {
  it("accepts name of exactly 100 chars and slugs of exactly 3 and 40 chars", async () => {
    const short = await createWorkspace(ayse, {
      name: "a".repeat(100),
      slug: "abc",
    });
    const long = await createWorkspace(ayse, {
      name: "B",
      slug: "b".repeat(40),
    });

    expect(short.status).toBe(201);
    expect(short.body.workspace.name).toBe("a".repeat(100));
    expect(long.status).toBe(201);
  });

  it("rejects a 101-char name with 400 and the name field in details", async () => {
    const res = await createWorkspace(ayse, {
      name: "a".repeat(101),
      slug: "acme",
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details[0].path).toBe("name");
    expect(await prisma.workspace.count()).toBe(0);
  });

  it("trims surrounding whitespace from the name", async () => {
    const res = await createWorkspace(ayse, { name: "  Acme  ", slug: "acme" });

    expect(res.body.workspace.name).toBe("Acme");
  });

  it.each([
    ["JSON array", [{ name: "Acme", slug: "acme" }]],
    ["slug as number", { name: "Acme", slug: 123 }],
    ["missing slug", { name: "Acme" }],
  ])("rejects %s with 400", async (_, body) => {
    const res = await createWorkspace(ayse, body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(await prisma.workspace.count()).toBe(0);
  });

  it("ignores client-supplied id, createdAt and memberships (no mass assignment)", async () => {
    const mehmet = await signUp(app, "Mehmet");
    const forcedId = "11111111-1111-4111-8111-111111111111";

    const res = await createWorkspace(ayse, {
      name: "Acme",
      slug: "acme",
      id: forcedId,
      createdAt: "2000-01-01T00:00:00.000Z",
      memberships: { create: { userId: mehmet.id, role: "owner" } },
    });

    expect(res.status).toBe(201);
    expect(res.body.workspace.id).not.toBe(forcedId);
    expect(res.body.workspace.createdAt).not.toBe("2000-01-01T00:00:00.000Z");
    // Sadece oluşturan üye; Mehmet'e üyelik açılmadı.
    expect(
      await prisma.membership.count({ where: { userId: mehmet.id } }),
    ).toBe(0);
  });
});

describe("PATCH /workspaces/:id edge cases", () => {
  it.each([
    ["invalid slug", { slug: "Acme" }, "slug"],
    ["101-char name", { name: "a".repeat(101) }, "name"],
    ["blank name", { name: "   " }, "name"],
  ])(
    "rejects %s with 400 and leaves the workspace unchanged",
    async (_, body, field) => {
      const id = await ayseWorkspace();

      const res = await request(app)
        .patch(`/workspaces/${id}`)
        .set("Cookie", ayse.cookie)
        .send(body);

      expect(res.status).toBe(400);
      expect(res.body.error.details[0].path).toBe(field);
      const ws = await prisma.workspace.findUniqueOrThrow({ where: { id } });
      expect(ws).toMatchObject({ name: "Acme", slug: "acme" });
    },
  );

  it("re-sending the workspace's own current slug is 200, not 409", async () => {
    const id = await ayseWorkspace();

    const res = await request(app)
      .patch(`/workspaces/${id}`)
      .set("Cookie", ayse.cookie)
      .send({ slug: "acme", name: "Acme 2" });

    expect(res.status).toBe(200);
    expect(res.body.workspace).toMatchObject({
      slug: "acme",
      name: "Acme 2",
      role: "owner",
    });
  });

  it("member with an invalid body gets 403, not 400 (role is checked before validation)", async () => {
    const id = await ayseWorkspace();
    const mehmet = await signUp(app, "Mehmet");
    await addMember(id, mehmet, "member");

    const res = await request(app)
      .patch(`/workspaces/${id}`)
      .set("Cookie", mehmet.cookie)
      .send({ slug: "GECERSIZ" });

    expect(res.status).toBe(403);
  });

  it("two parallel PATCHes to the same free slug on different workspaces: one 200, one 409", async () => {
    const first = await ayseWorkspace("acme");
    const second = await ayseWorkspace("beta");

    const results = await Promise.all(
      [first, second].map((id) =>
        request(app)
          .patch(`/workspaces/${id}`)
          .set("Cookie", ayse.cookie)
          .send({ slug: "ortak" }),
      ),
    );

    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.workspace.count({ where: { slug: "ortak" } })).toBe(1);
  });

  it("admin demoted to member loses PATCH rights on the very next request", async () => {
    const id = await ayseWorkspace();
    const admin = await signUp(app, "Admin");
    await addMember(id, admin, "admin");
    await request(app)
      .patch(`/workspaces/${id}/members/${admin.id}`)
      .set("Cookie", ayse.cookie)
      .send({ role: "member" });

    const res = await request(app)
      .patch(`/workspaces/${id}`)
      .set("Cookie", admin.cookie)
      .send({ name: "Ele geçirildi" });

    expect(res.status).toBe(403);
  });
});

describe("stale session of a deleted user", () => {
  // Hesap silinince açık oturum geçersiz sayılmalı (NOTES: /me böyle davranıyor).
  // Oturumdaki kullanıcı veritabanında yokken çalışma alanı oluşturmak 500 değil 401 olmalı.
  it("POST /workspaces with a session whose user was deleted returns 401, not 500", async () => {
    await prisma.user.delete({ where: { id: ayse.id } });

    const res = await createWorkspace(ayse, { name: "Acme", slug: "acme" });

    expect(res.status).toBe(401);
    expect(await prisma.workspace.count()).toBe(0);
    // Oturum gerçekten silindi: aynı çerez sonraki istekte de 401.
    const again = await request(app)
      .get("/workspaces")
      .set("Cookie", ayse.cookie);
    expect(again.status).toBe(401);
  });
});
