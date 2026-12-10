import { createClient } from "redis";
import { config } from "./config.js";
import { logger } from "./logger.js";

// Uygulamanın tek Redis istemcisi (oturumlar, hız sınırı sayaçları).
// Bağlantıyı server.ts açar; testler kendileri açar.
export const redis = createClient({
  url: config.REDIS_URL,
  // Bağlantı koptuğunda komutlar kuyrukta beklemesin, hemen hata versin:
  // aksi halde Redis kapalıyken istekler (ve /healthz) asılı kalır.
  disableOfflineQueue: true,
});

// node-redis: "error" dinleyicisi yoksa ilk ağ hatası süreci çökertir.
// Kopunca kendisi yeniden bağlanmayı dener; biz sadece logluyoruz.
redis.on("error", (err) => {
  logger.error({ err }, "Redis bağlantı hatası");
});
