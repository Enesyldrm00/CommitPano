import { hash, verify } from "@node-rs/argon2";
import { Router } from "express";
import { z } from "zod";
import { isUniqueViolation, prisma } from "./db.js";
import { HttpError } from "./errors.js";
import { Prisma } from "./generated/prisma/client.js";
import { loginRateLimit, registerRateLimit } from "./rate-limit.js";
import { logIn, logOut } from "./session.js";
import { parse } from "./validate.js";

export const authRouter = Router();

// Yanıtlarda dönen kullanıcı alanları. password_hash burada olmadığı için
// hiçbir yanıta karışamaz (select'te olmayan alan veritabanından hiç okunmaz).
export const publicUserSelect = {
  id: true,
  email: true,
  name: true,
  username: true,
  avatarUrl: true,
  createdAt: true,
  githubId: true,
} satisfies Prisma.UserSelect;

// Yanıta giden kullanıcı: GitHub ID'si yerine sadece "bağlı mı". (ID'yi istemcinin
// bilmesine gerek yok; ayrıca BigInt JSON.stringify'da hata verir.)
export function toPublicUser({
  githubId,
  ...user
}: Prisma.UserGetPayload<{ select: typeof publicUserSelect }>) {
  return { ...user, githubLinked: githubId !== null };
}

// Aynı adres farklı yazımla iki hesap açamasın: boşluk atılır, küçük harfe çevrilir.
const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

const registerSchema = z.object({
  email: emailSchema,
  // Üst sınır: argon2 çok uzun girdiyi de hash'ler; 1 MB'lık "şifre" CPU harcatmasın.
  password: z.string().min(8).max(256),
  name: z.string().trim().min(1).max(100),
});

// Girişte şifre kuralı (min 8) uygulanmaz: kural ileride değişirse eski şifreler
// "geçersiz istek" değil "yanlış şifre" almalı.
const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(256),
});

// Kullanıcı adı adayı: verilen metin (e-postanın @ öncesi ya da GitHub login'i),
// küçük harf, sadece [a-z0-9_-], en fazla 30. 3 karakterden kısa kalırsa "user".
// PATCH /me'deki kuralla (^[a-z0-9_-]{3,30}$) aynı biçim.
export function usernameBase(source: string): string {
  const cleaned = source
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 30);
  return cleaned.length >= 3 ? cleaned : "user";
}

// Boşta olan ilk ad: base, base2, base3... (30 karakteri aşmasın diye base kırpılır).
export async function availableUsername(base: string): Promise<string> {
  // Ek gelince base kırpılabiliyor (30 sınırı): "xxx…x2" tam base ile başlamaz.
  // Ek en fazla 5 hane olacağından ilk 25 karakterle aramak tüm adayları kapsar.
  const taken = await prisma.user.findMany({
    where: { username: { startsWith: base.slice(0, 25) } },
    select: { username: true },
  });
  const names = new Set(taken.map((u) => u.username));
  if (!names.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = String(n);
    const candidate = base.slice(0, 30 - suffix.length) + suffix;
    if (!names.has(candidate)) return candidate;
  }
}

const emailTaken = () =>
  new HttpError(409, "CONFLICT", "Bu e-posta adresi zaten kayıtlı");

authRouter.post("/auth/register", registerRateLimit, async (req, res) => {
  const { email, password, name } = parse(registerSchema, req.body);

  if (await prisma.user.findUnique({ where: { email } })) throw emailTaken();

  const passwordHash = await hash(password); // varsayılan algoritma argon2id

  // Kontrol ile kayıt arasında aynı e-posta ya da aynı kullanıcı adı başka bir
  // istekle alınabilir; unique kısıtı bunu yakalar (P2002). E-posta alındıysa 409,
  // sadece kullanıcı adı çakıştıysa yeni bir adla tekrar dene.
  for (let attempt = 1; ; attempt++) {
    try {
      const user = await prisma.user.create({
        data: {
          email,
          passwordHash,
          name,
          username: await availableUsername(
            usernameBase(email.slice(0, email.lastIndexOf("@"))),
          ),
        },
        select: publicUserSelect,
      });
      await logIn(req, user.id);
      res.status(201).json({ user: toPublicUser(user) });
      return;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      if (await prisma.user.findUnique({ where: { email } })) {
        throw emailTaken();
      }
      if (attempt === 3) throw err;
    }
  }
});

// Kullanıcı yokken de bir hash doğrulanır: yanıt süresi "böyle bir e-posta yok"
// durumunda belirgin şekilde kısa olsaydı, kayıtlı e-postalar süreye bakarak bulunabilirdi.
const dummyHash = hash("commitpano-dummy-password");

const invalidCredentials = () =>
  new HttpError(401, "UNAUTHORIZED", "E-posta veya şifre hatalı");

authRouter.post("/auth/login", loginRateLimit, async (req, res) => {
  const { email, password } = parse(loginSchema, req.body);

  const user = await prisma.user.findUnique({
    where: { email },
    select: { ...publicUserSelect, passwordHash: true },
  });
  // Sadece GitHub ile kayıt olanın şifresi yok; ona da aynı hata (hangi yolla
  // kayıt olduğu sızmasın).
  const valid = await verify(user?.passwordHash ?? (await dummyHash), password);
  if (!user?.passwordHash || !valid) throw invalidCredentials();

  await logIn(req, user.id);
  // Hash yanıta girmesin: nesneden ayırıp geri kalanını dön.
  const { passwordHash: _hash, ...rest } = user;
  res.json({ user: toPublicUser(rest) });
});

// Oturum yoksa da 204: çıkış zaten istenen sonuç.
authRouter.post("/auth/logout", async (req, res) => {
  await logOut(req, res);
  res.status(204).end();
});
