import { createHash, randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { Router } from "express";
import { z } from "zod";
import { availableUsername, usernameBase } from "./auth.js";
import { config } from "./config.js";
import { isUniqueViolation, prisma } from "./db.js";
import { HttpError } from "./errors.js";
import { githubRateLimit } from "./rate-limit.js";
import { logIn, requireAuth } from "./session.js";
import { parse } from "./validate.js";

// GitHub ile giriş (OAuth "web application flow"):
// 1. GET /auth/github → rastgele state + PKCE üret, oturuma yaz, GitHub'a yönlendir.
// 2. Kullanıcı GitHub'da izin verir; GitHub tarayıcıyı ?code=...&state=... ile callback'e yollar.
// 3. Callback state'i karşılaştırır, code'u token'a çevirir, kullanıcıyı ve e-postalarını çeker.
// Token sadece bu istekte kullanılır; hiçbir yere kaydedilmez.

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const API_URL = "https://api.github.com";
// GitHub'daki OAuth App ayarındaki callback ile birebir aynı olmalı.
const CALLBACK_URL = `${config.API_URL}/auth/github/callback`;
// GitHub yanıt vermezse istek sonsuza kadar asılı kalmasın.
const TIMEOUT_MS = 10_000;

export const githubAuthRouter = Router();

type GithubProfile = {
  githubId: bigint;
  login: string;
  name: string;
  avatarUrl: string | null;
  // Doğrulanmış birincil e-posta; yoksa null.
  email: string | null;
};

const tokenSchema = z.object({ access_token: z.string().min(1) });
const userSchema = z.object({
  id: z.number().int(),
  login: z.string(),
  name: z.string().nullable(),
  // Web'de <img src> olarak basılıyor: sadece https adresi. Garip bir değer gelirse
  // girişi bozmak yerine avatarsız devam edilir.
  avatar_url: z
    .url({ protocol: /^https$/ })
    .nullable()
    .catch(null),
});
const emailsSchema = z.array(
  z.object({ email: z.string(), primary: z.boolean(), verified: z.boolean() }),
);

const callbackQuerySchema = z.object({
  state: z.string().min(1),
  code: z.string().min(1).optional(),
  // Kullanıcı izni reddederse GitHub code yerine error gönderir (access_denied).
  error: z.string().optional(),
});

type Mode = "login" | "link";

// Hata durumunda kullanıcıyı web'e, sebebini söyleyen bir kodla gönder: giriş akışı
// giriş sayfasına, bağlama akışı ayarlar sayfasına döner. Kod sabit bir listeden;
// web bunu kendi mesajına çevirir (URL'de serbest metin yok).
type GithubError =
  | "github_denied"
  | "github_failed"
  | "github_no_email"
  | "github_email_exists"
  | "github_already_linked";

function redirectWithError(res: Response, mode: Mode, error: GithubError) {
  const url = new URL(
    mode === "link" ? "/settings" : "/login",
    config.WEB_ORIGIN,
  );
  url.searchParams.set("error", error);
  res.redirect(url.toString());
}

function startGithubAuth(req: Request, res: Response, mode: Mode) {
  // state: callback'in gerçekten bizim başlattığımız akıştan geldiğini kanıtlar (CSRF).
  // Saldırgan kendi code'unu kurbanın tarayıcısına callback üzerinden sokamaz.
  const state = randomBytes(32).toString("base64url");
  // PKCE: code bir şekilde sızsa bile verifier olmadan token'a çevrilemez.
  const verifier = randomBytes(32).toString("base64url");
  req.session.githubOAuth = { state, verifier, mode };
  // Oturumsuz ziyaretçi için bu oturum sadece state'i taşıyor (GitHub'ın code'u da
  // 10 dakikada geçersiz): 7 gün yaşayıp Redis'te birikmesin.
  if (!req.session.userId) req.session.cookie.maxAge = 10 * 60 * 1000;

  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: config.GITHUB_OAUTH_CLIENT_ID,
    redirect_uri: CALLBACK_URL,
    // Sadece e-posta listesini okuma izni; /user'ın herkese açık bilgisi izinsiz gelir.
    scope: "user:email",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  // express-session, yanıt bitmeden oturumu Redis'e yazar; callback state'i bulur.
  res.redirect(url.toString());
}

async function githubApi(path: string, token: string): Promise<unknown> {
  const response = await fetch(`${API_URL}${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2026-03-10",
      "User-Agent": "CommitPano",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`GitHub ${path} → ${response.status}`);
  return response.json();
}

// code → token → kullanıcı + e-postalar. Herhangi bir adım başarısızsa fırlatır.
async function fetchGithubProfile(
  code: string,
  verifier: string,
): Promise<GithubProfile> {
  const tokenResponse = await fetch(TOKEN_URL, {
    method: "POST",
    // Varsayılan yanıt form biçiminde; JSON iste.
    headers: { Accept: "application/json" },
    body: new URLSearchParams({
      client_id: config.GITHUB_OAUTH_CLIENT_ID,
      client_secret: config.GITHUB_OAUTH_CLIENT_SECRET,
      code,
      redirect_uri: CALLBACK_URL,
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  // GitHub geçersiz/süresi geçmiş code için de 200 dönüp gövdede { error } yollayabiliyor;
  // bu yüzden durum koduna değil access_token'ın varlığına bakıyoruz.
  const token = tokenSchema.safeParse(
    await tokenResponse.json().catch(() => null),
  );
  if (!tokenResponse.ok || !token.success) {
    throw new Error(`GitHub token alınamadı (HTTP ${tokenResponse.status})`);
  }
  const accessToken = token.data.access_token;

  const [user, emails] = await Promise.all([
    githubApi("/user", accessToken).then((body) => userSchema.parse(body)),
    githubApi("/user/emails", accessToken).then((body) =>
      emailsSchema.parse(body),
    ),
  ]);

  const primary = emails.find((e) => e.primary && e.verified);
  return {
    githubId: BigInt(user.id),
    login: user.login,
    name: (user.name?.trim() || user.login).slice(0, 100),
    avatarUrl: user.avatar_url,
    email: primary ? primary.email.toLowerCase() : null,
  };
}

async function loginWithGithub(
  req: Request,
  res: Response,
  profile: GithubProfile,
) {
  const finish = async (userId: string) => {
    await logIn(req, userId);
    res.redirect(new URL("/", config.WEB_ORIGIN).toString());
  };

  // 1. Bu GitHub hesabı zaten bir kullanıcıya bağlı → giriş.
  const linked = await prisma.user.findUnique({
    where: { githubId: profile.githubId },
    select: { id: true },
  });
  if (linked) return finish(linked.id);

  if (!profile.email) return redirectWithError(res, "login", "github_no_email");

  // 2. Aynı e-postayla şifreli bir hesap var → otomatik birleştirme YOK.
  // E-posta doğrulaması yapmadığımız için o hesabı belki saldırgan, kurbanın
  // adresiyle açtı (ya da tersi); birleştirmek hesabı ele geçirmeye kapı açar.
  // Kullanıcı şifresiyle girip ayarlardan GitHub'ı kendisi bağlar.
  if (await prisma.user.findUnique({ where: { email: profile.email } })) {
    return redirectWithError(res, "login", "github_email_exists");
  }

  // 3. Yeni kullanıcı (şifresiz). Paralel istek aynı e-postayı/GitHub hesabını ya da
  // kullanıcı adını kapabilir: unique kısıtı yakalar, duruma göre karar verilir.
  for (let attempt = 1; ; attempt++) {
    try {
      const user = await prisma.user.create({
        data: {
          email: profile.email,
          name: profile.name,
          username: await availableUsername(usernameBase(profile.login)),
          githubId: profile.githubId,
          avatarUrl: profile.avatarUrl,
        },
        select: { id: true },
      });
      return await finish(user.id);
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const created = await prisma.user.findUnique({
        where: { githubId: profile.githubId },
        select: { id: true },
      });
      if (created) return finish(created.id);
      if (await prisma.user.findUnique({ where: { email: profile.email } })) {
        return redirectWithError(res, "login", "github_email_exists");
      }
      if (attempt === 3) throw err;
    }
  }
}

// Oturum açık kullanıcının hesabına GitHub'ı bağlar. E-posta burada önemsiz:
// kullanıcı hem kendi hesabında oturum açık hem de GitHub'da izin verdi, yani
// iki hesabın da sahibi olduğunu kanıtladı.
async function linkGithub(req: Request, res: Response, profile: GithubProfile) {
  const userId = req.session.userId;
  // Savunma amaçlı: /link requireAuth ile korunuyor; arada çıkış yapılırsa oturum
  // (ve state) silindiği için callback zaten 400 döner. Normal akışta buraya gelinmez.
  if (!userId) return redirectWithError(res, "link", "github_failed");

  const owner = await prisma.user.findUnique({
    where: { githubId: profile.githubId },
    select: { id: true },
  });
  if (owner && owner.id !== userId) {
    return redirectWithError(res, "link", "github_already_linked");
  }

  try {
    await prisma.user.update({
      where: { id: userId },
      data: { githubId: profile.githubId },
    });
  } catch (err) {
    // Kontrolden sonra paralel bir istek aynı GitHub hesabını başka kullanıcıya bağladı.
    if (isUniqueViolation(err)) {
      return redirectWithError(res, "link", "github_already_linked");
    }
    throw err;
  }
  const url = new URL("/settings", config.WEB_ORIGIN);
  url.searchParams.set("github", "linked");
  res.redirect(url.toString());
}

// Akışı başlatmak oturum açtığı için (Redis'te kayıt) hız sınırlı.
githubAuthRouter.get("/auth/github", githubRateLimit, (req, res) => {
  startGithubAuth(req, res, "login");
});

// Ayarlardaki "GitHub hesabını bağla": aynı akış, callback'te giriş yerine bağlama.
githubAuthRouter.get(
  "/auth/github/link",
  requireAuth,
  githubRateLimit,
  (req, res) => {
    startGithubAuth(req, res, "link");
  },
);

githubAuthRouter.get("/auth/github/callback", async (req, res) => {
  const query = parse(callbackQuerySchema, req.query);

  // Oturumdaki state tek kullanımlık: sonuç ne olursa olsun silinir.
  const saved = req.session.githubOAuth;
  delete req.session.githubOAuth;
  if (!saved || saved.state !== query.state) {
    throw new HttpError(
      400,
      "VALIDATION_ERROR",
      "Geçersiz ya da süresi geçmiş GitHub isteği",
    );
  }

  if (query.error || !query.code) {
    return redirectWithError(res, saved.mode, "github_denied");
  }

  let profile: GithubProfile;
  try {
    profile = await fetchGithubProfile(query.code, saved.verifier);
  } catch (err) {
    // Ayrıntı (status vb.) sadece logda; token ve secret hata mesajlarında yok.
    req.log.warn({ err }, "GitHub OAuth başarısız");
    return redirectWithError(res, saved.mode, "github_failed");
  }

  try {
    if (saved.mode === "link") await linkGithub(req, res, profile);
    else await loginWithGithub(req, res, profile);
  } catch (err) {
    // Veritabanı/Redis hatası: tarayıcı JSON 500 sayfası görmesin, web'e dönsün.
    req.log.error({ err }, "GitHub ile giriş/bağlama sırasında hata");
    if (!res.headersSent) redirectWithError(res, saved.mode, "github_failed");
  }
});
