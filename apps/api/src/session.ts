import { promisify } from "node:util";
import { RedisStore } from "connect-redis";
import type { Request, RequestHandler, Response } from "express";
import session from "express-session";
import { config } from "./config.js";
import { HttpError } from "./errors.js";
import { redis } from "./redis.js";

// Oturumda tutulan veri. Sadece kullanıcı ID'si: kullanıcının geri kalanı her
// istekte veritabanından okunur (oturumdaki kopya bayatlamasın).
declare module "express-session" {
  interface SessionData {
    userId: string;
    // GitHub'a gidip dönüş arasında: CSRF için state, PKCE için verifier ve
    // akışın amacı (giriş mi, mevcut hesaba bağlama mı). Tek kullanımlık.
    githubOAuth: { state: string; verifier: string; mode: "login" | "link" };
  }
}

// Varsayılan "connect.sid" hangi kütüphanenin kullanıldığını ele veriyor.
export const SESSION_COOKIE = "cp.sid";
const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 gün

const isProduction = config.NODE_ENV === "production";

const cookieOptions = {
  // JavaScript (document.cookie) çerezi okuyamaz: XSS olsa bile oturum kimliği çalınamaz.
  httpOnly: true,
  // Üretimde sadece HTTPS üzerinden gönderilir. Caddy arkasında Express'in isteği
  // HTTPS sayması için "trust proxy" gerekir (Faz 3).
  secure: isProduction,
  // Başka sitelerden gelen POST/fetch isteklerine çerez eklenmez (CSRF'e karşı ilk savunma);
  // app.<alanadi> ile api.<alanadi> aynı site sayıldığı için bizim istekler etkilenmez.
  sameSite: "lax",
  // Yerelde tanımsız → çerez sadece API'nin host'una yazılır.
  domain: config.COOKIE_DOMAIN,
  path: "/",
} as const;

// Socket.IO (Faz 3) aynı ara katmanı kullanacak; bu yüzden modül seviyesinde tek örnek.
export const sessionMiddleware = session({
  name: SESSION_COOKIE,
  secret: config.SESSION_SECRET,
  // Oturumlar Redis'te "sess:<id>" anahtarıyla; süresi çerezin süresiyle aynı (TTL).
  store: new RedisStore({ client: redis }),
  // Değişmeyen oturumu her istekte geri yazma: paralel isteklerde birbirinin
  // değişikliğini ezebilir (connect-redis bunun yerine sadece TTL'i tazeler).
  resave: false,
  // Giriş yapmamış ziyaretçi için Redis'e kayıt açma, çerez gönderme.
  saveUninitialized: false,
  cookie: { ...cookieOptions, maxAge: SESSION_MAX_AGE_MS },
});

// Giriş: eski oturum kimliğini atıp yenisini üretir, sonra kullanıcıyı yazar.
// Saldırgan kurbanın tarayıcısına kendi bildiği bir oturum kimliğini yerleştirmiş
// olsa bile (session fixation), giriş sonrası o kimlik geçersiz olur.
export async function logIn(req: Request, userId: string): Promise<void> {
  await promisify(req.session.regenerate.bind(req.session))();
  req.session.userId = userId;
}

// Çıkış: oturumu Redis'ten siler (eski çerez artık hiçbir şey açmaz) ve çerezi
// tarayıcıdan da temizler. clearCookie, çerezi yazarken kullanılan domain/path ile
// çağrılmalı; yoksa tarayıcı onu farklı bir çerez sayar ve silmez.
export async function logOut(req: Request, res: Response): Promise<void> {
  await promisify(req.session.destroy.bind(req.session))();
  res.clearCookie(SESSION_COOKIE, cookieOptions);
}

// Oturum gerektiren route'ların önüne konur; oturum yoksa 401.
export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.session.userId) {
    throw new HttpError(401, "UNAUTHORIZED", "Oturum açmanız gerekiyor");
  }
  next();
};
