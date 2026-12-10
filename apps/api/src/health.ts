import { Router } from "express";
import { prisma } from "./db.js";
import { redis } from "./redis.js";

export const healthRouter = Router();

// Ayakta mıyız? Yük dengeleyici / Docker healthcheck / izleme bunu yoklar.
// Veritabanı ve Redis'e gerçekten sorgu atar; biri cevap vermezse 503.
healthRouter.get("/healthz", async (req, res) => {
  // İkisini paralel dene; biri hata verse de diğerinin sonucunu bekle.
  const [database, cache] = await Promise.allSettled([
    prisma.$queryRaw`SELECT 1`,
    redis.ping(),
  ]);

  if (database.status === "fulfilled" && cache.status === "fulfilled") {
    res.json({ status: "ok" });
    return;
  }

  req.log.warn(
    {
      // Error'ı string'e çevir: pino sadece "err" anahtarındaki Error'ı serileştirir,
      // başka anahtarda message/stack görünmez ({} çıkar).
      database: database.status === "rejected" ? String(database.reason) : "ok",
      redis: cache.status === "rejected" ? String(cache.reason) : "ok",
    },
    "Sağlık kontrolü başarısız",
  );
  res.status(503).json({
    status: "unavailable",
    // Hangisinin kapalı olduğu (hata ayrıntısı değil; o sadece loga).
    database: database.status === "fulfilled" ? "ok" : "down",
    redis: cache.status === "fulfilled" ? "ok" : "down",
  });
});
