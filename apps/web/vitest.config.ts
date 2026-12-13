import { defineConfig } from "vitest/config";

// Saf TypeScript testleri ve bileşen testleri. Bileşenler react-dom/server ile
// HTML'e render edilip kontrol ediliyor; bu yüzden jsdom gerekmiyor.
export default defineConfig({
  // "@/lib/..." takma adları tsconfig.json'daki paths'ten çözülsün (Next ile aynı).
  resolve: { tsconfigPaths: true },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    env: { NEXT_PUBLIC_API_URL: "http://api.test" },
  },
});
