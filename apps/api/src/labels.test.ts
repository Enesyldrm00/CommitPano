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

function createLabel(user: TestUser, body: object, pId = projectId) {
  return request(app)
    .post(`/projects/${pId}/labels`)
    .set("Cookie", user.cookie)
    .send(body);
}

async function ayseLabel(name = "bug", color = "#ff0000"): Promise<string> {
  const res = await createLabel(ayse, { name, color });
  return res.body.label.id as string;
}

async function addMember(user: TestUser, role: Role) {
  await prisma.membership.create({
    data: { workspaceId, userId: user.id, role },
  });
}

async function createProject(key: string) {
  const res = await request(app)
    .post(`/workspaces/${workspaceId}/projects`)
    .set("Cookie", ayse.cookie)
    .send({ name: key, key });
  return res.body.project.id as string;
}

beforeEach(async () => {
  ayse = await signUp(app, "Ayse");
  const ws = await request(app)
    .post("/workspaces")
    .set("Cookie", ayse.cookie)
    .send({ name: "Acme", slug: "acme" });
  workspaceId = ws.body.workspace.id as string;
  projectId = await createProject("WEB");
});

describe("POST /projects/:id/labels", () => {
  it("oluşturur; renk küçük harfe çevrilir, ad kırpılır", async () => {
    const res = await createLabel(ayse, { name: "  Bug ", color: "#FF00aa" });

    expect(res.status).toBe(201);
    expect(res.body.label).toEqual({
      id: expect.any(String),
      projectId,
      name: "Bug",
      color: "#ff00aa",
    });
  });

  it.each([
    ["# yok", "ff0000"],
    ["kısa biçim", "#f00"],
    ["hex olmayan", "#gg0000"],
    ["renk adı", "red"],
    ["fazladan karakter", "#ff00000"],
    ["CSS enjeksiyonu", "#ff0000;background:url(x)"],
  ])("geçersiz renk (%s) 400", async (_, color) => {
    const res = await createLabel(ayse, { name: "bug", color });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("color");
  });

  it.each([
    ["boş", "   "],
    ["çok uzun", "a".repeat(51)],
  ])("geçersiz ad (%s) 400", async (_, name) => {
    const res = await createLabel(ayse, { name, color: "#ff0000" });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("name");
  });

  it("aynı projede aynı ad 409", async () => {
    await ayseLabel("bug");

    const res = await createLabel(ayse, { name: "bug", color: "#00ff00" });

    expect(res.status).toBe(409);
    expect(await prisma.label.count()).toBe(1);
  });

  it("başka projede aynı ad serbest", async () => {
    await ayseLabel("bug");
    const other = await createProject("API");

    const res = await createLabel(
      ayse,
      { name: "bug", color: "#ff0000" },
      other,
    );

    expect(res.status).toBe(201);
  });

  it("member oluşturabilir, viewer 403", async () => {
    const mehmet = await signUp(app, "Mehmet");
    await addMember(mehmet, "member");
    const veli = await signUp(app, "Veli");
    await addMember(veli, "viewer");

    const asMember = await createLabel(mehmet, {
      name: "a",
      color: "#000000",
    });
    const asViewer = await createLabel(veli, { name: "b", color: "#000000" });

    expect(asMember.status).toBe(201);
    expect(asViewer.status).toBe(403);
  });

  it("olmayan proje 404", async () => {
    const res = await createLabel(
      ayse,
      { name: "bug", color: "#ff0000" },
      "00000000-0000-4000-8000-000000000000",
    );
    expect(res.status).toBe(404);
  });
});

describe("GET /projects/:id/labels", () => {
  it("sadece bu projenin etiketlerini ada göre sıralı döner", async () => {
    await ayseLabel("ui");
    await ayseLabel("bug");
    const other = await createProject("API");
    await createLabel(ayse, { name: "backend", color: "#000000" }, other);

    const res = await request(app)
      .get(`/projects/${projectId}/labels`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(200);
    const labels = res.body.labels as { name: string }[];
    expect(labels.map((l) => l.name)).toEqual(["bug", "ui"]);
  });

  it("viewer görebilir", async () => {
    await ayseLabel();
    const veli = await signUp(app, "Veli");
    await addMember(veli, "viewer");

    const res = await request(app)
      .get(`/projects/${projectId}/labels`)
      .set("Cookie", veli.cookie);

    expect(res.status).toBe(200);
    expect(res.body.labels).toHaveLength(1);
  });
});

describe("PATCH /labels/:id", () => {
  it("ad ve rengi değiştirir", async () => {
    const id = await ayseLabel();

    const res = await request(app)
      .patch(`/labels/${id}`)
      .set("Cookie", ayse.cookie)
      .send({ name: "hata", color: "#00FF00" });

    expect(res.status).toBe(200);
    expect(res.body.label).toMatchObject({ name: "hata", color: "#00ff00" });
  });

  it("sadece rengi değiştirir, ad aynı kalır", async () => {
    const id = await ayseLabel("bug");

    const res = await request(app)
      .patch(`/labels/${id}`)
      .set("Cookie", ayse.cookie)
      .send({ color: "#123456" });

    expect(res.body.label).toMatchObject({ name: "bug", color: "#123456" });
  });

  it("başka etiketin adına çekmek 409", async () => {
    await ayseLabel("bug");
    const id = await ayseLabel("ui");

    const res = await request(app)
      .patch(`/labels/${id}`)
      .set("Cookie", ayse.cookie)
      .send({ name: "bug" });

    expect(res.status).toBe(409);
  });

  it("boş gövde 400", async () => {
    const id = await ayseLabel();
    const res = await request(app)
      .patch(`/labels/${id}`)
      .set("Cookie", ayse.cookie)
      .send({});
    expect(res.status).toBe(400);
  });

  it.each([
    ["UUID olmayan", "abc"],
    ["olmayan", "00000000-0000-4000-8000-000000000000"],
  ])("%s etiket 404", async (_, id) => {
    const res = await request(app)
      .patch(`/labels/${id}`)
      .set("Cookie", ayse.cookie)
      .send({ name: "x" });
    expect(res.status).toBe(404);
  });
});

describe("DELETE /labels/:id", () => {
  it("siler; görev kalır, sadece bağ gider", async () => {
    const id = await ayseLabel();
    const issue = await prisma.issue.create({
      data: {
        projectId,
        number: 1,
        title: "Görev",
        rank: "a0",
        createdById: ayse.id,
        labels: { create: { labelId: id } },
      },
    });

    const res = await request(app)
      .delete(`/labels/${id}`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(204);
    expect(await prisma.label.count()).toBe(0);
    expect(await prisma.issueLabel.count()).toBe(0);
    expect(await prisma.issue.count({ where: { id: issue.id } })).toBe(1);
  });

  it("ikinci silme 404", async () => {
    const id = await ayseLabel();
    await request(app).delete(`/labels/${id}`).set("Cookie", ayse.cookie);

    const res = await request(app)
      .delete(`/labels/${id}`)
      .set("Cookie", ayse.cookie);

    expect(res.status).toBe(404);
  });

  it("oturumsuz 401", async () => {
    const id = await ayseLabel();
    const res = await request(app).delete(`/labels/${id}`);
    expect(res.status).toBe(401);
    expect(await prisma.label.count()).toBe(1);
  });
});
