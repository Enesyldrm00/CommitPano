import { createServer } from "node:http";
import { config } from "./config.js";
import { logger } from "./logger.js";
import { redis } from "./redis.js";

// Oturumlar Redis'te; Redis'e bağlanmadan istek kabul etme.
// (Prisma ilk sorguda kendisi bağlanır.)
await redis.connect();

// app.ts bağlantıdan sonra yüklenir: hız sınırı depoları oluşturulurken Redis'e
// Lua betiği yükler; statik import'ta bu, bağlantıdan önce çalışıp hata loglardı.
const { createApp } = await import("./app.js");
const { createRealtime } = await import("./realtime.js");

// Express ve Socket.IO aynı HTTP sunucusunu (aynı portu) paylaşır.
const httpServer = createServer(createApp());
createRealtime(httpServer);

// Port dolu (EADDRINUSE) gibi dinleme hataları "error" olayıyla gelir.
httpServer.on("error", (error) => {
  logger.fatal({ err: error }, "Sunucu başlatılamadı");
  process.exit(1);
});
httpServer.listen(config.PORT, () => {
  logger.info(`API http://localhost:${config.PORT} adresinde dinliyor`);
});
