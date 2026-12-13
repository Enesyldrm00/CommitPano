import type { IssueStatus, Role } from "@commitpano/shared";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { signUp, type TestUser } from "../test/helpers.js";
import { createApp } from "./app.js";
import { prisma } from "./db.js";

// POST /issues/:id/move (ROADMAP Faz 2).

const app = createApp();

let ayse: TestUser;
let workspaceId: string;
let projectId: string;

type MoveBody = {
  status: IssueStatus;
  afterId: string | null;
  beforeId: string | null;
};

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

async function createIssue(
  title: string,
  status: IssueStatus = "backlog",
  pId = projectId,
  user = ayse,
): Promise<string> {
  const res = await request(app)
    .post(`/projects/${pId}/issues`)
    .set("Cookie", user.cookie)
    .send({ title, status });
  return res.body.issue.id as string;
}

function move(id: string, body: MoveBody, user = ayse) {
  return request(app)
    .post(`/issues/${id}/move`)
    .set("Cookie", user.cookie)
    .send(body);
}

// Panonun sunucudaki hâli: sütun → başlıklar (sayfa yenilenince görülen sıra).
async function board(): Promise<Record<string, string[]>> {
  const res = await request(app)
    .get(`/projects/${projectId}/issues`)
    .set("Cookie", ayse.cookie);
  const result: Record<string, string[]> = {};
  for (const issue of res.body.issues as { status: string; title: string }[]) {
    (result[issue.status] ??= []).push(issue.title);
  }
  return result;
}

async function addMember(user: TestUser, role: Role) {
  await prisma.membership.create({
    data: { workspaceId, userId: user.id, role },
  });
}

let a: string;
let b: string;
let c: string;

beforeEach(async () => {
  ayse = await signUp(app, "Ayse");
  workspaceId = await createWorkspace(ayse, "acme");
  projectId = await createProject(ayse, workspaceId, "WEB");
  a = await createIssue("A");
  b = await createIssue("B");
  c = await createIssue("C");
});

describe("sütun içi yeniden sıralama", () => {
  it("C'yi A ile B'nin arasına taşır", async () => {
    const res = await move(c, { status: "backlog", afterId: a, beforeId: b });

    expect(res.status).toBe(200);
    expect(await board()).toEqual({ backlog: ["A", "C", "B"] });
  });

  it("en başa (afterId null)", async () => {
    await move(c, { status: "backlog", afterId: null, beforeId: a });
    expect(await board()).toEqual({ backlog: ["C", "A", "B"] });
  });

  it("en sona (beforeId null)", async () => {
    await move(a, { status: "backlog", afterId: c, beforeId: null });
    expect(await board()).toEqual({ backlog: ["B", "C", "A"] });
  });

  it("yerinde bırakma (kendi komşuları arasına) sırayı bozmaz", async () => {
    const res = await move(b, { status: "backlog", afterId: a, beforeId: c });

    expect(res.status).toBe(200);
    expect(await board()).toEqual({ backlog: ["A", "B", "C"] });
  });

  it("rank'ı sunucu hesaplar ve updatedAt ilerler", async () => {
    const before = await prisma.issue.findUniqueOrThrow({ where: { id: c } });

    const res = await move(c, { status: "backlog", afterId: a, beforeId: b });

    const rank = res.body.issue.rank as string;
    const [rankA, rankB] = await Promise.all(
      [a, b].map(
        async (id) =>
          (await prisma.issue.findUniqueOrThrow({ where: { id } })).rank,
      ),
    );
    expect(rankA! < rank && rank < rankB!).toBe(true);
    expect(
      new Date(res.body.issue.updatedAt as string).getTime(),
    ).toBeGreaterThan(before.updatedAt.getTime());
  });
});

describe("sütunlar arası taşıma", () => {
  it("boş sütuna (iki komşu da null)", async () => {
    const res = await move(b, {
      status: "todo",
      afterId: null,
      beforeId: null,
    });

    expect(res.status).toBe(200);
    expect(res.body.issue).toMatchObject({ status: "todo", rank: "V" });
    expect(await board()).toEqual({ backlog: ["A", "C"], todo: ["B"] });
  });

  it("dolu sütunun ortasına", async () => {
    const x = await createIssue("X", "todo");
    const y = await createIssue("Y", "todo");

    await move(a, { status: "todo", afterId: x, beforeId: y });

    expect(await board()).toEqual({
      backlog: ["B", "C"],
      todo: ["X", "A", "Y"],
    });
  });

  it("art arda 50 rastgele taşıma: sunucudaki sıra beklenen sırayla aynı", async () => {
    // Beklenen pano JS'te tutulur; her taşımadan sonra sunucuyla karşılaştırılır.
    const statuses: IssueStatus[] = ["backlog", "todo", "done"];
    const ids: Record<string, string> = { A: a, B: b, C: c };
    for (const t of ["D", "E", "F"]) ids[t] = await createIssue(t);
    const expected: Record<string, string[]> = {
      backlog: ["A", "B", "C", "D", "E", "F"],
      todo: [],
      done: [],
    };

    let seed = 11;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    for (let i = 0; i < 50; i++) {
      const titles = Object.keys(ids);
      const title = titles[Math.floor(random() * titles.length)]!;
      const from = statuses.find((s) => expected[s]!.includes(title))!;
      expected[from] = expected[from]!.filter((t) => t !== title);
      const to = statuses[Math.floor(random() * statuses.length)]!;
      const column = expected[to]!;
      const pos = Math.floor(random() * (column.length + 1));
      const after = column[pos - 1];
      const before = column[pos];
      column.splice(pos, 0, title);

      const res = await move(ids[title]!, {
        status: to,
        afterId: after ? ids[after]! : null,
        beforeId: before ? ids[before]! : null,
      });
      expect(res.status, `${i}. taşıma`).toBe(200);
    }

    const actual = await board();
    for (const s of statuses) expect(actual[s] ?? []).toEqual(expected[s]);
  });
});

describe("closedAt", () => {
  it("done'a girince yazılır", async () => {
    const res = await move(a, {
      status: "done",
      afterId: null,
      beforeId: null,
    });
    expect(res.body.issue.closedAt).toEqual(expect.any(String));
  });

  it("done içinde yer değiştirince korunur", async () => {
    const first = await move(a, {
      status: "done",
      afterId: null,
      beforeId: null,
    });
    await move(b, { status: "done", afterId: a, beforeId: null });

    const res = await move(b, { status: "done", afterId: null, beforeId: a });

    expect(res.body.issue.status).toBe("done");
    const closedA = await prisma.issue.findUniqueOrThrow({ where: { id: a } });
    expect(closedA.closedAt?.toISOString()).toBe(first.body.issue.closedAt);
    const closedB = await prisma.issue.findUniqueOrThrow({ where: { id: b } });
    expect(res.body.issue.closedAt).toBe(closedB.closedAt?.toISOString());
  });

  it("done'dan çıkınca temizlenir", async () => {
    await move(a, { status: "done", afterId: null, beforeId: null });

    const res = await move(a, {
      status: "in_progress",
      afterId: null,
      beforeId: null,
    });

    expect(res.body.issue.closedAt).toBeNull();
  });
});

describe("geçersiz komşular → 400, hiçbir şey değişmez", () => {
  async function expectUnchanged(fn: () => Promise<{ status: number }>) {
    const before = await prisma.issue.findMany({ orderBy: { id: "asc" } });
    const res = await fn();
    expect(res.status).toBe(400);
    expect(await prisma.issue.findMany({ orderBy: { id: "asc" } })).toEqual(
      before,
    );
  }

  it("başka projeden komşu", async () => {
    const api = await createProject(ayse, workspaceId, "API");
    const other = await createIssue("Başka", "backlog", api);

    await expectUnchanged(() =>
      move(c, { status: "backlog", afterId: other, beforeId: null }),
    );
  });

  it("başka çalışma alanından komşu (varlığı sızmaz, aynı 400)", async () => {
    const yabanci = await signUp(app, "Yabanci");
    const ws = await createWorkspace(yabanci, "baska");
    const p = await createProject(yabanci, ws, "OTH");
    const foreign = await createIssue("Gizli", "backlog", p, yabanci);

    await expectUnchanged(() =>
      move(c, { status: "backlog", afterId: foreign, beforeId: null }),
    );
  });

  it("komşu hedef sütunda değil", async () => {
    await expectUnchanged(() =>
      move(c, { status: "todo", afterId: a, beforeId: null }),
    );
  });

  it("olmayan komşu", async () => {
    await expectUnchanged(() =>
      move(c, {
        status: "backlog",
        afterId: "00000000-0000-4000-8000-000000000000",
        beforeId: null,
      }),
    );
  });

  it("görev kendi komşusu", async () => {
    await expectUnchanged(() =>
      move(b, { status: "backlog", afterId: b, beforeId: c }),
    );
  });

  it("ters sıralı komşular (afterId alttaki)", async () => {
    await expectUnchanged(() =>
      move(c, { status: "backlog", afterId: b, beforeId: a }),
    );
  });

  it("aynı komşu iki tarafta", async () => {
    await expectUnchanged(() =>
      move(c, { status: "backlog", afterId: a, beforeId: a }),
    );
  });

  it.each([
    ["geçersiz durum", { status: "closed", afterId: null, beforeId: null }],
    ["afterId eksik", { status: "todo", beforeId: null }],
    ["UUID olmayan komşu", { status: "todo", afterId: "x", beforeId: null }],
  ])("%s", async (_, body) => {
    await expectUnchanged(() =>
      request(app)
        .post(`/issues/${c}/move`)
        .set("Cookie", ayse.cookie)
        .send(body),
    );
  });
});

describe("eski pano → 409", () => {
  it("komşular bitişik değil (araya başka kart girmiş)", async () => {
    // İstemci A ile C'yi komşu sanıyor ama aralarında B var.
    const d = await createIssue("D");
    const res = await move(d, { status: "backlog", afterId: a, beforeId: c });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
    expect(await board()).toEqual({ backlog: ["A", "B", "C", "D"] });
  });

  it("başa taşımada (afterId null) beforeId'nin üstünde kart varsa 409", async () => {
    // İstemci B'yi sütunun ilk kartı sanıyor ama üstünde A var.
    const res = await move(c, {
      status: "backlog",
      afterId: null,
      beforeId: b,
    });

    expect(res.status).toBe(409);
    expect(await board()).toEqual({ backlog: ["A", "B", "C"] });
  });

  it("komşu arada başka sütuna taşınmışsa 400 (ROADMAP: komşu hedef sütunda değil)", async () => {
    // İstemci A'yı hâlâ backlog'da sanıyor; biri onu todo'ya taşımış.
    await move(a, { status: "todo", afterId: null, beforeId: null });

    const res = await move(c, { status: "backlog", afterId: a, beforeId: b });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("afterId");
  });

  it("dolu sütunu boş sanmak", async () => {
    const x = await createIssue("X", "todo");

    const res = await move(a, {
      status: "todo",
      afterId: null,
      beforeId: null,
    });

    expect(res.status).toBe(409);
    expect(
      (await prisma.issue.findUniqueOrThrow({ where: { id: x } })).status,
    ).toBe("todo");
  });

  it("aynı boşluğa iki paralel taşıma: biri 200, diğeri 409; rank'lar benzersiz", async () => {
    const x = await createIssue("X", "todo");
    const y = await createIssue("Y", "todo");

    const results = await Promise.all([
      move(a, { status: "todo", afterId: x, beforeId: y }),
      move(b, { status: "todo", afterId: x, beforeId: y }),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const todo = await prisma.issue.findMany({ where: { status: "todo" } });
    expect(new Set(todo.map((i) => i.rank)).size).toBe(todo.length);
  });

  it("sona taşıma ile paralel görev oluşturma: aynı rank çıkmaz", async () => {
    const [moveA, , moveB] = await Promise.all([
      move(a, { status: "backlog", afterId: c, beforeId: null }),
      createIssue("Yeni"),
      move(b, { status: "todo", afterId: null, beforeId: null }),
      createIssue("Yeni2"),
    ]);

    // Oluşturma önce kilidi alırsa C artık son değil: taşıma 409 olabilir, ama asla 500 değil.
    expect([200, 409]).toContain(moveA.status);
    expect(moveB.status).toBe(200);
    expect(await prisma.issue.count()).toBe(5);
    const issues = await prisma.issue.findMany();
    const keys = issues.map((i) => `${i.status}:${i.rank}`);
    expect(new Set(keys).size).toBe(issues.length);
  });
});

describe("yetki", () => {
  it("member taşıyabilir, viewer 403", async () => {
    const mehmet = await signUp(app, "Mehmet");
    await addMember(mehmet, "member");
    const veli = await signUp(app, "Veli");
    await addMember(veli, "viewer");

    const asViewer = await move(
      c,
      { status: "todo", afterId: null, beforeId: null },
      veli,
    );
    const asMember = await move(
      c,
      { status: "todo", afterId: null, beforeId: null },
      mehmet,
    );

    expect(asViewer.status).toBe(403);
    expect(asMember.status).toBe(200);
  });

  it("olmayan görev 404", async () => {
    const res = await move("00000000-0000-4000-8000-000000000000", {
      status: "todo",
      afterId: null,
      beforeId: null,
    });
    expect(res.status).toBe(404);
  });
});

// Faz 2 faz sonu: uç durumlar.
describe("move edge cases", () => {
  it("null/null inside its own non-empty column is a stale board → 409, nothing changes", async () => {
    // A backlog'da tek değil (B ve C de orada): "sütun boş" iddiası yanlış.
    const res = await move(a, {
      status: "backlog",
      afterId: null,
      beforeId: null,
    });

    expect(res.status).toBe(409);
    expect(await board()).toEqual({ backlog: ["A", "B", "C"] });
  });

  it("null/null for the only card of its column succeeds; closedAt in done is preserved", async () => {
    await move(a, { status: "done", afterId: null, beforeId: null });
    const closed = await prisma.issue.findUniqueOrThrow({ where: { id: a } });

    const res = await move(a, {
      status: "done",
      afterId: null,
      beforeId: null,
    });

    expect(res.status).toBe(200);
    expect(res.body.issue.closedAt).toBe(closed.closedAt!.toISOString());
  });

  it("moving the top card to the top again (afterId null, beforeId = next) keeps the order", async () => {
    const res = await move(a, {
      status: "backlog",
      afterId: null,
      beforeId: b,
    });

    expect(res.status).toBe(200);
    expect(await board()).toEqual({ backlog: ["A", "B", "C"] });
  });

  it("moving the last card to the end again (beforeId null) keeps the order", async () => {
    const res = await move(c, {
      status: "backlog",
      afterId: b,
      beforeId: null,
    });

    expect(res.status).toBe(200);
    expect(await board()).toEqual({ backlog: ["A", "B", "C"] });
  });

  it("60 moves into the same gap keep the order and the rank length reasonable", async () => {
    // Hep son kartı ilk ikisinin arasına koy: anahtar her adımda aynı boşlukta daralır.
    const order = ["A", "B", "C"];
    const ids: Record<string, string> = { A: a, B: b, C: c };
    for (let i = 0; i < 60; i++) {
      const last = order.pop()!;
      const res = await move(ids[last]!, {
        status: "backlog",
        afterId: ids[order[0]!]!,
        beforeId: ids[order[1]!]!,
      });
      expect(res.status).toBe(200);
      order.splice(1, 0, last);
    }

    expect(await board()).toEqual({ backlog: order });
    const ranks = (await prisma.issue.findMany()).map((i) => i.rank.length);
    expect(Math.max(...ranks)).toBeLessThan(30);
  });

  it.each([
    ["dizi gövde", [1, 2]],
    ["null gövde", null],
    ["beforeId eksik", { status: "todo", afterId: null }],
    ["status sayı", { status: 1, afterId: null, beforeId: null }],
  ])("rejects %s with 400", async (_, body) => {
    const res = await request(app)
      .post(`/issues/${c}/move`)
      .set("Cookie", ayse.cookie)
      .set("Content-Type", "application/json")
      .send(JSON.stringify(body));

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(await board()).toEqual({ backlog: ["A", "B", "C"] });
  });

  it("unauthenticated move returns 401 and changes nothing", async () => {
    const res = await request(app)
      .post(`/issues/${c}/move`)
      .send({ status: "todo", afterId: null, beforeId: null });

    expect(res.status).toBe(401);
    expect(await board()).toEqual({ backlog: ["A", "B", "C"] });
  });

  it("parallel moves of the same card to different columns: card ends in exactly one, closedAt matches status", async () => {
    const results = await Promise.all([
      move(a, { status: "todo", afterId: null, beforeId: null }),
      move(a, { status: "done", afterId: null, beforeId: null }),
      move(a, { status: "in_review", afterId: null, beforeId: null }),
    ]);

    // Hepsi boş sütun hedefliyor, sıraya girip hepsi başarılı olmalı; 500 yok.
    for (const r of results) expect(r.status).toBe(200);
    const row = await prisma.issue.findUniqueOrThrow({ where: { id: a } });
    expect(["todo", "done", "in_review"]).toContain(row.status);
    expect(row.closedAt === null).toBe(row.status !== "done");
  });

  it("move racing with delete of the same card: 200 or 404, never 500", async () => {
    const [moved, deleted] = await Promise.all([
      move(c, { status: "backlog", afterId: a, beforeId: b }),
      request(app).delete(`/issues/${c}`).set("Cookie", ayse.cookie),
    ]);

    expect([200, 404]).toContain(moved.status);
    expect(deleted.status).toBe(204);
    expect(await board()).toEqual({ backlog: ["A", "B"] });
  });

  it("move racing with delete of a neighbor: 200 or 400, never 500", async () => {
    const [moved, deleted] = await Promise.all([
      move(c, { status: "backlog", afterId: a, beforeId: b }),
      request(app).delete(`/issues/${a}`).set("Cookie", ayse.cookie),
    ]);

    expect([200, 400]).toContain(moved.status);
    expect(deleted.status).toBe(204);
    const backlog = (await board()).backlog;
    expect(backlog).toHaveLength(2);
  });

  it("beforeId from another project in the same status → 400 on beforeId", async () => {
    // Komşu aynı statüde ama başka projede: status eşleşmesi tek başına yetmez.
    const api = await createProject(ayse, workspaceId, "API");
    const foreignTop = await createIssue("Dış", "backlog", api);

    const res = await move(c, {
      status: "backlog",
      afterId: null,
      beforeId: foreignTop,
    });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("beforeId");
  });
});
