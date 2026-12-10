import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { prisma } from "./db.js";
import { redis } from "./redis.js";

const app = createApp();

describe("GET /healthz", () => {
  it("veritabanı ve Redis ayaktayken 200 ve { status: ok }", async () => {
    const res = await request(app).get("/healthz");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("veritabanı cevap vermezse 503; hata ayrıntısı yanıta sızmaz", async () => {
    vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(
      new Error("gizli bağlantı ayrıntısı"),
    );

    const res = await request(app).get("/healthz");

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: "unavailable",
      database: "down",
      redis: "ok",
    });
    expect(res.text).not.toContain("gizli");
  });

  it("ikisi birden kapalıysa ikisi de down", async () => {
    vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(new Error("db kapalı"));
    vi.spyOn(redis, "ping").mockRejectedValueOnce(new Error("redis kapalı"));

    const res = await request(app).get("/healthz");

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: "unavailable",
      database: "down",
      redis: "down",
    });
  });

  it("Redis cevap vermezse 503", async () => {
    vi.spyOn(redis, "ping").mockRejectedValueOnce(new Error("redis kapalı"));

    const res = await request(app).get("/healthz");

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: "unavailable",
      database: "ok",
      redis: "down",
    });
  });
});

describe("GET /healthz with a really closed Redis client", () => {
  // Mock değil: istemci gerçekten kapalı. İstek asılı kalmamalı ve 500 değil 503 dönmeli.
  it("returns 503 with redis down instead of hanging or 500", async () => {
    redis.destroy();
    try {
      const res = await request(app).get("/healthz");

      expect(res.status).toBe(503);
      expect(res.body).toEqual({
        status: "unavailable",
        database: "ok",
        redis: "down",
      });
    } finally {
      // Sonraki testler ve setup'taki flushDb için bağlantıyı geri aç.
      await redis.connect();
    }
  });
});
