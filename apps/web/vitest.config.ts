import { defineConfig } from "vitest/config";

// Şimdilik sadece saf TypeScript (API istemcisi) test ediliyor; bileşen testleri
// (jsdom) Faz 2'de Markdown güvenliğiyle gelecek.
export default defineConfig({
  // "@/lib/..." takma adları tsconfig.json'daki paths'ten çözülsün (Next ile aynı).
  resolve: { tsconfigPaths: true },
  test: {
    include: ["src/**/*.test.ts"],
    env: { NEXT_PUBLIC_API_URL: "http://api.test" },
  },
});
