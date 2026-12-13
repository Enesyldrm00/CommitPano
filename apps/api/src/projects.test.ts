import type { Role } from "@commitpano/shared";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { signUp, type TestUser } from "../test/helpers.js";
import { createApp } from "./app.js";
import { prisma } from "./db.js";

const app = createApp();

let ayse: TestUser;
let workspaceId: string;

async function createWorkspace(user: TestUser, slug: string) {
  const res = await request(app)
    .post("/workspaces")
    .set("Cookie", user.cookie)
    .send({ name: slug, slug });
  return res.body.workspace.id as string;
}

function createProject(user: TestUser, wsId: string, body: object) {
  return request(app)
    .post(`/workspaces/${wsId}/projects`)
    .set("Cookie", user.cookie)
    .send(body);
}

async function ayseProject(key = "WEB", name = "Web"): Promise<string> {
  const res = await createProject(ayse, workspaceId, { name, key });
  return res.body.project.id as string;
}

async function addMember(user: TestUser, role: Role) {
  await prisma.membership.create({
    data: { workspaceId, userId: user.id, role },
  });
}

beforeEach(async () => {
  ayse = await signUp(app, "Ayse");
  workspaceId = await createWorkspace(ayse, "acme");
});

describe("POST /workspaces/:id/projects", () => {
  it("oluşturur; iç sayaç yanıtta yok", async () => {
    const res = await createProject(ayse, workspaceId, {
      name: "  Web Uygulaması ",
      key: "WEB",
    });

    expect(res.status).toBe(201);
    expect(res.body.project).toEqual({
      id: expect.any(String),
      workspaceId,
      name: "Web Uygulaması",
      key: "WEB",
      createdAt: expect.any(String),
    });
    const row = await prisma.project.findUniqueOrThrow({
      where: { id: res.body.project.id },
    });
    expect(row.issueCounter).toBe(0);
  });

  it.each([
    ["küçük harf", "web"],
    ["rakamla başlama", "1WEB"],
    ["tek karakter", "W"],
    ["6 karakter", "WEBAPP"],
    ["tire", "WE-B"],
    ["Türkçe karakter", "ÇAY"],
    ["boşluklu", " WEB"],
    ["boş", ""],
  ])("geçersiz önek (%s) 400", async (_, key) => {
    const res = await createProject(ayse, workspaceId, { name: "Web", key });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("key");
    expect(await prisma.project.count()).toBe(0);
  });

  it.each([["WE"], ["W1"], ["CPN"], ["A2345"]])(
    "geçerli önek %s kabul edilir",
    async (key) => {
      const res = await createProject(ayse, workspaceId, { name: "P", key });
      expect(res.status).toBe(201);
    },
  );

  it("boş ad 400", async () => {
    const res = await createProject(ayse, workspaceId, {
      name: "   ",
      key: "WEB",
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("name");
  });

  it("aynı çalışma alanında aynı önek 409", async () => {
    await ayseProject("WEB");

    const res = await createProject(ayse, workspaceId, {
      name: "Başka",
      key: "WEB",
    });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
    expect(await prisma.project.count()).toBe(1);
  });

  it("başka çalışma alanında aynı önek serbest", async () => {
    await ayseProject("WEB");
    const other = await createWorkspace(ayse, "diger");

    const res = await createProject(ayse, other, { name: "Web", key: "WEB" });

    expect(res.status).toBe(201);
  });

  it("aynı önekle paralel iki istek → biri 201, diğeri 409", async () => {
    const results = await Promise.all(
      [1, 2].map(() =>
        createProject(ayse, workspaceId, { name: "Web", key: "WEB" }),
      ),
    );

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.project.count()).toBe(1);
  });

  it("member proje oluşturamaz 403, admin oluşturabilir", async () => {
    const mehmet = await signUp(app, "Mehmet");
    await addMember(mehmet, "member");
    const zeynep = await signUp(app, "Zeynep");
    await addMember(zeynep, "admin");

    const asMember = await createProject(mehmet, workspaceId, {
      name: "X",
      key: "XX",
    });
    const asAdmin = await createProject(zeynep, workspaceId, {
      name: "Y",
      key: "YY",
    });

    expect(asMember.status).toBe(403);
    expect(asAdmin.status).toBe(201);
  });

  it("rol kontrolü doğrulamadan önce: member geçersiz gövdeyle de 403 alır", async () => {
    const mehmet = await signUp(app, "Mehmet");
    await addMember(mehmet, "member");

    const res = await createProject(mehmet, workspaceId, { key: "kotu" });

    expect(res.status).toBe(403);
  });

  it("oturumsuz 401", async () => {
    const res = await request(app)
      .post(`/workspaces/${workspaceId}/projects`)
      .send({ name: "Web", key: "WEB" });
    expect(res.status).toBe(401);
  });
});

describe("GET /workspaces/:id/projects", () => {
  it("sadece bu çalışma alanının projelerini ada göre sıralı döner", async () => {
    await ayseProject("ZED", "Zeta");
    await ayseProject("ALP", "Alfa");
    const other = await createWorkspace(ayse, "diger");
    await createProject(ayse, other, { name: "Beta", key: "BET" });

    const res = await request(app)
      .get(`/workspaces/${workspaceId}/projects`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(200);
    const projects = res.body.projects as { name: string }[];
    expect(projects.map((p) => p.name)).toEqual(["Alfa", "Zeta"]);
  });

  it("viewer görebilir", async () => {
    await ayseProject();
    const veli = await signUp(app, "Veli");
    await addMember(veli, "viewer");

    const res = await request(app)
      .get(`/workspaces/${workspaceId}/projects`)
      .set("Cookie", veli.cookie);

    expect(res.status).toBe(200);
    expect(res.body.projects).toHaveLength(1);
  });

  it("proje yoksa boş liste", async () => {
    const res = await request(app)
      .get(`/workspaces/${workspaceId}/projects`)
      .set("Cookie", ayse.cookie);
    expect(res.body).toEqual({ projects: [] });
  });
});

describe("GET /projects/:id", () => {
  it("projeyi döner", async () => {
    const id = await ayseProject();

    const res = await request(app)
      .get(`/projects/${id}`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(200);
    expect(res.body.project).toMatchObject({ id, key: "WEB", workspaceId });
  });

  it.each([
    ["olmayan UUID", "00000000-0000-4000-8000-000000000000"],
    ["UUID olmayan", "abc"],
  ])("%s → 404", async (_, id) => {
    const res = await request(app)
      .get(`/projects/${id}`)
      .set("Cookie", ayse.cookie);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("çalışma alanından çıkarılan kişi artık göremez", async () => {
    const id = await ayseProject();
    const veli = await signUp(app, "Veli");
    await addMember(veli, "member");
    await prisma.membership.delete({
      where: { userId_workspaceId: { userId: veli.id, workspaceId } },
    });

    const res = await request(app)
      .get(`/projects/${id}`)
      .set("Cookie", veli.cookie);

    expect(res.status).toBe(404);
  });

  it("oturumsuz 401", async () => {
    const id = await ayseProject();
    const res = await request(app).get(`/projects/${id}`);
    expect(res.status).toBe(401);
  });
});

describe("PATCH /projects/:id", () => {
  it("adı değiştirir", async () => {
    const id = await ayseProject();

    const res = await request(app)
      .patch(`/projects/${id}`)
      .set("Cookie", ayse.cookie)
      .send({ name: " Yeni Ad " });

    expect(res.status).toBe(200);
    expect(res.body.project).toMatchObject({ name: "Yeni Ad", key: "WEB" });
  });

  it.each([
    ["sadece key", { key: "NEW" }],
    ["ad ile birlikte key", { name: "Yeni", key: "NEW" }],
    ["bilinmeyen alan", { name: "Yeni", issueCounter: 99 }],
  ])("önek değiştirilemez: %s → 400, hiçbir şey değişmez", async (_, body) => {
    const id = await ayseProject();

    const res = await request(app)
      .patch(`/projects/${id}`)
      .set("Cookie", ayse.cookie)
      .send(body);

    expect(res.status).toBe(400);
    const row = await prisma.project.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ name: "Web", key: "WEB", issueCounter: 0 });
  });

  it("boş gövde 400", async () => {
    const id = await ayseProject();
    const res = await request(app)
      .patch(`/projects/${id}`)
      .set("Cookie", ayse.cookie)
      .send({});
    expect(res.status).toBe(400);
  });

  it("member düzenleyemez 403", async () => {
    const id = await ayseProject();
    const mehmet = await signUp(app, "Mehmet");
    await addMember(mehmet, "member");

    const res = await request(app)
      .patch(`/projects/${id}`)
      .set("Cookie", mehmet.cookie)
      .send({ name: "Ele geçirildi" });

    expect(res.status).toBe(403);
  });
});

describe("DELETE /projects/:id", () => {
  it("siler; görevleri ve etiketleri de cascade ile gider", async () => {
    const id = await ayseProject();
    await prisma.issue.create({
      data: {
        projectId: id,
        number: 1,
        title: "Görev",
        rank: "a0",
        createdById: ayse.id,
      },
    });
    await prisma.label.create({
      data: { projectId: id, name: "bug", color: "#ff0000" },
    });

    const res = await request(app)
      .delete(`/projects/${id}`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(204);
    expect(await prisma.project.count()).toBe(0);
    expect(await prisma.issue.count()).toBe(0);
    expect(await prisma.label.count()).toBe(0);
  });

  it("ikinci silme 404", async () => {
    const id = await ayseProject();
    await request(app).delete(`/projects/${id}`).set("Cookie", ayse.cookie);

    const res = await request(app)
      .delete(`/projects/${id}`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(404);
  });

  it("silindikten sonra önek yeniden kullanılabilir", async () => {
    const id = await ayseProject("WEB");
    await request(app).delete(`/projects/${id}`).set("Cookie", ayse.cookie);

    const res = await createProject(ayse, workspaceId, {
      name: "Web 2",
      key: "WEB",
    });

    expect(res.status).toBe(201);
  });

  it("çalışma alanı silinince projeleri de gider", async () => {
    await ayseProject();

    await request(app)
      .delete(`/workspaces/${workspaceId}`)
      .set("Cookie", ayse.cookie);

    expect(await prisma.project.count()).toBe(0);
  });
});

// Faz 2 faz sonu: uç durumlar.
describe("project edge cases", () => {
  it.each([
    ["tek karakter", "W"],
    ["6 karakter", "WEBAPP"],
    ["küçük harf", "web"],
    ["rakamla başlıyor", "1AB"],
    ["tire", "WE-B"],
    ["Türkçe harf", "ŞEK"],
    ["Kiril harf (E'ye benziyor)", "WЕB"],
    ["baştaki boşluk", " WEB"],
    ["sondaki yeni satır", "WEB\n"],
    ["boş", ""],
  ])("rejects key %s with 400 on the key field", async (_, key) => {
    const res = await createProject(ayse, workspaceId, { name: "Web", key });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    const paths = (res.body.error.details as { path: string }[]).map(
      (d) => d.path,
    );
    expect(paths).toContain("key");
    expect(await prisma.project.count()).toBe(0);
  });

  it.each([
    ["en kısa", "A1"],
    ["en uzun", "ABCDE"],
    ["rakamlı", "Q2025"],
  ])("accepts boundary key %s", async (_, key) => {
    const res = await createProject(ayse, workspaceId, { name: "P", key });
    expect(res.status).toBe(201);
    expect(res.body.project.key).toBe(key);
  });

  it("accepts a 100-char name and rejects 101 chars", async () => {
    const ok = await createProject(ayse, workspaceId, {
      name: "a".repeat(100),
      key: "OK",
    });
    const tooLong = await createProject(ayse, workspaceId, {
      name: "a".repeat(101),
      key: "NO",
    });

    expect(ok.status).toBe(201);
    expect(tooLong.status).toBe(400);
  });

  it("stores a Unicode name (Turkish, emoji, RTL) unchanged", async () => {
    const name = "Çalışma 🚀 مشروع";
    const res = await createProject(ayse, workspaceId, { name, key: "UNI" });

    expect(res.status).toBe(201);
    const get = await request(app)
      .get(`/projects/${res.body.project.id}`)
      .set("Cookie", ayse.cookie);
    expect(get.body.project.name).toBe(name);
  });

  it("five parallel creates with the same key: exactly one 201, rest 409", async () => {
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        createProject(ayse, workspaceId, { name: `P${i}`, key: "RACE" }),
      ),
    );

    const statuses = responses.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409]);
    expect(await prisma.project.count()).toBe(1);
  });

  it("PATCH with the unchanged key is still rejected (key is never accepted)", async () => {
    const id = await ayseProject();

    const res = await request(app)
      .patch(`/projects/${id}`)
      .set("Cookie", ayse.cookie)
      .send({ name: "Web", key: "WEB" });

    expect(res.status).toBe(400);
  });

  it("PATCH rejects a whitespace-only name and keeps the old one", async () => {
    const id = await ayseProject();

    const res = await request(app)
      .patch(`/projects/${id}`)
      .set("Cookie", ayse.cookie)
      .send({ name: "   " });

    expect(res.status).toBe(400);
    const row = await prisma.project.findUniqueOrThrow({ where: { id } });
    expect(row.name).toBe("Web");
  });

  it("viewer and member cannot delete a project (403, nothing deleted)", async () => {
    const id = await ayseProject();
    const mehmet = await signUp(app, "Mehmet");
    const zeynep = await signUp(app, "Zeynep");
    await addMember(mehmet, "member");
    await addMember(zeynep, "viewer");

    for (const user of [mehmet, zeynep]) {
      const res = await request(app)
        .delete(`/projects/${id}`)
        .set("Cookie", user.cookie);
      expect(res.status).toBe(403);
    }
    expect(await prisma.project.count()).toBe(1);
  });

  it("unauthenticated PATCH and DELETE return 401 and change nothing", async () => {
    const id = await ayseProject();

    const patch = await request(app)
      .patch(`/projects/${id}`)
      .send({ name: "X" });
    const del = await request(app).delete(`/projects/${id}`);

    expect(patch.status).toBe(401);
    expect(del.status).toBe(401);
    const row = await prisma.project.findUniqueOrThrow({ where: { id } });
    expect(row.name).toBe("Web");
  });
});

describe("cascade on project and workspace delete", () => {
  // Proje → görev → (yorum, etiket bağı) zinciri; başka projenin verisi kalmalı.
  async function seedProject(key: string) {
    const res = await createProject(ayse, workspaceId, { name: key, key });
    const projectId = res.body.project.id as string;
    const label = await request(app)
      .post(`/projects/${projectId}/labels`)
      .set("Cookie", ayse.cookie)
      .send({ name: "bug", color: "#ff0000" });
    const issue = await request(app)
      .post(`/projects/${projectId}/issues`)
      .set("Cookie", ayse.cookie)
      .send({ title: "Görev" });
    const issueId = issue.body.issue.id as string;
    await request(app)
      .patch(`/issues/${issueId}`)
      .set("Cookie", ayse.cookie)
      .send({ labelIds: [label.body.label.id] });
    await request(app)
      .post(`/issues/${issueId}/comments`)
      .set("Cookie", ayse.cookie)
      .send({ body: "yorum" });
    return { projectId, issueId };
  }

  it("deleting a project removes its issues, labels, issue-label links and comments, not other projects'", async () => {
    const web = await seedProject("WEB");
    const api = await seedProject("API");

    const res = await request(app)
      .delete(`/projects/${web.projectId}`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(204);
    expect(await prisma.issue.count()).toBe(1);
    expect(await prisma.label.count()).toBe(1);
    expect(await prisma.issueLabel.count()).toBe(1);
    expect(await prisma.comment.count()).toBe(1);
    expect(
      await prisma.comment.count({ where: { issueId: api.issueId } }),
    ).toBe(1);
  });

  it("deleting a workspace removes the whole project tree", async () => {
    await seedProject("WEB");

    const res = await request(app)
      .delete(`/workspaces/${workspaceId}`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(204);
    expect(await prisma.issue.count()).toBe(0);
    expect(await prisma.label.count()).toBe(0);
    expect(await prisma.issueLabel.count()).toBe(0);
    expect(await prisma.comment.count()).toBe(0);
  });

  it("issue endpoints of a deleted project return 404", async () => {
    const web = await seedProject("WEB");
    await request(app)
      .delete(`/projects/${web.projectId}`)
      .set("Cookie", ayse.cookie);

    const get = await request(app)
      .get(`/issues/${web.issueId}`)
      .set("Cookie", ayse.cookie);
    const list = await request(app)
      .get(`/projects/${web.projectId}/issues`)
      .set("Cookie", ayse.cookie);
    const create = await request(app)
      .post(`/projects/${web.projectId}/issues`)
      .set("Cookie", ayse.cookie)
      .send({ title: "Geç kalan" });

    expect([get.status, list.status, create.status]).toEqual([404, 404, 404]);
  });
});
