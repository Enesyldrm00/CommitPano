// @ts-check
// Tüm monorepo için tek ESLint yapılandırması; kökte `pnpm lint` ile çalışır.
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import tseslint from "typescript-eslint";

export default defineConfig(
  // node_modules zaten varsayılan olarak yok sayılır.
  globalIgnores([
    "**/dist/",
    "**/.next/",
    "**/coverage/",
    "**/playwright-report/",
    "**/test-results/",
    // Prisma'nın ürettiği istemci (apps/api/src/generated)
    "**/src/generated/",
  ]),
  {
    files: ["**/*.{js,mjs,cjs,ts,mts,cts,tsx}"],
    // recommendedTypeChecked: tip bilgisi kullanan kurallar da açık
    // (ör. await edilmemiş Promise'i yakalayan no-floating-promises).
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        // Her dosya için en yakın tsconfig.json'ı TypeScript kendisi bulur.
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // "_" ile başlayan argümanlar bilerek kullanılmıyor (ör. Express hata
      // işleyicisi 4 parametresinden tanınır, _next kullanılmasa da yazılmalı).
      "@typescript-eslint/no-unused-vars": [
        "error",
        // ignoreRestSiblings: const { a, ...rest } = obj ile bir alanı çıkarmak serbest.
        { argsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
    },
  },
  {
    // Testlerde Supertest'in res.body'si ve expect.any() tipsiz (any) döner;
    // her satırda tip dönüşümü yazmak testi okunmaz yapar.
    files: ["**/*.test.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
    },
  },
  {
    // Next.js kuralları (React, hooks, erişilebilirlik, Core Web Vitals) sadece web'de.
    files: ["apps/web/**/*.{js,mjs,cjs,ts,mts,cts,tsx}"],
    extends: [nextVitals],
    settings: { next: { rootDir: "apps/web/" } },
  },
  {
    // Düz JS dosyaları (ör. bu yapılandırma) hiçbir tsconfig'e dahil değil;
    // onlarda tip bilgisi isteyen kuralları kapat.
    files: ["**/*.{js,mjs,cjs}"],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
