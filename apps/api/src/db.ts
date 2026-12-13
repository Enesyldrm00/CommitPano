import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "./config.js";
import { Prisma, PrismaClient } from "./generated/prisma/client.js";

// Uygulamanın tek Prisma istemcisi. Her import aynı örneği alır; ayrı örnekler
// ayrı bağlantı havuzları açıp veritabanının bağlantı sınırını doldururdu.
// Prisma 7 veritabanına sürücü adaptörüyle (pg) bağlanır.
export const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: config.DATABASE_URL,
    // pg'nin varsayılanı 0 = sonsuz bekleme. Veritabanına ulaşılamazsa istek
    // (ör. /healthz) asılı kalmasın, 5 saniyede hata versin.
    connectionTimeoutMillis: 5_000,
  }),
});

// Unique kısıtı ihlali (aynı e-posta, aynı kullanıcı adı...). Prisma bunu P2002 koduyla bildirir.
export function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

// update/delete edilecek satır yok (ör. arada başka bir istek silmiş). Prisma kodu P2025.
export function isRecordNotFound(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025"
  );
}

// Yabancı anahtar ihlali: bağlanılan satır yok (ör. arada silinmiş). Prisma kodu P2003.
export function isForeignKeyViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2003"
  );
}
