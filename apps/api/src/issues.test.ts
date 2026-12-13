import type { Role } from "@commitpano/shared";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { signUp, type TestUser } from "../test/helpers.js";
import { createApp } from "./app.js";
import { prisma } from "./db.js";

const app = createApp();

let ayse: TestUser;
let workspaceId: string;
let projectId: string;

async function createWorkspace(user: TestUser, slug: string) {
  const res = await request(app)
    .post("/workspaces")
    .set("Cookie", user.cookie)
    .send({ name: slug, slug });
  return res.body.workspace.id as string;
}

async function createProject(user: TestUser, wsId: string, key: string) {
  const res = await request(app)
    .post(`/workspaces/${wsId}/projects`)
    .set("Cookie", user.cookie)
    .send({ name: key, key });
  return res.body.project.id as string;
}

function createIssue(user: TestUser, body: object, pId = projectId) {
  return request(app)
    .post(`/projects/${pId}/issues`)
    .set("Cookie", user.cookie)
    .send(body);
}

async function ayseIssue(body: object = {}): Promise<string> {
  const res = await createIssue(ayse, { title: "Görev", ...body });
  return res.body.issue.id as string;
}

function patchIssue(user: TestUser, id: string, body: object) {
  return request(app)
    .patch(`/issues/${id}`)
    .set("Cookie", user.cookie)
    .send(body);
}

async function addMember(user: TestUser, role: Role, wsId = workspaceId) {
  await prisma.membership.create({
    data: { workspaceId: wsId, userId: user.id, role },
  });
}

async function createLabel(name: string, pId = projectId) {
  const label = await prisma.label.create({
    data: { projectId: pId, name, color: "#ff0000" },
  });
  return label.id;
}

beforeEach(async () => {
  ayse = await signUp(app, "Ayse");
  workspaceId = await createWorkspace(ayse, "acme");
  projectId = await createProject(ayse, workspaceId, "WEB");
});

describe("POST /projects/:id/issues", () => {
  it("oluşturur: numara 1, backlog, sütunun ilk rank'ı", async () => {
    const res = await createIssue(ayse, { title: "  İlk görev " });

    expect(res.status).toBe(201);
    expect(res.body.issue).toEqual({
      id: expect.any(String),
      projectId,
      number: 1,
      title: "İlk görev",
      description: null,
      status: "backlog",
      priority: "none",
      assigneeId: null,
      rank: "V",
      createdById: ayse.id,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      closedAt: null,
      labelIds: [],
    });
  });

  it("sonraki görev numarayı artırır ve sütunun sonuna eklenir", async () => {
    const first = await createIssue(ayse, { title: "1" });
    const second = await createIssue(ayse, { title: "2" });

    expect(second.body.issue.number).toBe(2);
    expect(first.body.issue.rank < second.body.issue.rank).toBe(true);
  });

  it("her sütunun sırası ayrı: todo'daki ilk görev de ortadan başlar", async () => {
    await createIssue(ayse, { title: "1" });
    await createIssue(ayse, { title: "2" });

    const res = await createIssue(ayse, { title: "3", status: "todo" });

    expect(res.body.issue).toMatchObject({
      status: "todo",
      rank: "V",
      number: 3,
    });
  });

  it("doğrudan done'a eklenen görevin closedAt'i dolu", async () => {
    const res = await createIssue(ayse, { title: "Bitti", status: "done" });

    expect(res.body.issue.closedAt).toEqual(expect.any(String));
  });

  it("tüm alanlarla oluşturur", async () => {
    const mehmet = await signUp(app, "Mehmet");
    await addMember(mehmet, "member");

    const res = await createIssue(ayse, {
      title: "Giriş sayfası",
      description: "**Kalın** metin",
      priority: "high",
      assigneeId: mehmet.id,
    });

    expect(res.status).toBe(201);
    expect(res.body.issue).toMatchObject({
      description: "**Kalın** metin",
      priority: "high",
      assigneeId: mehmet.id,
    });
  });

  it("boşluklardan oluşan açıklama null olur", async () => {
    const res = await createIssue(ayse, { title: "x", description: "  \n " });
    expect(res.body.issue.description).toBeNull();
  });

  it.each([
    ["boş başlık", { title: "   " }, "title"],
    ["çok uzun başlık", { title: "a".repeat(201) }, "title"],
    ["başlık yok", {}, "title"],
    ["geçersiz durum", { title: "x", status: "closed" }, "status"],
    ["geçersiz öncelik", { title: "x", priority: "critical" }, "priority"],
    ["UUID olmayan atanan", { title: "x", assigneeId: "abc" }, "assigneeId"],
    [
      "çok uzun açıklama",
      { title: "x", description: "a".repeat(20_001) },
      "description",
    ],
  ])("%s → 400", async (_, body, path) => {
    const res = await createIssue(ayse, body);

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe(path);
    expect(await prisma.issue.count()).toBe(0);
  });

  it("atanan kişi çalışma alanı üyesi değilse 400, sayaç artmaz", async () => {
    const yabanci = await signUp(app, "Yabanci");
    await createWorkspace(yabanci, "baska");

    const res = await createIssue(ayse, { title: "x", assigneeId: yabanci.id });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("assigneeId");
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    expect(project.issueCounter).toBe(0);
  });

  it("olmayan kullanıcıya atama 400", async () => {
    const res = await createIssue(ayse, {
      title: "x",
      assigneeId: "00000000-0000-4000-8000-000000000000",
    });
    expect(res.status).toBe(400);
  });

  it("viewer üyeye görev atanabilir (atamak yetki vermez)", async () => {
    const veli = await signUp(app, "Veli");
    await addMember(veli, "viewer");

    const res = await createIssue(ayse, { title: "x", assigneeId: veli.id });

    expect(res.status).toBe(201);
  });

  it("member oluşturabilir, viewer 403", async () => {
    const mehmet = await signUp(app, "Mehmet");
    await addMember(mehmet, "member");
    const veli = await signUp(app, "Veli");
    await addMember(veli, "viewer");

    expect((await createIssue(mehmet, { title: "x" })).status).toBe(201);
    expect((await createIssue(veli, { title: "y" })).status).toBe(403);
    expect(await prisma.issue.count()).toBe(1);
  });

  it("her projenin numarası ayrı başlar", async () => {
    await createIssue(ayse, { title: "x" });
    const api = await createProject(ayse, workspaceId, "API");

    const res = await createIssue(ayse, { title: "y" }, api);

    expect(res.body.issue.number).toBe(1);
  });

  it("silinen görevin numarası geri verilmez", async () => {
    const id = await ayseIssue();
    await request(app).delete(`/issues/${id}`).set("Cookie", ayse.cookie);

    const res = await createIssue(ayse, { title: "x" });

    expect(res.body.issue.number).toBe(2);
  });
});

describe("eşzamanlılık", () => {
  it("aynı projede 20 paralel görev → numaralar tam 1..20, rank'lar benzersiz ve sıralı", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        createIssue(ayse, { title: `Görev ${i}` }),
      ),
    );

    expect(results.map((r) => r.status)).toEqual(results.map(() => 201));
    const issues = await prisma.issue.findMany({ orderBy: { number: "asc" } });
    expect(issues.map((i) => i.number)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    // Sona eklemeler sıraya girdiği için rank sırası numara sırasıyla aynı.
    const ranks = issues.map((i) => i.rank);
    expect(new Set(ranks).size).toBe(20);
    expect([...ranks].sort()).toEqual(ranks);
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    expect(project.issueCounter).toBe(20);
  });
});

describe("eşzamanlılık: farklı sütunlar", () => {
  it("farklı sütunlara paralel oluşturma: numaralar yine 1..10, her sütunda rank'lar benzersiz", async () => {
    const statuses = ["backlog", "todo", "in_progress", "in_review", "done"];
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        createIssue(ayse, { title: `G${i}`, status: statuses[i % 5] }),
      ),
    );

    expect(results.map((r) => r.status)).toEqual(results.map(() => 201));
    const issues = await prisma.issue.findMany({ orderBy: { number: "asc" } });
    expect(issues.map((i) => i.number)).toEqual(
      Array.from({ length: 10 }, (_, i) => i + 1),
    );
    const keys = issues.map((i) => `${i.status}:${i.rank}`);
    expect(new Set(keys).size).toBe(10);
  });
});

describe("GET /projects/:id/issues", () => {
  it("sütun sırası (backlog → done), sonra rank; başka projenin görevleri yok", async () => {
    await createIssue(ayse, { title: "done-1", status: "done" });
    await createIssue(ayse, { title: "backlog-1" });
    await createIssue(ayse, { title: "todo-1", status: "todo" });
    await createIssue(ayse, { title: "backlog-2" });
    const api = await createProject(ayse, workspaceId, "API");
    await createIssue(ayse, { title: "baska" }, api);

    const res = await request(app)
      .get(`/projects/${projectId}/issues`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(200);
    const issues = res.body.issues as { title: string }[];
    expect(issues.map((i) => i.title)).toEqual([
      "backlog-1",
      "backlog-2",
      "todo-1",
      "done-1",
    ]);
  });

  it("viewer görebilir", async () => {
    await ayseIssue();
    const veli = await signUp(app, "Veli");
    await addMember(veli, "viewer");

    const res = await request(app)
      .get(`/projects/${projectId}/issues`)
      .set("Cookie", veli.cookie);

    expect(res.status).toBe(200);
    expect(res.body.issues).toHaveLength(1);
  });
});

describe("GET /issues/:id", () => {
  it("görevi etiketleriyle döner", async () => {
    const id = await ayseIssue();
    const bug = await createLabel("bug");
    await patchIssue(ayse, id, { labelIds: [bug] });

    const res = await request(app)
      .get(`/issues/${id}`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(200);
    expect(res.body.issue).toMatchObject({ id, number: 1, labelIds: [bug] });
  });

  it.each([["abc"], ["00000000-0000-4000-8000-000000000000"]])(
    "%s → 404",
    async (id) => {
      const res = await request(app)
        .get(`/issues/${id}`)
        .set("Cookie", ayse.cookie);
      expect(res.status).toBe(404);
    },
  );
});

describe("PATCH /issues/:id", () => {
  it("başlık, açıklama, öncelik ve atananı değiştirir", async () => {
    const id = await ayseIssue();
    const mehmet = await signUp(app, "Mehmet");
    await addMember(mehmet, "member");

    const res = await patchIssue(ayse, id, {
      title: "Yeni",
      description: "Açıklama",
      priority: "urgent",
      assigneeId: mehmet.id,
    });

    expect(res.status).toBe(200);
    expect(res.body.issue).toMatchObject({
      title: "Yeni",
      description: "Açıklama",
      priority: "urgent",
      assigneeId: mehmet.id,
    });
  });

  it("atanan ve açıklama null ile temizlenir", async () => {
    const id = await ayseIssue({ description: "x", assigneeId: ayse.id });

    const res = await patchIssue(ayse, id, {
      assigneeId: null,
      description: null,
    });

    expect(res.body.issue).toMatchObject({
      assigneeId: null,
      description: null,
    });
  });

  it("gönderilmeyen alanlar değişmez", async () => {
    const id = await ayseIssue({ description: "kalsın", priority: "low" });

    const res = await patchIssue(ayse, id, { title: "Yeni" });

    expect(res.body.issue).toMatchObject({
      title: "Yeni",
      description: "kalsın",
      priority: "low",
    });
  });

  it.each([
    ["status", { status: "done" }],
    ["rank", { rank: "0" }],
    ["number", { number: 99 }],
    ["projectId", { projectId: "00000000-0000-4000-8000-000000000000" }],
  ])(
    "%s PATCH ile değiştirilemez → 400, hiçbir şey değişmez",
    async (_, body) => {
      const id = await ayseIssue();
      const before = await prisma.issue.findUniqueOrThrow({ where: { id } });

      const res = await patchIssue(ayse, id, { title: "Yeni", ...body });

      expect(res.status).toBe(400);
      expect(await prisma.issue.findUniqueOrThrow({ where: { id } })).toEqual(
        before,
      );
    },
  );

  it("boş gövde 400", async () => {
    const id = await ayseIssue();
    expect((await patchIssue(ayse, id, {})).status).toBe(400);
  });

  it("üye olmayana atama 400", async () => {
    const id = await ayseIssue();
    const yabanci = await signUp(app, "Yabanci");

    const res = await patchIssue(ayse, id, { assigneeId: yabanci.id });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("assigneeId");
  });

  it("çalışma alanından çıkarılmış eski üyeye atama 400", async () => {
    const id = await ayseIssue();
    const eski = await signUp(app, "Eski");
    await addMember(eski, "member");
    await prisma.membership.delete({
      where: { userId_workspaceId: { userId: eski.id, workspaceId } },
    });

    const res = await patchIssue(ayse, id, { assigneeId: eski.id });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("assigneeId");
  });

  it("viewer düzenleyemez 403", async () => {
    const id = await ayseIssue();
    const veli = await signUp(app, "Veli");
    await addMember(veli, "viewer");

    const res = await patchIssue(veli, id, { title: "Ele geçirildi" });

    expect(res.status).toBe(403);
  });

  describe("labelIds", () => {
    it("etiketleri ayarlar, sonra değiştirir, boş liste temizler", async () => {
      const id = await ayseIssue();
      const bug = await createLabel("bug");
      const ui = await createLabel("ui");

      const set = await patchIssue(ayse, id, { labelIds: [bug, ui] });
      expect([...(set.body.issue.labelIds as string[])].sort()).toEqual(
        [bug, ui].sort(),
      );

      const replaced = await patchIssue(ayse, id, { labelIds: [ui] });
      expect(replaced.body.issue.labelIds).toEqual([ui]);

      const cleared = await patchIssue(ayse, id, { labelIds: [] });
      expect(cleared.body.issue.labelIds).toEqual([]);
      expect(await prisma.issueLabel.count()).toBe(0);
    });

    it("sadece etiket değişince de updatedAt güncellenir", async () => {
      const id = await ayseIssue();
      const bug = await createLabel("bug");
      const before = await prisma.issue.findUniqueOrThrow({ where: { id } });

      const res = await patchIssue(ayse, id, { labelIds: [bug] });

      expect(
        new Date(res.body.issue.updatedAt as string).getTime(),
      ).toBeGreaterThan(before.updatedAt.getTime());
    });

    it("aynı çalışma alanındaki başka projenin etiketi 400, mevcut etiketler korunur", async () => {
      const id = await ayseIssue();
      const bug = await createLabel("bug");
      await patchIssue(ayse, id, { labelIds: [bug] });
      const api = await createProject(ayse, workspaceId, "API");
      const foreign = await createLabel("api-bug", api);

      const res = await patchIssue(ayse, id, { labelIds: [bug, foreign] });

      expect(res.status).toBe(400);
      expect(res.body.error.details[0].path).toBe("labelIds");
      const links = await prisma.issueLabel.findMany({
        where: { issueId: id },
      });
      expect(links.map((l) => l.labelId)).toEqual([bug]);
    });

    it("başka çalışma alanının etiketi 400", async () => {
      const id = await ayseIssue();
      const b = await signUp(app, "B");
      const bWs = await createWorkspace(b, "b-alani");
      const bProject = await createProject(b, bWs, "BBB");
      const bLabel = await createLabel("gizli", bProject);

      const res = await patchIssue(ayse, id, { labelIds: [bLabel] });

      expect(res.status).toBe(400);
      expect(await prisma.issueLabel.count()).toBe(0);
    });

    it.each([
      ["olmayan etiket", ["00000000-0000-4000-8000-000000000000"]],
      ["UUID olmayan", ["abc"]],
    ])("%s 400", async (_, labelIds) => {
      const id = await ayseIssue();
      const res = await patchIssue(ayse, id, { labelIds });
      expect(res.status).toBe(400);
    });

    it("aynı etiket iki kez 400", async () => {
      const id = await ayseIssue();
      const bug = await createLabel("bug");

      const res = await patchIssue(ayse, id, { labelIds: [bug, bug] });

      expect(res.status).toBe(400);
    });

    it("21 etiket 400", async () => {
      const id = await ayseIssue();
      const ids = Array.from(
        { length: 21 },
        (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      );

      const res = await patchIssue(ayse, id, { labelIds: ids });

      expect(res.status).toBe(400);
    });
  });
});

describe("DELETE /issues/:id", () => {
  it("siler; yorumlar, aktiviteler ve etiket bağları da gider, etiket kalır", async () => {
    const id = await ayseIssue();
    const bug = await createLabel("bug");
    await patchIssue(ayse, id, { labelIds: [bug] });
    await prisma.comment.create({
      data: { issueId: id, authorId: ayse.id, body: "yorum" },
    });
    await prisma.activity.create({
      data: {
        issueId: id,
        actorId: ayse.id,
        type: "issue_created",
        payload: {},
      },
    });

    const res = await request(app)
      .delete(`/issues/${id}`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(204);
    expect(await prisma.issue.count()).toBe(0);
    expect(await prisma.comment.count()).toBe(0);
    expect(await prisma.activity.count()).toBe(0);
    expect(await prisma.issueLabel.count()).toBe(0);
    expect(await prisma.label.count()).toBe(1);
  });

  it("ikinci silme 404", async () => {
    const id = await ayseIssue();
    await request(app).delete(`/issues/${id}`).set("Cookie", ayse.cookie);

    const res = await request(app)
      .delete(`/issues/${id}`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(404);
  });

  it("viewer silemez 403", async () => {
    const id = await ayseIssue();
    const veli = await signUp(app, "Veli");
    await addMember(veli, "viewer");

    const res = await request(app)
      .delete(`/issues/${id}`)
      .set("Cookie", veli.cookie);

    expect(res.status).toBe(403);
    expect(await prisma.issue.count()).toBe(1);
  });
});

// Faz 2 faz sonu: uç durumlar.
describe("issue input edge cases", () => {
  it("accepts a 200-char title, rejects 201 chars and whitespace-only titles; counter does not move", async () => {
    const ok = await createIssue(ayse, { title: "a".repeat(200) });
    const tooLong = await createIssue(ayse, { title: "a".repeat(201) });
    const blank = await createIssue(ayse, { title: " \t\n " });

    expect(ok.status).toBe(201);
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.details[0].path).toBe("title");
    expect(blank.status).toBe(400);
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
    });
    expect(project.issueCounter).toBe(1);
  });

  it("accepts a 20000-char description and rejects 20001 chars", async () => {
    const ok = await createIssue(ayse, {
      title: "x",
      description: "d".repeat(20_000),
    });
    const tooLong = await createIssue(ayse, {
      title: "y",
      description: "d".repeat(20_001),
    });

    expect(ok.status).toBe(201);
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.details[0].path).toBe("description");
  });

  it("round-trips Unicode title and description (Turkish, emoji, RTL, zero-width)", async () => {
    const title = "Şimşek ⚡ إصلاح\u200b";
    const description = "Çok satırlı\n\n👩‍💻 **kalın** \u202Eters";
    const id = await ayseIssue({ title, description });

    const res = await request(app)
      .get(`/issues/${id}`)
      .set("Cookie", ayse.cookie);

    expect(res.body.issue).toMatchObject({ title, description });
  });

  it.each([
    ["bilinmeyen status", { title: "x", status: "archived" }, "status"],
    ["bilinmeyen priority", { title: "x", priority: "critical" }, "priority"],
    [
      "UUID olmayan assigneeId",
      { title: "x", assigneeId: "ayse" },
      "assigneeId",
    ],
    ["sayı başlık", { title: 42 }, "title"],
    ["başlık yok", {}, "title"],
  ])("create rejects %s with 400 on the right field", async (_, body, path) => {
    const res = await createIssue(ayse, body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    const paths = (res.body.error.details as { path: string }[]).map(
      (d) => d.path,
    );
    expect(paths).toContain(path);
    expect(await prisma.issue.count()).toBe(0);
  });

  it("create ignores client-supplied rank, number, projectId, closedAt and createdById", async () => {
    const other = await createProject(ayse, workspaceId, "API");
    const mehmet = await signUp(app, "Mehmet");

    const res = await createIssue(ayse, {
      title: "x",
      rank: "!!!",
      number: 999,
      projectId: other,
      closedAt: "2000-01-01T00:00:00.000Z",
      createdById: mehmet.id,
    });

    expect(res.status).toBe(201);
    expect(res.body.issue).toMatchObject({
      projectId,
      number: 1,
      closedAt: null,
      createdById: ayse.id,
    });
    expect(res.body.issue.rank).not.toBe("!!!");
  });

  it("PATCH rejects null title and 201-char title, issue unchanged", async () => {
    const id = await ayseIssue();
    const before = await prisma.issue.findUniqueOrThrow({ where: { id } });

    const nullTitle = await patchIssue(ayse, id, { title: null });
    const longTitle = await patchIssue(ayse, id, { title: "a".repeat(201) });

    expect(nullTitle.status).toBe(400);
    expect(longTitle.status).toBe(400);
    expect(await prisma.issue.findUniqueOrThrow({ where: { id } })).toEqual(
      before,
    );
  });

  it("unauthenticated create, PATCH and DELETE return 401", async () => {
    const id = await ayseIssue();

    const responses = await Promise.all([
      request(app).post(`/projects/${projectId}/issues`).send({ title: "x" }),
      request(app).patch(`/issues/${id}`).send({ title: "x" }),
      request(app).delete(`/issues/${id}`),
    ]);

    expect(responses.map((r) => r.status)).toEqual([401, 401, 401]);
    expect(await prisma.issue.count()).toBe(1);
  });
});

describe("labelIds edge cases", () => {
  it("one valid label plus a non-existent id → 400, existing labels kept", async () => {
    const id = await ayseIssue();
    const bug = await createLabel("bug");
    await patchIssue(ayse, id, { labelIds: [bug] });

    const res = await patchIssue(ayse, id, {
      labelIds: [bug, "00000000-0000-4000-8000-000000000000"],
    });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("labelIds");
    expect(
      (await prisma.issueLabel.findMany({ where: { issueId: id } })).map(
        (l) => l.labelId,
      ),
    ).toEqual([bug]);
  });

  it("non-UUID label id → 400", async () => {
    const id = await ayseIssue();
    const res = await patchIssue(ayse, id, { labelIds: ["bug"] });
    expect(res.status).toBe(400);
  });

  it("exactly 20 labels is accepted", async () => {
    const id = await ayseIssue();
    const ids = await Promise.all(
      Array.from({ length: 20 }, (_, i) => createLabel(`l${i}`)),
    );

    const res = await patchIssue(ayse, id, { labelIds: ids });

    expect(res.status).toBe(200);
    expect(res.body.issue.labelIds).toHaveLength(20);
  });

  it("sending the same labelIds twice is idempotent (no duplicate links)", async () => {
    const id = await ayseIssue();
    const bug = await createLabel("bug");

    await patchIssue(ayse, id, { labelIds: [bug] });
    const res = await patchIssue(ayse, id, { labelIds: [bug] });

    expect(res.status).toBe(200);
    expect(res.body.issue.labelIds).toEqual([bug]);
    expect(await prisma.issueLabel.count()).toBe(1);
  });

  it("a same-named label from another project mixed with own label → 400", async () => {
    // İki etiketin adı da "bug": kontrol adla değil ID ve projeyle yapılmalı.
    const id = await ayseIssue();
    const own = await createLabel("bug");
    const otherProject = await createProject(ayse, workspaceId, "API");
    const foreign = await createLabel("bug", otherProject);

    const res = await patchIssue(ayse, id, { labelIds: [own, foreign] });

    expect(res.status).toBe(400);
    expect(await prisma.issueLabel.count()).toBe(0);
  });

  it("parallel PATCHes with the same labelIds all succeed and leave exactly one link", async () => {
    const id = await ayseIssue();
    const bug = await createLabel("bug");

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        patchIssue(ayse, id, { labelIds: [bug] }),
      ),
    );

    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(await prisma.issueLabel.count()).toBe(1);
  });

  it("parallel PATCHes with different label sets: final set equals one of the requests (no union)", async () => {
    const id = await ayseIssue();
    const bug = await createLabel("bug");
    const ui = await createLabel("ui");

    const responses = await Promise.all([
      patchIssue(ayse, id, { labelIds: [bug] }),
      patchIssue(ayse, id, { labelIds: [ui] }),
    ]);

    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    const links = await prisma.issueLabel.findMany({ where: { issueId: id } });
    expect(links).toHaveLength(1);
  });
});
