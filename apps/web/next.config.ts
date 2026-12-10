import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

// Next .env'i sadece apps/web'den okur; bizim tek .env'imiz kökte. Geliştirmede onu
// Node'un yerleşik loadEnvFile'ıyla yükle. Vercel'de değişkenler zaten ortamda, dosya yok.
// NEXT_PUBLIC_ değişkenleri derleme anında koda gömülür.
const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

// create-next-app'in varsayılanları + AGENTS.md üretiminin kapatılması.
const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // `next dev` her açılışta AGENTS.md yazmasın (repoda istemiyoruz).
  agentRules: false,
  experimental: {
    // Yükseltme hatırlatmaları da AGENTS.md'ye blok yazıyor; kapalı.
    // Güvenlik açıkları `pnpm audit` ile takip ediliyor.
    agentUpgrade: false,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
