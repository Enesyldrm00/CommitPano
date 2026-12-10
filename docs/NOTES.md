# CommitPano — Teknik notlar

## Faz 0 — İskelet

**Ne yapıldı**

- pnpm workspaces monorepo: `apps/api`, `apps/web`, `packages/shared`. Kökte tek ESLint (flat config, tip bilgili kurallar) ve Prettier; `lint`, `typecheck`, `test`, `format` kökten çalışıyor.
- Yerel ortam Docker Compose'da: PostgreSQL 19, Redis 8.12, Mailpit; testler için ayrı `commitpano_test` veritabanı.
- **API:** Express 5. Ortam değişkenleri açılışta Zod ile doğrulanıyor. Tek tip hata formatı ve merkezi hata işleyici, pino logları (çerez, authorization ve şifre alanları gizli), helmet, sadece `WEB_ORIGIN`'e açık CORS. `/healthz` veritabanı ve Redis'i yokluyor.
- **Veritabanı:** Prisma 7 ile Bölüm 4'teki 14 tablo ve ilk migration (`rank` kolonu `COLLATE "C"`).
- **Web:** Next.js 16, Tailwind 4, shadcn/ui; üst bar, kenar çubuğu, açık/koyu tema, API istemcisi, TanStack Query.
- **Testler (Vitest):** shared 3, API 81, web 22 (faz sonu rutininde uç durumlar eklendi: config sınırları, body-parser hataları, CORS preflight, log redact, Redis gerçekten kapalıyken 503). Sağlık kontrolünün 503 yolları, hata formatı, CORS, ortam şeması, enum senkronu ve collation.
- **CI:** GitHub Actions'da install → lint → format → typecheck → migration → test.
- **ADR-0001:** teknoloji seçimi.

**Kırılgan noktalar**

- `COLLATE "C"` migration'a elle eklendi. Prisma şemada collation tanımlayamıyor; `rank` kolonuna dokunan yeni bir migration bunu düşürebilir. Testle korunuyor.
- Enum değerleri iki yerde (shared ve Prisma şeması). Testle senkron, ama değer eklemek iki dosya ve bir migration ister.
- Prisma istemcisi commitlenmiyor; `pnpm install` atlanırsa (ör. sadece `git pull`) typecheck kırılır → `pnpm --filter @commitpano/api db:generate`.
- Web kökteki `.env`'i `next.config.ts`'de kendisi okuyor (Next'in varsayılanı değil). Bu yüzden yerelde web sunucusu API'nin sırlarını da (`DATABASE_URL`, ileride `SESSION_SECRET`) `process.env`'de görüyor; tarayıcıya sadece `NEXT_PUBLIC_` gömülür ama bir server component bunları okursa yerelde çalışır, Vercel'de çalışmaz.
- Web'de `cacheComponents` ve `partialPrefetching` açık (create-next-app varsayılanı): sayfalar varsayılan olarak önceden render edilir, dinamik veri (çerez, istek başlıkları) okuyan kısımlar `<Suspense>` içinde olmalı. Faz 2'de veri çekerken bu kurala dikkat.
- pnpm 12 kurulum betiklerini engelliyor. Yeni bir paket betik isterse `pnpm-workspace.yaml` → `allowBuilds`'e eklenmeli, yoksa kurulum durur.
- `next dev` ayarlar kapatılmazsa `AGENTS.md` üretiyor (`agentRules`, `experimental.agentUpgrade`).
- `effect` paketi `pnpm-workspace.yaml` → `overrides` ile `^3.22.6`'ya zorlanıyor (GHSA-7589-6fvf-x4pw, Prisma CLI zinciri). Prisma düzeltilmiş sürüm çıkarınca override kaldırılmalı.
- `logger.test.ts` pino'nun iç akışına `pino.symbols.streamSym` ile erişiyor (dokümante ama iç detay); pino yükseltmesinde ilk kırılacak test bu.
- Log redact yolları tek seviye iç içeliği kapsıyor (`*.password`); `{ body: { user: { password } } }` gizlenmez. Faz 1'de auth gövdeleri ve token alanları için genişletilmeli.
- Sunucu kapanırken bağlantıları düzgün kapatma (graceful shutdown) yok; Faz 3'te Docker'a geçerken eklenecek.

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
- **Next.js iskeleti `create-next-app` ile, monorepoya uyarlanarak:** iskeletin kendi `pnpm-workspace.yaml`'ı, `.gitignore`'u, `packageManager`'ı ve TypeScript 5'i kaldırıldı; tek workspace, kökteki TS 6. `sharp` ve `unrs-resolver`'ın kurulum betikleri kapalı (iskeletin varsayılanı).
- **Web'de `transpilePackages` yok:** Next 16 dokümanına göre Turbopack workspace paketlerini kendisi derliyor; `@commitpano/shared` derlemesiz hâliyle çalışıyor.
- **ESLint tek config'te:** Next 16'da `next lint` kaldırıldı. `eslint-config-next/core-web-vitals` kökteki config'e sadece `apps/web/**` için eklendi; API'ye React kuralları uygulanmıyor, tip bilgili kurallar her iki tarafta da açık.
- **shadcn/ui varsayılan ayarla (`base-nova`, Base UI):** `cn()` yardımcısı shadcn'in kendi `cn` paketinden (clsx + tailwind-merge'ün yerine geçen). `next dev`'in her açılışta `AGENTS.md` üretmesi `agentRules: false` ve `experimental.agentUpgrade: false` ile kapatıldı (ikisi ayrı bloklar yazıyor).
- **Web typecheck `next typegen && tsc --noEmit`:** `LayoutProps`/`PageProps` gibi rota tipleri `.next/types`'a üretilmeden tsc bunları bulamaz.
- **Web kökteki `.env`'i `next.config.ts`'de `process.loadEnvFile` ile okuyor:** Next `.env`'i sadece `apps/web`'den okur; tek `.env` kökte. `NEXT_PUBLIC_API_URL` derleme anında koda gömülür.
- **API istemcisi (`src/lib/api.ts`) tek fonksiyon:** `credentials: "include"` (çerez başka alt alan adındaki API'ye gitsin), hata gövdesini `ApiError`'a çevirir. Gövde API formatında değilse (ör. proxy'nin HTML 502'si) `UNKNOWN_ERROR`, ağ hatasında `NETWORK_ERROR` (status 0).
- **Tema ikonu CSS ile seçiliyor (`dark:hidden`):** Sunucu kullanıcının temasını bilmiyor; ikonu JS'le seçmek hidrasyon uyuşmazlığı yaratırdı.
- **TanStack Query `staleTime: 30 sn`:** Sekmeye dönüşte gereksiz yeniden çekme olmasın; tazeliği Faz 3'te Socket.IO olayları sağlayacak. `QueryClient` `useState` içinde, her render'da yeniden oluşmasın.
- **Test izolasyonu:** API testleri `commitpano_test` veritabanında ve Redis'in 1 numaralı veritabanında çalışıyor (geliştirme 0'ı kullanır). `globalSetup` testlerden önce `prisma migrate deploy` çalıştırıyor; her testten önce tüm tablolar `TRUNCATE ... CASCADE` ve Redis `FLUSHDB`. Dosyalar aynı veritabanını paylaştığı için sırayla çalışıyor (`fileParallelism: false`).
- **Test ortamı `vitest.config.ts`'te hazırlanıyor ve `process.env`'e de yazılıyor:** Vitest'in `test.env`'i `globalSetup`'ta (ana süreç) görünmüyor; migration doğru veritabanına gitsin diye.
- **Hata işleyici küçük bir test uygulamasıyla sınanıyor:** Henüz gerçek route yok; `parse` + `errorHandler` ile kurulan mini Express uygulaması 400/409/500 şeklini ve 500'de iç mesajın sızmadığını doğruluyor.
- **Prisma enum'ları ve shared sabitleri testle senkron:** Biri değişip diğeri unutulursa test kırılıyor. `rank` kolonunun `COLLATE "C"` olduğu da testle doğrulanıyor (migration elle düzenlendiği için).
- **CORS sabit origin:** `cors` başlığı her istekte `WEB_ORIGIN` olarak yazar, gelen origin'i yansıtmaz; tarayıcı eşleşmeyen origin'e yanıtı vermez. Test bunu (yansıtmadığını) doğruluyor.
- **Testlerde iki `no-unsafe-*` kuralı kapalı:** Supertest'in `res.body`'si ve `expect.any()` `any` döner.
- **Web'de de Vitest (API istemcisi testleri):** ROADMAP sadece shared ve API diyordu; ama `apiFetch` bir özellik ve testi olmadan bitmiş sayılmaz.
- **Body-parser hataları `status` 4xx + `expose: true` ile tanınıyor, `type` önekiyle değil:** `entity.*` kontrolü desteklenmeyen charset/encoding'i kaçırıyordu, bozuk gzip hatası ise hiç `type` taşımıyor; hepsi 500 dönüyordu. Bedeli: http-errors fırlatan başka bir ara katman eklenirse onun 4xx'i de 400 olur (testle sabit); öyle bir kütüphane gelirse kontrol daraltılır.
- **`WEB_ORIGIN` refine'ında önce `URL.canParse`:** Zod 4'te `refine`, önceki `z.url()` kontrolü başarısız olsa da çalışıyor; `new URL()` fırlatınca `safeParse` hata nesnesi yerine exception atıyordu ve değer yığın iziyle basılıyordu.
- **CI action'ları commit SHA ile sabit (sürüm yorumda), `persist-credentials: false`:** Tag sonradan başka commit'e taşınabilir; SHA değişmez. Checkout token'ı diske yazılmıyor, sonraki adımlar onu göremez.
- **Testler yerelde kök `.env`'e ihtiyaç duyuyor:** `vitest.config.ts` sadece `NODE_ENV`, `DATABASE_URL`, `REDIS_URL`'i ayarlıyor; `TEST_DATABASE_URL`, `PORT`, `API_URL`, `WEB_ORIGIN` `.env`'den (CI'da iş akışının `env` bloğundan) geliyor.
