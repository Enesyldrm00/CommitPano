import { z } from "zod";

// Ortam değişkenlerinin şeması. Uygulama açılırken bir kez doğrulanır;
// eksik ya da hatalı değer varsa süreç hiç başlamaz (yarım ayarla çalışmaktansa).
// Sadece şu an kullanılan değişkenler burada; sonraki fazlar kendi değişkenlerini ekler.
// Testler şemayı process.exit tetiklemeden sınayabilsin diye export.
export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]),
  PORT: z.coerce.number().int().min(1).max(65535),
  // z.httpUrl() "localhost"u reddediyor (alan adı ister); sadece protokolü kısıtla.
  API_URL: z.url({ protocol: /^https?$/ }),
  // Tam olarak bir origin olmalı (sonda "/" ya da path yok): cors bu değeri
  // Access-Control-Allow-Origin'e aynen yazar, tarayıcı eşleştiremezse CORS sessizce bozulur.
  WEB_ORIGIN: z
    .url({ protocol: /^https?$/ })
    // Zod 4'te refine, z.url() başarısız olsa da çalışır; canParse olmadan
    // new URL() fırlatır ve safeParse hata dönmek yerine exception atar.
    .refine((value) => URL.canParse(value) && new URL(value).origin === value, {
      error: "Sadece origin olmalı (ör. http://localhost:3000, sonda / yok)",
    }),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  // Oturum çerezini imzalar; kısa/tahmin edilebilir bir sırla çerez sahtelenebilir.
  SESSION_SECRET: z.string().min(32),
  // GitHub ile giriş (OAuth App). Secret token almak için kullanılır, loglanmaz.
  GITHUB_OAUTH_CLIENT_ID: z.string().min(1),
  GITHUB_OAUTH_CLIENT_SECRET: z.string().min(1),
  // Üretimde ".<alanadi>" (app. ve api. alt alan adları çerezi paylaşsın).
  // Yerelde .env'de boş bırakılır ("COOKIE_DOMAIN="); boş string → tanımsız.
  COOKIE_DOMAIN: z
    .string()
    .optional()
    .transform((value) => value || undefined),
});

export type Config = z.infer<typeof envSchema>;

const result = envSchema.safeParse(process.env);

if (!result.success) {
  // Değerleri değil, sadece hangi değişkenin neden geçersiz olduğunu yaz (sır sızmasın).
  console.error(
    "Geçersiz ortam değişkenleri:\n" + z.prettifyError(result.error),
  );
  process.exit(1);
}

export const config: Config = result.data;
