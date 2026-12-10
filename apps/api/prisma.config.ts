import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "prisma/config";

// Prisma 7 CLI ortam değişkenlerini kendisi yüklemiyor. Geliştirmede kökteki .env'i
// Node'un yerleşik loadEnvFile'ı ile oku (dotenv gerekmez); CI ve üretimde değişkenler
// zaten ortamda olduğu için dosya yoksa atla.
const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // env() yerine process.env: env() değişken yoksa hata atar, oysa `prisma generate`
    // (postinstall) adres istemez; .env olmadan da kurulum çalışsın. migrate komutları
    // adres yoksa kendileri hata verir.
    url: process.env.DATABASE_URL,
  },
});
