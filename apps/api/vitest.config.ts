import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Geliştirmede değişkenler kökteki .env'den; CI'da zaten ortamda.
const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error("TEST_DATABASE_URL tanımlı değil (.env.example'a bak)");
}
// Testler her seferinde tüm tabloları siliyor: yanlışlıkla geliştirme veritabanını
// gösteren bir adres veriyi sessizce yok etmesin.
if (!new URL(testDatabaseUrl).pathname.endsWith("_test")) {
  throw new Error("TEST_DATABASE_URL'deki veritabanı adı _test ile bitmeli");
}

// Testler geliştirme verisine dokunmasın: ayrı veritabanı (commitpano_test) ve
// Redis'in 1 numaralı veritabanı (geliştirme 0'ı kullanır). Testler ikisini de temizler.
const redisUrl = new URL(process.env.REDIS_URL ?? "redis://localhost:6379");
redisUrl.pathname = "/1";

const testEnv = {
  NODE_ENV: "test",
  DATABASE_URL: testDatabaseUrl,
  REDIS_URL: redisUrl.toString(),
  // Testler .env'deki gerçek sırrı kullanmasın; CI'da da .env yok.
  SESSION_SECRET: "test-only-session-secret-not-used-anywhere-else",
  COOKIE_DOMAIN: "",
  // GitHub API'si testlerde msw ile taklit ediliyor; gerçek uygulama bilgisi gerekmez.
  GITHUB_OAUTH_CLIENT_ID: "test-client-id",
  GITHUB_OAUTH_CLIENT_SECRET: "test-client-secret",
};

// globalSetup ana süreçte çalışır ve test.env'i görmez; ona da aynı değerleri ver.
Object.assign(process.env, testEnv);

export default defineConfig({
  test: {
    env: testEnv,
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/setup.ts"],
    // Tüm dosyalar aynı test veritabanını paylaşıyor ve her testten önce temizliyor;
    // paralel çalışsalar birbirinin verisini silerlerdi.
    fileParallelism: false,
    // vi.spyOn ile kurulan sahte davranışlar her testten sonra geri alınsın.
    restoreMocks: true,
  },
});
