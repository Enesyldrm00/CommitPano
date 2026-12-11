import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { prisma } from "./db.js";
import { redis } from "./redis.js";
import { SESSION_COOKIE } from "./session.js";

const app = createApp();

let cookie: string;
let userId: string;

// Her testten önce (tablolar temizlendikten sonra) kayıtlı ve oturumu açık bir kullanıcı.
beforeEach(async () => {
  const res = await request(app).post("/auth/register").send({
    email: "ayse@example.com",
    password: "dogru-at-pil-zimba",
    name: "Ayşe",
  });
  userId = res.body.user.id as string;
  cookie = res
    .get("Set-Cookie")!
    .find((c) => c.startsWith(`${SESSION_COOKIE}=`))!
    .split(";")[0]!;
});

function patchMe(body: unknown) {
  return request(app)
    .patch("/me")
    .set("Cookie", cookie)
    .send(body as object);
}

describe("GET /me", () => {
  it("oturum sahibini şifresiz döner", async () => {
    const res = await request(app).get("/me").set("Cookie", cookie);

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      id: userId,
      email: "ayse@example.com",
      username: "ayse",
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password|argon2/i);
  });

  it("oturumsuz 401", async () => {
    const res = await request(app).get("/me");

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHORIZED");
  });

  it("kullanıcı silinmişse 401 ve oturum Redis'ten silinir", async () => {
    await prisma.user.delete({ where: { id: userId } });

    const res = await request(app).get("/me").set("Cookie", cookie);

    expect(res.status).toBe(401);
    expect(await redis.keys("sess:*")).toEqual([]);
  });
});

describe("PATCH /me", () => {
  it("adı ve kullanıcı adını günceller", async () => {
    const res = await patchMe({ name: "  Ayşe Y.  ", username: "ayse_y-1" });

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      name: "Ayşe Y.",
      username: "ayse_y-1",
    });
    const me = await request(app).get("/me").set("Cookie", cookie);
    expect(me.body.user.username).toBe("ayse_y-1");
  });

  it("sadece bir alan gönderilirse diğeri değişmez", async () => {
    const res = await patchMe({ name: "Yeni Ad" });

    expect(res.body.user).toMatchObject({ name: "Yeni Ad", username: "ayse" });
  });

  it("kendi mevcut kullanıcı adını tekrar göndermek 409 değil", async () => {
    const res = await patchMe({ username: "ayse" });

    expect(res.status).toBe(200);
  });

  it("başkasının kullanıcı adı 409", async () => {
    await request(app).post("/auth/register").send({
      email: "mehmet@example.com",
      password: "dogru-at-pil-zimba",
      name: "Mehmet",
    });

    const res = await patchMe({ username: "mehmet" });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("CONFLICT");
  });

  it.each([
    ["2 karakter", "ab"],
    ["31 karakter", "a".repeat(31)],
    ["büyük harf", "Ayse"],
    ["boşluk", "ay se"],
    ["Türkçe karakter", "ayşe"],
    ["nokta", "ayse.y"],
  ])("kullanıcı adı %s → 400", async (_case, username) => {
    const res = await patchMe({ username });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("username");
  });

  it.each(["abc", "a".repeat(30)])(
    "sınır uzunlukta kullanıcı adı kabul: %s",
    async (username) => {
      expect((await patchMe({ username })).status).toBe(200);
    },
  );

  it("boş gövde 400", async () => {
    expect((await patchMe({})).status).toBe(400);
  });

  it("boş ad 400", async () => {
    expect((await patchMe({ name: "   " })).status).toBe(400);
  });

  // Şemada olmayan alanlar (email, passwordHash...) yok sayılır, yazılmaz.
  it("e-posta ve şifre hash'i bu uçtan değiştirilemez", async () => {
    const res = await patchMe({
      name: "X",
      email: "baska@example.com",
      passwordHash: "hack",
    });

    expect(res.status).toBe(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.email).toBe("ayse@example.com");
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it("oturumsuz 401", async () => {
    const res = await request(app).patch("/me").send({ name: "X" });

    expect(res.status).toBe(401);
  });
});
