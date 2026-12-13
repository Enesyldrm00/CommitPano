import type { Role } from "@commitpano/shared";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { signUp, type TestUser } from "../test/helpers.js";
import { createApp } from "./app.js";
import { prisma } from "./db.js";

const app = createApp();

// Ayşe çalışma alanının owner'ı; diğer roller testte eklenir.
let ayse: TestUser;
let workspaceId: string;
let issueId: string;

async function addMember(name: string, role: Role): Promise<TestUser> {
  const user = await signUp(app, name);
  await prisma.membership.create({
    data: { workspaceId, userId: user.id, role },
  });
  return user;
}

function postComment(user: TestUser, body: unknown, id = issueId) {
  return request(app)
    .post(`/issues/${id}/comments`)
    .set("Cookie", user.cookie)
    .send({ body });
}

async function commentOf(user: TestUser, body = "İlk yorum") {
  const res = await postComment(user, body);
  expect(res.status).toBe(201);
  return res.body.comment.id as string;
}

function editComment(user: TestUser, id: string, body: unknown) {
  return request(app)
    .patch(`/comments/${id}`)
    .set("Cookie", user.cookie)
    .send({ body });
}

function deleteComment(user: TestUser, id: string) {
  return request(app).delete(`/comments/${id}`).set("Cookie", user.cookie);
}

beforeEach(async () => {
  ayse = await signUp(app, "Ayse");
  const ws = await request(app)
    .post("/workspaces")
    .set("Cookie", ayse.cookie)
    .send({ name: "Acme", slug: "acme" });
  workspaceId = ws.body.workspace.id as string;
  const project = await request(app)
    .post(`/workspaces/${workspaceId}/projects`)
    .set("Cookie", ayse.cookie)
    .send({ name: "Web", key: "WEB" });
  const issue = await request(app)
    .post(`/projects/${project.body.project.id}/issues`)
    .set("Cookie", ayse.cookie)
    .send({ title: "Görev" });
  issueId = issue.body.issue.id as string;
});

describe("POST /issues/:id/comments", () => {
  it("oluşturur; yazar bilgisi döner, edited_at boş", async () => {
    const res = await postComment(ayse, "**Merhaba**");

    expect(res.status).toBe(201);
    expect(res.body.comment).toEqual({
      id: expect.any(String),
      issueId,
      body: "**Merhaba**",
      createdAt: expect.any(String),
      editedAt: null,
      author: { id: ayse.id, name: "Ayse", username: "ayse", avatarUrl: null },
    });
  });

  it("yanıtta yazarın e-postası ve şifre hash'i yok", async () => {
    const res = await postComment(ayse, "x");

    const text = JSON.stringify(res.body);
    expect(text).not.toContain("ayse@example.com");
    expect(text).not.toMatch(/password|argon2/i);
  });

  it.each([
    ["boş", ""],
    ["sadece boşluk", "   \n "],
    ["çok uzun", "a".repeat(10_001)],
    ["metin değil", 42],
    ["yok", undefined],
  ])("geçersiz gövde (%s) 400", async (_, body) => {
    const res = await postComment(ayse, body);

    expect(res.status).toBe(400);
    expect(await prisma.comment.count()).toBe(0);
  });

  it("member yazabilir, viewer 403", async () => {
    const member = await addMember("Mehmet", "member");
    const viewer = await addMember("Veli", "viewer");

    expect((await postComment(member, "a")).status).toBe(201);
    const asViewer = await postComment(viewer, "b");

    expect(asViewer.status).toBe(403);
    expect(await prisma.comment.count()).toBe(1);
  });

  it("olmayan görev 404", async () => {
    const res = await postComment(
      ayse,
      "x",
      "00000000-0000-4000-8000-000000000000",
    );
    expect(res.status).toBe(404);
  });
});

describe("Markdown girintisi korunur", () => {
  it("baştaki 4 boşluk (kod bloğu) silinmez", async () => {
    const res = await postComment(ayse, "    const x = 1;\n\nmetin");

    expect(res.status).toBe(201);
    expect(res.body.comment.body).toBe("    const x = 1;\n\nmetin");
  });
});

describe("GET /issues/:id/comments", () => {
  it("eskiden yeniye sıralı döner; viewer okuyabilir", async () => {
    const member = await addMember("Mehmet", "member");
    await commentOf(ayse, "bir");
    await commentOf(member, "iki");
    await commentOf(ayse, "üç");
    const viewer = await addMember("Veli", "viewer");

    const res = await request(app)
      .get(`/issues/${issueId}/comments`)
      .set("Cookie", viewer.cookie);

    expect(res.status).toBe(200);
    const comments = res.body.comments as {
      body: string;
      author: { username: string };
    }[];
    expect(comments.map((c) => c.body)).toEqual(["bir", "iki", "üç"]);
    expect(comments[1]!.author.username).toBe("mehmet");
  });

  it("yorumsuz görevde boş liste", async () => {
    const res = await request(app)
      .get(`/issues/${issueId}/comments`)
      .set("Cookie", ayse.cookie);

    expect(res.body).toEqual({ comments: [] });
  });

  it("sadece o görevin yorumlarını döner", async () => {
    await commentOf(ayse, "bu görevin");
    const issue = await prisma.issue.findUniqueOrThrow({
      where: { id: issueId },
    });
    const other = await prisma.issue.create({
      data: {
        projectId: issue.projectId,
        number: 2,
        title: "Diğer",
        rank: "W",
        createdById: ayse.id,
      },
    });
    await postComment(ayse, "diğer görevin", other.id);

    const res = await request(app)
      .get(`/issues/${issueId}/comments`)
      .set("Cookie", ayse.cookie);

    expect(res.body.comments).toHaveLength(1);
    expect(res.body.comments[0].body).toBe("bu görevin");
  });
});

describe("PATCH /comments/:id", () => {
  it("yazar düzenler; edited_at yazılır", async () => {
    const id = await commentOf(ayse);

    const res = await editComment(ayse, id, "düzeltildi");

    expect(res.status).toBe(200);
    const comment = res.body.comment as {
      body: string;
      createdAt: string;
      editedAt: string | null;
    };
    expect(comment.body).toBe("düzeltildi");
    expect(comment.editedAt).not.toBeNull();
    expect(new Date(comment.editedAt!).getTime()).toBeGreaterThanOrEqual(
      new Date(comment.createdAt).getTime(),
    );
  });

  it.each(["member", "admin"] as const)(
    "başkasının yorumunu %s düzenleyemez 403",
    async (role) => {
      const other = await addMember("Diger", role);
      const id = await commentOf(ayse, "orijinal");

      const res = await editComment(other, id, "ele geçirildi");

      expect(res.status).toBe(403);
      const comment = await prisma.comment.findUniqueOrThrow({
        where: { id },
      });
      expect(comment.body).toBe("orijinal");
      expect(comment.editedAt).toBeNull();
    },
  );

  it("owner bile başkasının yorumunu düzenleyemez 403", async () => {
    const member = await addMember("Mehmet", "member");
    const id = await commentOf(member, "orijinal");

    const res = await editComment(ayse, id, "değişti");

    expect(res.status).toBe(403);
  });

  it("viewer'a düşürülen yazar kendi yorumunu düzenleyemez 403", async () => {
    const member = await addMember("Mehmet", "member");
    const id = await commentOf(member);
    await prisma.membership.update({
      where: { userId_workspaceId: { userId: member.id, workspaceId } },
      data: { role: "viewer" },
    });

    const res = await editComment(member, id, "değişti");

    expect(res.status).toBe(403);
  });

  it("çalışma alanından çıkarılan yazar 404", async () => {
    const member = await addMember("Mehmet", "member");
    const id = await commentOf(member);
    await prisma.membership.delete({
      where: { userId_workspaceId: { userId: member.id, workspaceId } },
    });

    const res = await editComment(member, id, "değişti");

    expect(res.status).toBe(404);
  });

  it("boş gövde 400, yorum değişmez", async () => {
    const id = await commentOf(ayse, "orijinal");

    const res = await editComment(ayse, id, "  ");

    expect(res.status).toBe(400);
    const comment = await prisma.comment.findUniqueOrThrow({ where: { id } });
    expect(comment.body).toBe("orijinal");
  });

  it("olmayan yorum 404", async () => {
    const res = await editComment(
      ayse,
      "00000000-0000-4000-8000-000000000000",
      "x",
    );
    expect(res.status).toBe(404);
  });
});

describe("DELETE /comments/:id", () => {
  it("yazar silebilir 204", async () => {
    const member = await addMember("Mehmet", "member");
    const id = await commentOf(member);

    const res = await deleteComment(member, id);

    expect(res.status).toBe(204);
    expect(await prisma.comment.count()).toBe(0);
  });

  it("viewer başkasının yorumunu silemez 403", async () => {
    const viewer = await addMember("Veli", "viewer");
    const id = await commentOf(ayse);

    const res = await deleteComment(viewer, id);

    expect(res.status).toBe(403);
    expect(await prisma.comment.count()).toBe(1);
  });

  it("başka member silemez 403", async () => {
    const author = await addMember("Mehmet", "member");
    const other = await addMember("Diger", "member");
    const id = await commentOf(author);

    const res = await deleteComment(other, id);

    expect(res.status).toBe(403);
    expect(await prisma.comment.count()).toBe(1);
  });

  it.each(["admin", "owner"] as const)(
    "%s başkasının yorumunu silebilir 204",
    async (role) => {
      const author = await addMember("Mehmet", "member");
      const moderator =
        role === "owner" ? ayse : await addMember("Yonetici", role);
      const id = await commentOf(author);

      const res = await deleteComment(moderator, id);

      expect(res.status).toBe(204);
      expect(await prisma.comment.count()).toBe(0);
    },
  );

  it("viewer'a düşürülen yazar kendi yorumunu silemez 403", async () => {
    const member = await addMember("Mehmet", "member");
    const id = await commentOf(member);
    await prisma.membership.update({
      where: { userId_workspaceId: { userId: member.id, workspaceId } },
      data: { role: "viewer" },
    });

    const res = await deleteComment(member, id);

    expect(res.status).toBe(403);
    expect(await prisma.comment.count()).toBe(1);
  });

  it("ikinci silme 404", async () => {
    const id = await commentOf(ayse);
    await deleteComment(ayse, id);

    const res = await deleteComment(ayse, id);

    expect(res.status).toBe(404);
  });

  it("görev silinince yorumları da silinir", async () => {
    await commentOf(ayse);

    const res = await request(app)
      .delete(`/issues/${issueId}`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(204);
    expect(await prisma.comment.count()).toBe(0);
  });
});

describe("başka çalışma alanından erişim", () => {
  it("başka alanın owner'ı yorumları okuyamaz, yazamaz, düzenleyemez, silemez: 404", async () => {
    const id = await commentOf(ayse, "gizli");
    const stranger = await signUp(app, "Yabanci");
    await request(app)
      .post("/workspaces")
      .set("Cookie", stranger.cookie)
      .send({ name: "Baska", slug: "baska" });

    const responses = await Promise.all([
      request(app)
        .get(`/issues/${issueId}/comments`)
        .set("Cookie", stranger.cookie),
      postComment(stranger, "sızma"),
      editComment(stranger, id, "ele geçirildi"),
      deleteComment(stranger, id),
    ]);

    expect(responses.map((r) => r.status)).toEqual([404, 404, 404, 404]);
    const bodies: unknown[] = responses.map((r) => r.body as unknown);
    expect(JSON.stringify(bodies)).not.toContain("gizli");
    const comments = await prisma.comment.findMany();
    expect(comments.map((c) => c.body)).toEqual(["gizli"]);
  });
});
