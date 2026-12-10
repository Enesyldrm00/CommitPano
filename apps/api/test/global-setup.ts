import { execSync } from "node:child_process";

// Tüm testlerden önce bir kez: test veritabanını en son migration'a getir.
// (DATABASE_URL'i vitest.config.ts test veritabanına çevirdi.)
export function setup() {
  execSync("pnpm exec prisma migrate deploy", { stdio: "inherit" });
}
