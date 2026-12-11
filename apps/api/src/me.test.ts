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

// Faz 1 sonu uç durumları.
describe("PATCH /me edge cases", () => {
  async function otherUser(email: string) {
    const res = await request(app).post("/auth/register").send({
      email,
      password: "dogru-at-pil-zimba",
      name: "Diğer",
    });
    return {
      id: res.body.user.id as string,
      cookie: res
        .get("Set-Cookie")!
        .find((c) => c.startsWith(`${SESSION_COOKIE}=`))!
        .split(";")[0]!,
    };
  }

  it.each(["a_b-1", "123", "___", "---", "a".repeat(29) + "_"])(
    "accepts username made only of allowed characters: %s",
    async (username) => {
      const res = await patchMe({ username });

      expect(res.status).toBe(200);
      expect(res.body.user.username).toBe(username);
    },
  );

  it.each([
    ["number", 123],
    ["null", null],
    ["leading space", " abc"],
    ["trailing newline", "abc\n"],
    ["empty string", ""],
  ])("rejects username of type/shape %s with 400", async (_, username) => {
    const res = await patchMe({ username });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("username");
  });

  it("accepts a 100-char name, rejects 101 chars", async () => {
    expect((await patchMe({ name: "a".repeat(100) })).status).toBe(200);

    const res = await patchMe({ name: "a".repeat(101) });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("name");
  });

  it("trims the name", async () => {
    const res = await patchMe({ name: "  Ayşe Y.  " });

    expect(res.body.user.name).toBe("Ayşe Y.");
  });

  it("two users claiming the same free username in parallel: one 200, one 409", async () => {
    const other = await otherUser("mehmet@example.com");

    const results = await Promise.all([
      patchMe({ username: "ortak" }),
      request(app)
        .patch("/me")
        .set("Cookie", other.cookie)
        .send({ username: "ortak" }),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.user.count({ where: { username: "ortak" } })).toBe(1);
  });

  it("409 on username leaves the name in the same request unchanged", async () => {
    await otherUser("mehmet@example.com");

    const res = await patchMe({ name: "Yeni Ad", username: "mehmet" });

    expect(res.status).toBe(409);
    const me = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(me.name).toBe("Ayşe");
  });

  it("a username taken via PATCH is skipped by later auto-generated usernames", async () => {
    expect((await patchMe({ username: "zeynep" })).status).toBe(200);

    await otherUser("zeynep@example.com");

    const zeynep = await prisma.user.findUniqueOrThrow({
      where: { email: "zeynep@example.com" },
    });
    expect(zeynep.username).toBe("zeynep2");
  });

  it("githubId and avatarUrl cannot be set through PATCH /me", async () => {
    const res = await patchMe({
      name: "Ayşe",
      githubId: 1,
      avatarUrl: "https://kotu.site/x.png",
      githubLinked: true,
    });

    expect(res.status).toBe(200);
    const me = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(me.githubId).toBeNull();
    expect(me.avatarUrl).toBeNull();
    expect(res.body.user.githubLinked).toBe(false);
  });

  it("deleted user's session gets 401 on PATCH and the session is destroyed", async () => {
    await prisma.user.delete({ where: { id: userId } });

    const res = await patchMe({ name: "Hayalet" });

    expect(res.status).toBe(401);
    expect(await redis.keys("sess:*")).toEqual([]);
  });
});
