import { pino } from "pino";
import { config } from "./config.js";

// Uygulamanın tek logger'ı. Çıktı JSON satırlarıdır (üretimde log toplayıcılar böyle okur).
export const logger = pino({
  // Testlerde log kalabalığı olmasın.
  level: config.NODE_ENV === "test" ? "silent" : "info",
  // Bu yollardaki değerler loga hiç yazılmaz, yerine "[Redacted]" yazılır.
  // Çerez = oturum kimliği, authorization = token; ele geçen loglardan oturum çalınmasın.
  redact: [
    "req.headers.cookie",
    "req.headers.authorization",
    'res.headers["set-cookie"]',
    "password",
    "*.password",
    "*.passwordHash",
  ],
});
