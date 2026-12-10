# CommitPano — Teknik notlar

## Kararlar

Mülakatta "neden böyle?" diye sorulabilecek teknik kararlar ve gerekçeleri.

- **TypeScript `~6.0.3` (7 değil):** typescript-eslint'in peer bağımlılığı `<6.1.0`. typescript-eslint TS 7'yi desteklediğinde yükseltilecek.
- **`@commitpano/shared` derlenmiyor:** `exports` doğrudan `src/index.ts`'i gösteriyor; tsx, Vitest ve Next.js (`transpilePackages`) kaynağı kendileri derliyor. Build adımı ve watch süreci yok, değişiklik anında yansıyor. Bedeli: Faz 3'te API'nin üretim imajı shared'ı da derlemeli.
- **Sabitler `as const` dizisi, tipler diziden türetiliyor:** Tek kaynak. Zod (`z.enum(ISSUE_STATUSES)`) ve arayüz çalışma anında diziye ihtiyaç duyuyor; ayrı yazılmış bir union tipi zamanla diziden kopardı.
- **`app.ts` / `server.ts` ayrımı:** Supertest port açmadan `createApp()`'e istek atar; paralel testlerde port çakışması olmaz.
- **Ortam değişkenleri açılışta Zod ile doğrulanıyor:** Eksik/hatalı ayarla yarım çalışmak yerine süreç hiç başlamıyor. Hata mesajında değer değil, sadece değişken adı ve sebep yazılıyor (sır sızmasın). `.env` geliştirmede Node'un `--env-file-if-exists` bayrağıyla yükleniyor (dotenv bağımlılığı yok); üretimde değişkenleri Docker Compose veriyor.
- **URL'ler için `z.url({ protocol })`, `z.httpUrl()` değil:** `z.httpUrl()` alan adı kuralı uyguluyor ve `localhost`'u reddediyor.
- **Doğrulama middleware değil fonksiyon (`parse(schema, data)`):** Express 5'te `req.query` salt okunur (getter), üzerine doğrulanmış değer yazılamaz; ayrıca fonksiyonun dönüş değeri tipli.
- **Hatalar `HttpError` fırlatılarak bildiriliyor:** Express 5 async handler'dan fırlayan hatayı kendisi hata işleyiciye iletiyor; tek bir merkezi işleyici yanıtı Bölüm 5'teki formata çeviriyor. Beklenmeyen hatada istemciye yığın izi değil genel mesaj dönüyor.
- **pino-http:** pino'nun resmi Express ara katmanı; istek loglarını tutuyor ve `cookie`, `authorization`, `set-cookie` başlıklarını redact ediyor. İstek gövdesi varsayılan olarak loglanmıyor.
- **Prisma 7.10.1 (8 değil):** npm'de `latest` etiketi 8.0.0 RC; kural güncel _kararlı_ sürüm. Prisma 7 PostgreSQL 19 ile sorunsuz çalıştı (migrate, sorgu).
- **Prisma 7 yapısı:** Bağlantı adresi şemada değil `prisma.config.ts`'de; istemci `src/generated/prisma`'ya üretiliyor (commitlenmiyor, `postinstall`'da `prisma generate`); veritabanına `@prisma/adapter-pg` (pg sürücüsü) ile bağlanıyor. `migrate dev` artık `generate`'i kendisi çalıştırmıyor.
- **`prisma.config.ts`'de `env()` değil `process.env`:** `env()` değişken yoksa hata atıyor; `prisma generate` adres istemediği hâlde `.env`'siz `pnpm install` kırılırdı. `.env` dotenv yerine Node'un `process.loadEnvFile`'ıyla okunuyor.
- **`rank` kolonu `COLLATE "C"`:** Migration `--create-only` ile üretilip SQL elle düzenlendi. Sonraki `migrate dev` boş migration üretti, yani Prisma collation'ı geri almaya çalışmıyor (drift yok). Yerel imajın varsayılan collation'ı zaten C gibi davranıyor; açıkça yazmak üretimde farklı ayarlı bir veritabanına karşı güvence.
- **Durum, öncelik, rol, aktivite ve bildirim türleri Postgres enum'u:** Geçersiz değeri veritabanı da reddediyor. Bedeli: değer eklemek migration ister; `packages/shared`'daki sabitlerle aynı kalmaları testle doğrulanacak.
- **GitHub ID'leri `BigInt`:** Repo ID'leri 2³¹'e (Postgres `integer` sınırı) yaklaştı. JSON'a yazarken string'e çevrilmeli (`BigInt` JSON.stringify'da hata verir).
- **`project_repos.installation_id` → `github_installations.id` (FK):** Kurulum kaldırılınca bağlı repolar cascade siliniyor.
- **pnpm `allowBuilds`:** pnpm 12 izinsiz paketlerin kurulum betiklerini engelliyor; sadece `prisma`, `@prisma/engines` ve `esbuild` (tsx) izinli (`pnpm-workspace.yaml`).
- **Redis istemcisi `redis` (node-redis), ioredis değil:** connect-redis 11 sadece node-redis'i destekliyor; BullMQ 6 ve rate-limit-redis ikisini de destekliyor. Tek istemci.
- **Hiçbir şey asılı kalmasın:** pg havuzunda `connectionTimeoutMillis: 5000` (Prisma 7'de varsayılan 0 = sonsuz), Redis'te `disableOfflineQueue` (bağlantı yokken komut kuyrukta beklemez, hemen hata verir). `/healthz` ikisini `Promise.allSettled` ile paralel yokluyor; hangisinin kapalı olduğunu söylüyor, hata ayrıntısı sadece logda.
- **`/healthz`, Prisma'dan sonra yapıldı:** ROADMAP sırası tersti ama veritabanı ping'i Prisma istemcisini gerektiriyor.
- **Body-parser istemci hataları (bozuk JSON, 413, 415) hep 400 `VALIDATION_ERROR`:** Bölüm 5'teki kod listesinde 413/415 yok; istemci için ayrım gereksiz.
