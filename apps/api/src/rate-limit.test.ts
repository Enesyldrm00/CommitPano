import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { redis } from "./redis.js";

const app = createApp();

const creds = { email: "ayse@example.com", password: "yanlis-sifre" };

describe("hız sınırı", () => {
  it("11. giriş denemesi 429 ve tek tip hata döner", async () => {
    for (let i = 1; i <= 10; i++) {
      const res = await request(app).post("/auth/login").send(creds);
      expect(res.status).toBe(401);
    }

    const res = await request(app).post("/auth/login").send(creds);

    expect(res.status).toBe(429);
    expect(res.body).toEqual({
      error: { code: "RATE_LIMITED", message: expect.any(String) },
    });
    expect(res.get("RateLimit-Policy")).toMatch(/q=10/);
  });

  // Sınır IP'ye göre: doğru şifreyle denemek de sayılır, kilit açılmaz.
  it("sınır aşılınca doğru bilgilerle giriş de 429 alır", async () => {
    await request(app).post("/auth/register").send({
      email: creds.email,
      password: "dogru-at-pil-zimba",
      name: "Ayşe",
    });
    for (let i = 0; i < 10; i++) {
      await request(app).post("/auth/login").send(creds);
    }

    const res = await request(app)
      .post("/auth/login")
      .send({ email: creds.email, password: "dogru-at-pil-zimba" });

    expect(res.status).toBe(429);
  });

  it("11. kayıt denemesi 429", async () => {
    for (let i = 1; i <= 10; i++) {
      const res = await request(app).post("/auth/register").send({});
      expect(res.status).toBe(400);
    }

    const res = await request(app).post("/auth/register").send({});

    expect(res.status).toBe(429);
  });

  it("giriş ve kayıt sayaçları ayrı", async () => {
    for (let i = 0; i < 10; i++) {
      await request(app).post("/auth/login").send(creds);
    }

    const res = await request(app).post("/auth/register").send({});

    expect(res.status).toBe(400);
  });

  it("sayaç Redis'te, 15 dakikalık süreyle tutulur", async () => {
    await request(app).post("/auth/login").send(creds);

    const keys = await redis.keys("rl:login:*");
    expect(keys).toHaveLength(1);
    const ttl = await redis.pTTL(keys[0]!);
    expect(ttl).toBeGreaterThan(15 * 60 * 1000 - 60_000);
    expect(ttl).toBeLessThanOrEqual(15 * 60 * 1000);
  });

  it("korunmayan uçlar sınırdan etkilenmez", async () => {
    for (let i = 0; i < 11; i++) {
      await request(app).post("/auth/login").send(creds);
    }

    expect((await request(app).get("/healthz")).status).toBe(200);
    expect((await request(app).post("/auth/logout")).status).toBe(204);
  });
});
