import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { usernameBase } from "./auth.js";
import { prisma } from "./db.js";
import { redis } from "./redis.js";
import { SESSION_COOKIE } from "./session.js";

const app = createApp();

const valid = {
  email: "ayse@example.com",
  password: "dogru-at-pil-zimba",
  name: "Ayşe Yılmaz",
};

function register(body: object) {
  return request(app).post("/auth/register").send(body);
}

describe("usernameBase", () => {
  it.each([
    ["ayse", "ayse"],
    ["Ayse.Yilmaz+test", "ayseyilmaztest"],
    ["dev_ops-1", "dev_ops-1"],
    // Türkçe karakterler [a-z] dışında: atılır ("kr" kalır, kısa → "user").
    ["şükrü", "user"],
    ["gülşen", "glen"],
    ["a", "user"],
    ["ab", "user"],
    ["...", "user"],
    [`${"x".repeat(40)}`, "x".repeat(30)],
    // GitHub login'leri: harf, rakam, tire.
    ["Octo-Cat", "octo-cat"],
  ])("%s → %s", (source, expected) => {
    expect(usernameBase(source)).toBe(expected);
  });
});

describe("POST /auth/register", () => {
  it("kullanıcıyı oluşturur, 201 ve şifresiz kullanıcı döner, oturum açar", async () => {
    const res = await register(valid);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      user: {
        id: expect.any(String),
        email: "ayse@example.com",
        name: "Ayşe Yılmaz",
        username: "ayse",
        avatarUrl: null,
        createdAt: expect.any(String),
        githubLinked: false,
      },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password|argon2/i);

    // Oturum açıldı: çerez yazıldı, Redis'teki oturumda bu kullanıcı var.
    const cookie = res
      .get("Set-Cookie")!
      .find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    expect(cookie).toBeDefined();
    const keys = await redis.keys("sess:*");
    expect(keys).toHaveLength(1);
    expect(JSON.parse((await redis.get(keys[0]!))!)).toMatchObject({
      userId: res.body.user.id,
    });
  });

  it("şifreyi argon2id ile hash'leyip saklar, düz metin saklamaz", async () => {
    await register(valid);

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: valid.email },
    });
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.passwordHash).not.toContain(valid.password);
  });

  it("e-postayı kırpıp küçük harfe çevirir", async () => {
    const res = await register({ ...valid, email: "  AYSE@Example.COM " });

    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe("ayse@example.com");
  });

  it("kayıtlı e-postaya 409 döner (büyük/küçük harf farkı da aynı adres)", async () => {
    await register(valid);

    const res = await register({ ...valid, email: "Ayse@Example.com" });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: { code: "CONFLICT", message: expect.any(String) },
    });
    expect(await prisma.user.count()).toBe(1);
  });

  it("kullanıcı adı çakışırsa sayı eki verir", async () => {
    const first = await register(valid);
    const second = await register({ ...valid, email: "ayse@other.com" });
    const third = await register({ ...valid, email: "AYSE@third.com" });

    expect(first.body.user.username).toBe("ayse");
    expect(second.body.user.username).toBe("ayse2");
    expect(third.body.user.username).toBe("ayse3");
  });

  it("30 karakterlik ad çakışınca ek için kırpar, 30'u aşmaz", async () => {
    const local = "x".repeat(30);
    await register({ ...valid, email: `${local}@a.com` });

    const res = await register({ ...valid, email: `${local}@b.com` });

    expect(res.body.user.username).toBe("x".repeat(29) + "2");
  });

  it("kırpılmış ekli ad da dolunca sıradaki eki verir (3. ve 10. kullanıcı)", async () => {
    const local = "x".repeat(30);
    const names: string[] = [];
    for (let i = 0; i < 10; i++) {
      const res = await register({ ...valid, email: `${local}@d${i}.com` });
      expect(res.status).toBe(201);
      names.push(res.body.user.username as string);
    }

    expect(names[2]).toBe("x".repeat(29) + "3");
    expect(names[9]).toBe("x".repeat(28) + "10");
    expect(new Set(names).size).toBe(10);
  });

  it("aynı kullanıcı adına düşen paralel kayıtların hepsi farklı adla başarılı olur", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        register({ ...valid, email: `ayse@domain${i}.com` }),
      ),
    );

    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    const usernames = results.map((r) => r.body.user.username as string);
    expect(new Set(usernames).size).toBe(5);
  });

  it("aynı e-postayla paralel kayıtlardan sadece biri başarılı, diğerleri 409", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => register(valid)),
    );

    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409]);
    expect(await prisma.user.count()).toBe(1);
  });

  it.each([
    ["geçersiz e-posta", { ...valid, email: "ayse" }, "email"],
    ["7 karakterlik şifre", { ...valid, password: "1234567" }, "password"],
    [
      "257 karakterlik şifre",
      { ...valid, password: "a".repeat(257) },
      "password",
    ],
    ["boş ad", { ...valid, name: "   " }, "name"],
    ["eksik ad", { email: valid.email, password: valid.password }, "name"],
  ])("%s → 400 ve alan ayrıntısı", async (_case, body, field) => {
    const res = await register(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details).toContainEqual({
      path: field,
      message: expect.any(String),
    });
    expect(await prisma.user.count()).toBe(0);
  });

  it("tam 8 karakterlik şifreyi kabul eder", async () => {
    const res = await register({ ...valid, password: "12345678" });

    expect(res.status).toBe(201);
  });

  it("hata yanıtında gönderilen şifre geri dönmez", async () => {
    const res = await register({
      ...valid,
      email: "x",
      password: "gizli-sifre-123",
    });

    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain("gizli-sifre-123");
  });

  // Başka bir site form ile (JSON olmadan) istek atabilir; bu gövde ayrıştırılmaz.
  it("JSON olmayan gövdeyi (form) 400 ile reddeder", async () => {
    const res = await request(app)
      .post("/auth/register")
      .type("form")
      .send(valid);

    expect(res.status).toBe(400);
    expect(await prisma.user.count()).toBe(0);
  });

  it("başarısız kayıtta çerez yazmaz", async () => {
    await register(valid);

    const res = await register(valid);

    expect(res.status).toBe(409);
    expect(res.get("Set-Cookie")).toBeUndefined();
  });
});

function login(body: object) {
  return request(app).post("/auth/login").send(body);
}

function cookieOf(res: request.Response): string {
  const cookie = res
    .get("Set-Cookie")
    ?.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!cookie) throw new Error("Oturum çerezi yazılmadı");
  return cookie.split(";")[0]!;
}

describe("POST /auth/login", () => {
  it("doğru bilgilerle 200, şifresiz kullanıcı ve oturum çerezi döner", async () => {
    await register(valid);

    const res = await login({ email: valid.email, password: valid.password });

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      email: valid.email,
      username: "ayse",
    });
    expect(Object.keys(res.body.user as object).sort()).toEqual(
      [
        "avatarUrl",
        "createdAt",
        "email",
        "githubLinked",
        "id",
        "name",
        "username",
      ].sort(),
    );
    expect(JSON.stringify(res.body)).not.toMatch(/password|argon2/i);
    const me = await request(app).get("/me").set("Cookie", cookieOf(res));
    expect(me.status).toBe(200);
  });

  it("e-postayı büyük harf ve boşlukla yazsa da girer", async () => {
    await register(valid);

    const res = await login({
      email: "  AYSE@EXAMPLE.COM ",
      password: valid.password,
    });

    expect(res.status).toBe(200);
  });

  it("yanlış şifre ve kayıtsız e-posta birebir aynı 401 yanıtını alır", async () => {
    await register(valid);

    const wrongPassword = await login({
      email: valid.email,
      password: "yanlis-sifre",
    });
    const unknownEmail = await login({
      email: "yok@example.com",
      password: valid.password,
    });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
    expect(wrongPassword.body.error.code).toBe("UNAUTHORIZED");
    expect(wrongPassword.get("Set-Cookie")).toBeUndefined();
  });

  it("şifresi olmayan (GitHub ile açılmış) hesaba şifreyle giriş 401", async () => {
    await prisma.user.create({
      data: { email: "gh@example.com", name: "GH", username: "gh-user" },
    });

    const res = await login({ email: "gh@example.com", password: "herhangi" });

    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe("E-posta veya şifre hatalı");
  });

  it("şifre kuralı girişte uygulanmaz: kısa şifre 400 değil 401", async () => {
    await register(valid);

    const res = await login({ email: valid.email, password: "kisa" });

    expect(res.status).toBe(401);
  });

  it.each([
    ["eksik şifre", { email: "ayse@example.com" }],
    ["boş şifre", { email: "ayse@example.com", password: "" }],
    ["geçersiz e-posta", { email: "ayse", password: "x" }],
    ["şifre string değil", { email: "ayse@example.com", password: 12345678 }],
  ])("%s → 400", async (_case, body) => {
    const res = await login(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("girişte oturum kimliği yenilenir: girişten önceki çerez işe yaramaz", async () => {
    const before = cookieOf(await register(valid));

    const res = await request(app)
      .post("/auth/login")
      .set("Cookie", before)
      .send({ email: valid.email, password: valid.password });

    expect(cookieOf(res)).not.toBe(before);
    expect((await request(app).get("/me").set("Cookie", before)).status).toBe(
      401,
    );
  });
});

describe("POST /auth/logout", () => {
  it("204 döner, eski çerez artık /me'yi açmaz", async () => {
    const cookie = cookieOf(await register(valid));

    const res = await request(app).post("/auth/logout").set("Cookie", cookie);

    expect(res.status).toBe(204);
    expect((await request(app).get("/me").set("Cookie", cookie)).status).toBe(
      401,
    );
    expect(await redis.keys("sess:*")).toEqual([]);
  });

  it("oturum yokken de 204 döner", async () => {
    const res = await request(app).post("/auth/logout");

    expect(res.status).toBe(204);
  });

  it("bir cihazdan çıkış diğer cihazın oturumunu kapatmaz", async () => {
    await register(valid);
    const creds = { email: valid.email, password: valid.password };
    const laptop = cookieOf(await login(creds));
    const phone = cookieOf(await login(creds));

    await request(app).post("/auth/logout").set("Cookie", laptop);

    expect((await request(app).get("/me").set("Cookie", phone)).status).toBe(
      200,
    );
  });
});

// Faz 1 sonu uç durumları.
describe("session fixation and session switching", () => {
  it("registering while holding another user's session issues a new session id and kills the old one", async () => {
    const before = cookieOf(await register(valid));

    const res = await request(app)
      .post("/auth/register")
      .set("Cookie", before)
      .send({ ...valid, email: "mehmet@example.com", name: "Mehmet" });

    expect(res.status).toBe(201);
    const after = cookieOf(res);
    expect(after).not.toBe(before);
    expect((await request(app).get("/me").set("Cookie", before)).status).toBe(
      401,
    );
    const me = await request(app).get("/me").set("Cookie", after);
    expect(me.body.user.email).toBe("mehmet@example.com");
  });

  it("an attacker-planted pre-auth session (from GET /auth/github) is replaced on login", async () => {
    await register(valid);
    // Saldırgan bir oturum başlatıp çerezini kurbana yerleştirir.
    const planted = cookieOf(await request(app).get("/auth/github"));

    const res = await request(app)
      .post("/auth/login")
      .set("Cookie", planted)
      .send({ email: valid.email, password: valid.password });

    expect(res.status).toBe(200);
    expect(cookieOf(res)).not.toBe(planted);
    // Saldırganın elindeki çerez kurbanın oturumunu açmıyor.
    expect((await request(app).get("/me").set("Cookie", planted)).status).toBe(
      401,
    );
  });

  it("failed login with an existing session keeps that session intact", async () => {
    const cookie = cookieOf(await register(valid));

    const res = await request(app)
      .post("/auth/login")
      .set("Cookie", cookie)
      .send({ email: valid.email, password: "yanlis-sifre" });

    expect(res.status).toBe(401);
    expect((await request(app).get("/me").set("Cookie", cookie)).status).toBe(
      200,
    );
  });

  it("logging out twice with the same cookie is 204 both times", async () => {
    const cookie = cookieOf(await register(valid));

    const first = await request(app).post("/auth/logout").set("Cookie", cookie);
    const second = await request(app)
      .post("/auth/logout")
      .set("Cookie", cookie);

    expect([first.status, second.status]).toEqual([204, 204]);
  });

  it("the old cookie stays invalid after logging in again", async () => {
    const old = cookieOf(await register(valid));
    await request(app).post("/auth/logout").set("Cookie", old);

    await login({ email: valid.email, password: valid.password });

    expect((await request(app).get("/me").set("Cookie", old)).status).toBe(401);
  });
});

describe("registration boundary values", () => {
  it("accepts a 100-char name and rejects 101 chars", async () => {
    expect((await register({ ...valid, name: "a".repeat(100) })).status).toBe(
      201,
    );

    const res = await register({
      ...valid,
      email: "mehmet@example.com",
      name: "a".repeat(101),
    });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("name");
  });

  it("accepts a 256-char password", async () => {
    expect(
      (await register({ ...valid, password: "a".repeat(256) })).status,
    ).toBe(201);
  });

  it("rejects an email longer than 254 chars", async () => {
    const res = await register({
      ...valid,
      email: `${"a".repeat(64)}@${"b".repeat(186)}.com`,
    });

    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("email");
  });

  it("ignores a client-supplied username and passwordHash", async () => {
    const res = await register({
      ...valid,
      username: "admin",
      passwordHash: "$argon2id$v=19$m=1,t=1,p=1$x$y",
    });

    expect(res.status).toBe(201);
    expect(res.body.user.username).toBe("ayse");
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: valid.email },
    });
    expect(user.passwordHash).not.toBe("$argon2id$v=19$m=1,t=1,p=1$x$y");
  });
});
