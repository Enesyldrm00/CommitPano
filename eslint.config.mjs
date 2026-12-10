// @ts-check
// Tüm monorepo için tek ESLint yapılandırması; kökte `pnpm lint` ile çalışır.
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  // node_modules zaten varsayılan olarak yok sayılır.
  globalIgnores([
    "**/dist/",
    "**/.next/",
    "**/coverage/",
    "**/playwright-report/",
    "**/test-results/",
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
  },
  {
    // Düz JS dosyaları (ör. bu yapılandırma) hiçbir tsconfig'e dahil değil;
    // onlarda tip bilgisi isteyen kuralları kapat.
    files: ["**/*.{js,mjs,cjs}"],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
