import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorHandler } from "./errors.js";
import { redis } from "./redis.js";
import {
  SESSION_COOKIE,
  logIn,
  logOut,
  requireAuth,
  sessionMiddleware,
} from "./session.js";

// Auth route'ları henüz yok; oturum yardımcılarını küçük bir test uygulamasıyla sınıyoruz.
const USER_ID = "00000000-0000-4000-8000-000000000001";

function createTestApp() {
  const app = express();
  app.use(sessionMiddleware);
  app.post("/login", async (req, res) => {
    await logIn(req, USER_ID);
    res.json({ ok: true });
  });
  app.post("/logout", async (req, res) => {
    await logOut(req, res);
    res.status(204).end();
  });
  app.get("/protected", requireAuth, (req, res) => {
    res.json({ userId: req.session.userId });
  });
  app.get("/public", (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler);
  return app;
}

// "cp.sid=s%3A<id>.<imza>; Path=/; ..." → "cp.sid=s%3A<id>.<imza>"
function sessionCookie(res: request.Response): string {
  const cookies = res.get("Set-Cookie") ?? [];
  const cookie = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!cookie) throw new Error("Oturum çerezi yazılmadı");
  return cookie.split(";")[0]!;
}

// İmzalı çerez değerinden oturum ID'si: "s:<id>.<imza>"
function sessionId(cookie: string): string {
  const value = decodeURIComponent(cookie.split("=")[1]!);
  return value.slice(2, value.lastIndexOf("."));
}

describe("oturum", () => {
  const app = createTestApp();

  it("oturumsuz istek korumalı route'ta 401 ve tek tip hata döner", async () => {
    const res = await request(app).get("/protected");

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      error: { code: "UNAUTHORIZED", message: expect.any(String) },
    });
  });

  it("giriş yapmamış ziyaretçiye çerez yazmaz, Redis'e oturum açmaz", async () => {
    const res = await request(app).get("/public");

    expect(res.get("Set-Cookie")).toBeUndefined();
    expect(await redis.keys("sess:*")).toEqual([]);
  });

  it("girişte httpOnly, SameSite=Lax, 7 günlük çerez yazar; test ortamında Secure yok", async () => {
    const res = await request(app).post("/login");
    const raw = res.get("Set-Cookie")![0]!;

    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/SameSite=Lax/i);
    expect(raw).toMatch(/Path=\//);
    expect(raw).not.toMatch(/Secure/i);
    expect(raw).not.toMatch(/Domain=/i);

    const expires = new Date(/Expires=([^;]+)/.exec(raw)![1]!).getTime();
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    expect(expires - Date.now()).toBeGreaterThan(sevenDays - 60_000);
    expect(expires - Date.now()).toBeLessThanOrEqual(sevenDays);
  });

  it("oturum Redis'te tutulur, TTL çerezin süresiyle uyumlu", async () => {
    const cookie = sessionCookie(await request(app).post("/login"));
    const key = `sess:${sessionId(cookie)}`;

    expect(JSON.parse((await redis.get(key))!)).toMatchObject({
      userId: USER_ID,
    });
    const ttl = await redis.ttl(key);
    expect(ttl).toBeGreaterThan(7 * 24 * 60 * 60 - 60);
    expect(ttl).toBeLessThanOrEqual(7 * 24 * 60 * 60);
  });

  it("girişten sonra çerezle korumalı route açılır", async () => {
    const cookie = sessionCookie(await request(app).post("/login"));

    const res = await request(app).get("/protected").set("Cookie", cookie);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ userId: USER_ID });
  });

  it("girişte oturum kimliği yenilenir, eski kimlik geçersiz olur (session fixation)", async () => {
    const first = sessionCookie(await request(app).post("/login"));

    const second = sessionCookie(
      await request(app).post("/login").set("Cookie", first),
    );

    expect(sessionId(second)).not.toBe(sessionId(first));
    expect(await redis.exists(`sess:${sessionId(first)}`)).toBe(0);
    expect(
      (await request(app).get("/protected").set("Cookie", first)).status,
    ).toBe(401);
    expect(
      (await request(app).get("/protected").set("Cookie", second)).status,
    ).toBe(200);
  });

  it("çıkışta oturum Redis'ten silinir, çerez temizlenir, eski çerez 401 alır", async () => {
    const cookie = sessionCookie(await request(app).post("/login"));

    const res = await request(app).post("/logout").set("Cookie", cookie);

    expect(res.status).toBe(204);
    expect(await redis.exists(`sess:${sessionId(cookie)}`)).toBe(0);
    const cleared = res.get("Set-Cookie")![0]!;
    expect(cleared).toMatch(new RegExp(`^${SESSION_COOKIE}=;`));
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(
      (await request(app).get("/protected").set("Cookie", cookie)).status,
    ).toBe(401);
  });

  it("imzası bozulmuş çerez oturum açmaz", async () => {
    const cookie = sessionCookie(await request(app).post("/login"));
    // İmzanın son karakterini değiştir.
    const last = cookie.at(-1) === "A" ? "B" : "A";
    const tampered = cookie.slice(0, -1) + last;

    const res = await request(app).get("/protected").set("Cookie", tampered);

    expect(res.status).toBe(401);
  });

  it("imzasız, elle yazılmış oturum kimliği kabul edilmez", async () => {
    const cookie = sessionCookie(await request(app).post("/login"));

    const res = await request(app)
      .get("/protected")
      .set("Cookie", `${SESSION_COOKIE}=${sessionId(cookie)}`);

    expect(res.status).toBe(401);
  });
});
