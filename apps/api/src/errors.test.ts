import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { errorHandler, HttpError } from "./errors.js";
import { parse } from "./validate.js";

const app = createApp();

// Henüz gerçek bir route yok; hata işleyiciyi küçük bir test uygulamasıyla sınıyoruz.
function createTestApp() {
  const testApp = express();
  testApp.use(express.json());
  testApp.post("/items", (req, res) => {
    const body = parse(
      z.object({
        name: z.string().min(1),
        owner: z.object({ email: z.email() }),
      }),
      req.body,
    );
    res.status(201).json(body);
  });
  testApp.get("/conflict", () => {
    throw new HttpError(409, "CONFLICT", "Zaten var");
  });
  testApp.get("/boom", async () => {
    await Promise.resolve();
    throw new Error("veritabanı şifresi: hunter2");
  });
  testApp.use(errorHandler);
  return testApp;
}

describe("hata formatı", () => {
  it("bilinmeyen route → 404 NOT_FOUND", async () => {
    const res = await request(app).get("/yok-boyle-bir-yer");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: { code: "NOT_FOUND", message: expect.any(String) },
    });
  });

  it("bozuk JSON → 400 VALIDATION_ERROR, ayrıntı sızmaz", async () => {
    const res = await request(app)
      .post("/herhangi")
      .set("Content-Type", "application/json")
      .send("{bozuk");

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: { code: "VALIDATION_ERROR", message: expect.any(String) },
    });
    expect(res.text).not.toMatch(/at |SyntaxError/);
  });

  it("geçersiz body → 400 ve hangi alanın hatalı olduğu details'te", async () => {
    const res = await request(createTestApp())
      .post("/items")
      .send({ name: "", owner: { email: "eposta-degil" } });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([
        { path: "name", message: expect.any(String) },
        { path: "owner.email", message: expect.any(String) },
      ]),
    );
  });

  it("geçerli body → doğrulanmış veri route'a ulaşır", async () => {
    const res = await request(createTestApp())
      .post("/items")
      .send({ name: "a", owner: { email: "a@b.co" }, fazla: "alan" });

    expect(res.status).toBe(201);
    // Şemada olmayan alanlar atılır.
    expect(res.body).toEqual({ name: "a", owner: { email: "a@b.co" } });
  });

  it("HttpError kendi status ve kodunu döner; details yoksa alan da yok", async () => {
    const res = await request(createTestApp()).get("/conflict");

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: { code: "CONFLICT", message: "Zaten var" },
    });
  });

  it("beklenmeyen hata (async handler) → 500, mesajı ve yığın izi sızmaz", async () => {
    const res = await request(createTestApp()).get("/boom");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      error: { code: "INTERNAL_ERROR", message: expect.any(String) },
    });
    expect(res.text).not.toContain("hunter2");
  });
});

describe("CORS", () => {
  it("WEB_ORIGIN'e izin verir ve çerezlere (credentials) izin verir", async () => {
    const res = await request(app)
      .get("/healthz")
      .set("Origin", config.WEB_ORIGIN);

    expect(res.headers["access-control-allow-origin"]).toBe(config.WEB_ORIGIN);
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("başka bir origin'e izin vermez", async () => {
    const res = await request(app)
      .get("/healthz")
      .set("Origin", "https://kotu-site.example");

    // cors sabit origin'de başlığı her zaman WEB_ORIGIN olarak yazar; tarayıcı bunu
    // isteği yapan origin'le karşılaştırır, eşleşmezse yanıtı sayfaya vermez.
    // Önemli olan: gelen origin'i yansıtmaması (reflect etmemesi).
    expect(res.headers["access-control-allow-origin"]).not.toBe(
      "https://kotu-site.example",
    );
    expect(res.headers["access-control-allow-origin"]).toBe(config.WEB_ORIGIN);
  });
});

describe("güvenlik başlıkları", () => {
  it("helmet başlıkları var, X-Powered-By yok", async () => {
    const res = await request(app).get("/healthz");

    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});
