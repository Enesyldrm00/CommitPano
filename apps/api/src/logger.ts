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

// İstek URL'sindeki tek kullanımlık sırları maskeler: davet token'ı yolun içinde,
// OAuth code ve state sorguda. Loglara erişen biri bunlarla daveti kabul edemesin.
export function redactUrl(url: string): string {
  return (
    url
      // Express rotaları büyük/küçük harfe duyarsız: /INVITES/... da handler'a ulaşır.
      .replace(/\/invites\/[^/?#]+/i, "/invites/[Redacted]")
      .replace(/([?&](?:code|state)=)[^&#]*/gi, "$1[Redacted]")
  );
}
