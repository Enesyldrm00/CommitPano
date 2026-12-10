import { afterAll, beforeAll, beforeEach } from "vitest";
import { prisma } from "../src/db.js";
import { redis } from "../src/redis.js";

// Her test dosyasından önce çalışır (setupFiles).

beforeAll(async () => {
  await redis.connect();
});

// Her test temiz bir veritabanıyla başlar; testler birbirinin verisine bağımlı olmaz.
beforeEach(async () => {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  // Tablo adları kullanıcı girdisi değil, Postgres'in kendi kataloğundan geliyor.
  const list = tables.map((t) => `"${t.tablename}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} CASCADE`);
  await redis.flushDb();
});

afterAll(async () => {
  redis.destroy();
  await prisma.$disconnect();
});
