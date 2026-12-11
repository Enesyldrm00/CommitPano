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
type Ctx = { workspaceId: string; memberId: string };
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
];

const label = (e: Endpoint) =>
  `${e.method.toUpperCase()} ${e.path({ workspaceId: ":id", memberId: ":userId" })}`;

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
  ctx = { workspaceId, memberId: uye.id };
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
