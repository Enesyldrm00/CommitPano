import { rateLimit } from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import { HttpError } from "./errors.js";
import { redis } from "./redis.js";

// IP başına, pencere içinde en fazla `limit` istek; fazlası 429.
// Sayaçlar Redis'te ("rl:<ad>:<ip>"): API yeniden başlasa da ya da birden çok
// kopya çalışsa da ortak sayılır. Her uç kendi adıyla ayrı sayılır.
// Not: Caddy arkasında gerçek IP için Express'te "trust proxy" gerekir (Faz 3);
// yoksa tüm istekler proxy'nin IP'sinden geliyor görünür.
export function createRateLimit(name: string, limit: number, windowMs: number) {
  return rateLimit({
    windowMs,
    limit,
    // Yanıtta RateLimit / RateLimit-Policy başlıkları (IETF taslağı); eski X-RateLimit-* yok.
    standardHeaders: "draft-8",
    legacyHeaders: false,
    store: new RedisStore({
      prefix: `rl:${name}:`,
      sendCommand: (...args: string[]) => redis.sendCommand(args),
    }),
    // 429'u da tek tip hata formatında dön.
    handler: (_req, _res, next) => {
      next(
        new HttpError(
          429,
          "RATE_LIMITED",
          "Çok fazla istek; biraz sonra tekrar deneyin",
        ),
      );
    },
  });
}

const FIFTEEN_MINUTES = 15 * 60 * 1000;

// Şifre deneme (brute force) ve toplu hesap açmaya karşı.
export const registerRateLimit = createRateLimit(
  "register",
  10,
  FIFTEEN_MINUTES,
);
export const loginRateLimit = createRateLimit("login", 10, FIFTEEN_MINUTES);
// GitHub akışını başlatmak oturum açıyor; Redis'i şişirmek için betikle çağrılmasın.
export const githubRateLimit = createRateLimit("github", 20, FIFTEEN_MINUTES);
// Davet oluşturma: toplu link üretmeyi yavaşlatır. Kabul: 32 baytlık token tahmin
// edilemez ama yine de deneme yanılma (ve gereksiz DB sorgusu) sınırlı olsun.
export const inviteCreateRateLimit = createRateLimit(
  "invite-create",
  20,
  FIFTEEN_MINUTES,
);
export const inviteAcceptRateLimit = createRateLimit(
  "invite-accept",
  10,
  FIFTEEN_MINUTES,
);
