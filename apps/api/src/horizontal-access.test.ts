import { hasRole, type Role, ROLES } from "@commitpano/shared";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { signUp, type TestUser } from "../test/helpers.js";
import { createApp } from "./app.js";
import { prisma } from "./db.js";

// Yatay yetki (ROADMAP Bölüm 6): A ve B iki ayrı çalışma alanının owner'ı.
// B, A'nın kaynaklarına ID ile istek atar → hepsi 404 ve hiçbir şey değişmez.
// Yeni bir çalışma alanı ucu eklendiğinde bu tabloya da eklenir.

const app = createApp();

type Method = "get" | "post" | "patch" | "delete";
type Ctx = {
  workspaceId: string;
  memberId: string;
  projectId: string;
  labelId: string;
  issueId: string;
  commentId: string;
};
type Endpoint = {
  method: Method;
  path: (c: Ctx) => string;
  body?: object;
  // Bu uç için yetecek en düşük rol; altındakiler 403 almalı.
  minRole: Role;
};

const endpoints: Endpoint[] = [
  {
    method: "get",
    path: (c) => `/workspaces/${c.workspaceId}`,
    minRole: "viewer",
  },
  {
    method: "patch",
    path: (c) => `/workspaces/${c.workspaceId}`,
    body: { name: "Ele geçirildi" },
    minRole: "admin",
  },
  {
    method: "delete",
    path: (c) => `/workspaces/${c.workspaceId}`,
    minRole: "owner",
  },
  {
    method: "get",
    path: (c) => `/workspaces/${c.workspaceId}/members`,
    minRole: "viewer",
  },
  {
    method: "patch",
    path: (c) => `/workspaces/${c.workspaceId}/members/${c.memberId}`,
    body: { role: "admin" },
    minRole: "admin",
  },
  {
    method: "delete",
    path: (c) => `/workspaces/${c.workspaceId}/members/${c.memberId}`,
    minRole: "admin",
  },
  {
    method: "post",
    path: (c) => `/workspaces/${c.workspaceId}/invites`,
    body: { role: "member" },
    minRole: "admin",
  },
  {
    method: "get",
    path: (c) => `/workspaces/${c.workspaceId}/projects`,
    minRole: "viewer",
  },
  {
    method: "post",
    path: (c) => `/workspaces/${c.workspaceId}/projects`,
    body: { name: "Sızma", key: "HACK" },
    minRole: "admin",
  },
  {
    method: "get",
    path: (c) => `/projects/${c.projectId}`,
    minRole: "viewer",
  },
  {
    method: "patch",
    path: (c) => `/projects/${c.projectId}`,
    body: { name: "Ele geçirildi" },
    minRole: "admin",
  },
  {
    method: "delete",
    path: (c) => `/projects/${c.projectId}`,
    minRole: "admin",
  },
  {
    method: "get",
    path: (c) => `/projects/${c.projectId}/labels`,
    minRole: "viewer",
  },
  {
    method: "post",
    path: (c) => `/projects/${c.projectId}/labels`,
    body: { name: "sızma", color: "#000000" },
    minRole: "member",
  },
  {
    method: "patch",
    path: (c) => `/labels/${c.labelId}`,
    body: { name: "ele-gecirildi" },
    minRole: "member",
  },
  {
    method: "delete",
    path: (c) => `/labels/${c.labelId}`,
    minRole: "member",
  },
  {
    method: "get",
    path: (c) => `/projects/${c.projectId}/issues`,
    minRole: "viewer",
  },
  {
    method: "post",
    path: (c) => `/projects/${c.projectId}/issues`,
    body: { title: "Sızma" },
    minRole: "member",
  },
  {
    method: "get",
    path: (c) => `/issues/${c.issueId}`,
    minRole: "viewer",
  },
  {
    method: "patch",
    path: (c) => `/issues/${c.issueId}`,
    body: { title: "Ele geçirildi" },
    minRole: "member",
  },
  {
    method: "delete",
    path: (c) => `/issues/${c.issueId}`,
    minRole: "member",
  },
  {
    method: "post",
    path: (c) => `/issues/${c.issueId}/move`,
    body: { status: "done", afterId: null, beforeId: null },
    minRole: "member",
  },
  {
    method: "get",
    path: (c) => `/issues/${c.issueId}/comments`,
    minRole: "viewer",
  },
  {
    method: "post",
    path: (c) => `/issues/${c.issueId}/comments`,
    body: { body: "Sızma" },
    minRole: "member",
  },
  // Hedef yorumu üye yazdı; B ve rolü yetmeyenler yazar değil, ama 404/403 yazar
  // kontrolünden önce gelmeli.
  {
    method: "patch",
    path: (c) => `/comments/${c.commentId}`,
    body: { body: "Ele geçirildi" },
    minRole: "member",
  },
  {
    method: "delete",
    path: (c) => `/comments/${c.commentId}`,
    minRole: "member",
  },
];

const label = (e: Endpoint) =>
  `${e.method.toUpperCase()} ${e.path({
    workspaceId: ":id",
    memberId: ":userId",
    projectId: ":id",
    labelId: ":id",
    issueId: ":id",
    commentId: ":id",
  })}`;

function send(user: TestUser, e: Endpoint, ctx: Ctx) {
  const req = request(app)[e.method](e.path(ctx)).set("Cookie", user.cookie);
  return e.body ? req.send(e.body) : req;
}

let a: TestUser;
let b: TestUser;
// A'nın çalışma alanı ve oradaki sıradan bir üye (üye uçlarının hedefi).
let ctx: Ctx;

async function createWorkspace(owner: TestUser, slug: string) {
  const res = await request(app)
    .post("/workspaces")
    .set("Cookie", owner.cookie)
    .send({ name: slug, slug });
  return res.body.workspace.id as string;
}

// Tablolardaki her şeyin anlık görüntüsü: isteklerden sonra hiçbir şey değişmemiş olmalı.
async function snapshot() {
  return {
    workspaces: await prisma.workspace.findMany({ orderBy: { id: "asc" } }),
    memberships: await prisma.membership.findMany({
      orderBy: [{ workspaceId: "asc" }, { userId: "asc" }],
    }),
    invites: await prisma.invite.count(),
    projects: await prisma.project.findMany({ orderBy: { id: "asc" } }),
    labels: await prisma.label.findMany({ orderBy: { id: "asc" } }),
    issues: await prisma.issue.findMany({ orderBy: { id: "asc" } }),
    issueLabels: await prisma.issueLabel.count(),
    comments: await prisma.comment.findMany({ orderBy: { id: "asc" } }),
  };
}

beforeEach(async () => {
  a = await signUp(app, "A");
  b = await signUp(app, "B");
  const workspaceId = await createWorkspace(a, "a-alani");
  await createWorkspace(b, "b-alani");
  const uye = await signUp(app, "Uye");
  await prisma.membership.create({
    data: { workspaceId, userId: uye.id, role: "member" },
  });
  const project = await prisma.project.create({
    data: { workspaceId, name: "Web", key: "WEB" },
  });
  const bug = await prisma.label.create({
    data: { projectId: project.id, name: "bug", color: "#ff0000" },
  });
  const issue = await prisma.issue.create({
    data: {
      projectId: project.id,
      number: 1,
      title: "Görev",
      rank: "V",
      createdById: a.id,
    },
  });
  const comment = await prisma.comment.create({
    data: { issueId: issue.id, authorId: uye.id, body: "Yorum" },
  });
  ctx = {
    issueId: issue.id,
    commentId: comment.id,
    workspaceId,
    memberId: uye.id,
    projectId: project.id,
    labelId: bug.id,
  };
});

describe("başka çalışma alanının kaynakları → 404, hiçbir şey değişmez", () => {
  it.each(endpoints.map((e) => [label(e), e] as const))("%s", async (_, e) => {
    const before = await snapshot();

    const res = await send(b, e, ctx);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(await snapshot()).toEqual(before);
  });

  it("B kendi çalışma alanının üyesi olmayan A'yı hedef alırsa 404", async () => {
    const bWorkspace = (
      await prisma.workspace.findFirstOrThrow({
        where: { slug: "b-alani" },
      })
    ).id;

    const res = await request(app)
      .delete(`/workspaces/${bWorkspace}/members/${a.id}`)
      .set("Cookie", b.cookie);

    expect(res.status).toBe(404);
    expect(await prisma.membership.count({ where: { userId: a.id } })).toBe(1);
  });

  it("B'nin çalışma alanı listesinde A'nınki yok", async () => {
    const res = await request(app).get("/workspaces").set("Cookie", b.cookie);

    const workspaces = res.body.workspaces as { slug: string }[];
    expect(workspaces.map((w) => w.slug)).toEqual(["b-alani"]);
  });
});

describe("rolü yetmeyen üye → 403, hiçbir şey değişmez", () => {
  // Her uç için, o ucun en düşük rolünün altında kalan her rol.
  const cases = endpoints.flatMap((e) =>
    ROLES.filter((role) => !hasRole(role, e.minRole)).map(
      (role) => [`${role} → ${label(e)}`, role, e] as const,
    ),
  );

  it.each(cases)("%s", async (_, role, e) => {
    const user = await signUp(app, "Rol");
    await prisma.membership.create({
      data: { workspaceId: ctx.workspaceId, userId: user.id, role },
    });
    const before = await snapshot();

    const res = await send(user, e, ctx);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
    expect(await snapshot()).toEqual(before);
  });
});

// Faz 1 sonu uç durumları: geçersiz ID'ler ve roller arası sızıntı.
describe("malformed ids → 404 on every workspace endpoint, nothing changes", () => {
  // A kendi çalışma alanının owner'ı; yine de bozuk ID'lerle 500 değil 404 almalı.
  const badIds = [
    "not-a-uuid",
    "1' OR '1'='1",
    "00000000-0000-0000-0000-00000000000g",
  ];
  const cases = endpoints.flatMap((e) =>
    badIds.map(
      (bad) =>
        [
          `${label(e)} with workspace id ${JSON.stringify(bad)}`,
          e,
          bad,
        ] as const,
    ),
  );

  it.each(cases)("%s", async (_, e, bad) => {
    const before = await snapshot();

    // Yoldaki ID hangisiyse (çalışma alanı ya da proje) bozuk olsun.
    const res = await send(a, e, {
      workspaceId: encodeURIComponent(bad),
      memberId: ctx.memberId,
      projectId: encodeURIComponent(bad),
      labelId: encodeURIComponent(bad),
      issueId: encodeURIComponent(bad),
      commentId: encodeURIComponent(bad),
    });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
    expect(await snapshot()).toEqual(before);
  });

  const memberEndpoints = endpoints.filter((e) =>
    e
      .path({
        workspaceId: "w",
        memberId: "m",
        projectId: "p",
        labelId: "l",
        issueId: "i",
        commentId: "c",
      })
      .includes("/members/"),
  );
  it.each(memberEndpoints.map((e) => [label(e), e] as const))(
    "%s with malformed member id returns 404 for the owner",
    async (_, e) => {
      const before = await snapshot();

      const res = await send(a, e, { ...ctx, memberId: "not-a-uuid" });

      expect(res.status).toBe(404);
      expect(await snapshot()).toEqual(before);
    },
  );
});

describe("roles do not leak across workspaces", () => {
  it("owner of workspace B who is only a viewer in A gets 403 on A's admin endpoints", async () => {
    // B kendi alanında owner; A'da viewer. B'deki rolü A'ya taşınmamalı.
    await prisma.membership.create({
      data: { workspaceId: ctx.workspaceId, userId: b.id, role: "viewer" },
    });
    const before = await snapshot();

    const results = await Promise.all(
      endpoints
        .filter((e) => e.minRole !== "viewer")
        .map((e) => send(b, e, ctx)),
    );

    expect(results.map((r) => r.status)).toEqual(results.map(() => 403));
    expect(await snapshot()).toEqual(before);
  });

  it("a session cookie invalidated by logout cannot reach any workspace endpoint", async () => {
    await request(app).post("/auth/logout").set("Cookie", a.cookie);
    const before = await snapshot();

    for (const e of endpoints) {
      const res = await send(a, e, ctx);
      expect(res.status, label(e)).toBe(401);
    }
    expect(await snapshot()).toEqual(before);
  });
});
