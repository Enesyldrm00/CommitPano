import { config } from "./config.js";
import { logger } from "./logger.js";
import { redis } from "./redis.js";

// Oturumlar Redis'te; Redis'e bağlanmadan istek kabul etme.
// (Prisma ilk sorguda kendisi bağlanır.)
await redis.connect();

// app.ts bağlantıdan sonra yüklenir: hız sınırı depoları oluşturulurken Redis'e
// Lua betiği yükler; statik import'ta bu, bağlantıdan önce çalışıp hata loglardı.
const { createApp } = await import("./app.js");
const app = createApp();

// Express 5: dinleme hatası (ör. port dolu, EADDRINUSE) callback'e ilk argüman olarak gelir.
app.listen(config.PORT, (error) => {
  if (error) {
    logger.fatal({ err: error }, "Sunucu başlatılamadı");
    process.exit(1);
  }
  logger.info(`API http://localhost:${config.PORT} adresinde dinliyor`);
});
