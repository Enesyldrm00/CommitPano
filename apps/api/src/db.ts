import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "./config.js";
import { PrismaClient } from "./generated/prisma/client.js";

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
