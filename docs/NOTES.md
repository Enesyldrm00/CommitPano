# CommitPano — Teknik notlar

## Faz 0 — İskelet

**Ne yapıldı**

- pnpm workspaces monorepo: `apps/api`, `apps/web`, `packages/shared`. Kökte tek ESLint (flat config, tip bilgili kurallar) ve Prettier; `lint`, `typecheck`, `test`, `format` kökten çalışıyor.
- Yerel ortam Docker Compose'da: PostgreSQL 19, Redis 8.12 (Mailpit de vardı; e-posta kapsamdan çıkınca kaldırıldı); testler için ayrı `commitpano_test` veritabanı.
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
- Üretimde çerez `secure`: Express, Caddy arkasındaki isteği HTTPS saymazsa (`trust proxy` yoksa) express-session çerezi hiç yazmaz ve giriş sessizce çalışmaz. Faz 3'te `trust proxy` şart.
- Hız sınırı IP'ye göre (`req.ip`). `trust proxy` yoksa üretimde herkes Caddy'nin IP'sinden geliyor görünür ve 10 istekten sonra **tüm kullanıcılar** 429 alır. Aynı Faz 3 maddesi.
- Web'de `RequireAuth` (401 → `/login`, 5xx → "Tekrar dene") ve giriş/kayıt formları için bileşen testi yok; jsdom gelmedi; Faz 2'de bileşen testleri `renderToStaticMarkup` ile yapıldı, etkileşim testleri Faz 6'da Playwright ile. Oturumu açık kullanıcı `/login`/`/register`'a girerse formu görüyor (yönlendirme yok).
- Sunucu kapanırken bağlantıları düzgün kapatma (graceful shutdown) yok; Faz 3'te Docker'a geçerken eklenecek.

## Faz 1 — Kimlik ve çalışma alanları

**Ne yapıldı**

- **Oturum:** express-session + Redis (connect-redis), çerez `cp.sid` (`httpOnly`, `SameSite=Lax`, üretimde `secure`), girişte `regenerate`, çıkışta `destroy`. Oturumda sadece `userId`.
- **E-posta/şifre:** kayıt, giriş, çıkış, `GET/PATCH /me`; argon2id; yanlış e-posta ve yanlış şifre aynı hata ve aynı süre; kayıt/girişte Redis'te tutulan hız sınırı.
- **GitHub OAuth:** `state` + PKCE, sadece `user:email` izni, token saklanmıyor, otomatik hesap birleştirme yok, ayarlardan hesap bağlama (ADR-0002).
- **Çalışma alanları:** CRUD (oluşturan owner), üyeler (rol değiştirme, çıkarma, ayrılma), davet linkleri (SHA-256 hash, 7 gün, tek kullanım).
- **Yetki katmanı:** `loadMembership` (üye değil → 404) + `requireRole(min)` (→ 403). Rol kuralları `@commitpano/shared`'da saf fonksiyon (`hasRole`, `checkRoleChange`, `checkRemoval`); API ve web aynısını kullanıyor.
- **Eşzamanlılık:** üyelik değişiklikleri çalışma alanı satırını kilitliyor (son owner yarışı), davet kabulü koşullu güncellemeyle tek kullanımlık. İkisi de "kilidi kaldırınca test kırılıyor mu" diye denendi.
- **Web:** giriş/kayıt, GitHub butonu, ayarlar; çalışma alanı seçici (kenar çubuğu, seçim URL'de), oluşturma formu (addan kısa ad önerisi), üyeler sayfası, davet linki oluşturma ve `/invite/[token]` kabul sayfası.
- **Testler:** shared 27, API 302, web 61. Yatay yetki tek tabloda: her çalışma alanı ucu için başka çalışma alanından 404 ve yetersiz rolle 403, ikisinde de veritabanının değişmediği kontrol ediliyor.

**Kırılgan noktalar**

- Yeni bir çalışma alanı ucu eklenince `horizontal-access.test.ts`'deki tabloya da eklenmeli; unutulursa o uç yatay yetki testi olmadan kalır.
- `loadMembership` route parametresinin adının `:id` olmasına güveniyor. Faz 2'de `/projects/:id` gibi uçlarda çalışma alanı ID'si URL'de olmayacak; orada üyelik projeden bulunacak, bu middleware doğrudan kullanılamaz.
- `packages/shared` göreli importlarda `.ts` uzantısı kullanıyor (`allowImportingTsExtensions`). Faz 3'te API `tsc` ile derlenip JS üretilirse bu importlar ya `rewriteRelativeImportExtensions` ile yeniden yazılmalı ya da shared ayrıca derlenmeli.
- `?next=` sadece e-posta/şifre girişinde korunuyor; GitHub ile giriş akışı her zaman `/`'a dönüyor (davet linkine GitHub ile gelen kullanıcı linki yeniden açmalı).
- Davet linki sadece oluşturma yanıtında var; listeleme ya da iptal ucu yok. Yanlış kişiye giden link 7 gün geçerli kalır (ROADMAP kapsamı böyle). Daveti oluşturan çıkarılır ya da admin altına düşerse davet geçersiz olur (kabul 410).
- Web'de sayfa bileşenleri için test yok (etkileşim testleri Faz 6'da Playwright ile); rol seçenekleri ve buton görünürlüğü shared'daki testli fonksiyonlardan geliyor, ama sayfaların kendisi henüz sadece tarayıcıda elle denenebiliyor.
- `requireAuth` sadece oturumda `userId` var mı diye bakıyor; kullanıcının hâlâ var olduğunu kontrol etmiyor. Silinmiş kullanıcı oturumu şimdilik `/me`'de ve `POST /workspaces`'te (FK ihlali) yakalanıp 401'e çevriliyor. Hesap silme ucu eklenirse bu kontrol `requireAuth`'a taşınmalı.
- Üretimde `trust proxy` henüz yok (Faz 3 maddesi). Olmazsa Caddy arkasında hız sınırı herkesi tek IP sayar ve `secure` çerez yazılmaz.

**Faz sonu rutini**

- `test-writer` 129 uç durum testi ekledi ve 3 hata buldu, hepsi düzeltildi: `safeNextPath`'te `/..//kotu.site` ile açık yönlendirme; `workspacePath`'te `.`/`..` ID'sinin yolu çözmesi (WHATWG URL `%2E%2E`'yi de `..` sayıyor, bu yüzden kodlamak yetmedi); silinmiş kullanıcının oturumuyla `POST /workspaces` → 500 (artık oturum silinip 401).
- `security-check`: kritik yok, `pnpm audit --prod` temiz. İstek logunda davet token'ı (URL'de) ve OAuth `code`/`state` (URL'de ve `query`'de) düz yazılıyordu; düzeltildi.
- `reviewer`: `query` alanından sızıntının sürdüğünü yakaladı (sadece `url` maskelenmişti); düzeltildi, testleri sıkılaştırıldı.
- Son durum: shared 27, API 421, web 79 test.

## Faz 2 — Projeler ve Kanban

**Ne yapıldı**

- **Projeler:** CRUD; önek (`key`) `^[A-Z][A-Z0-9]{1,4}$`, çalışma alanında unique, oluşturulduktan sonra değiştirilemez (commit referansları bozulmasın).
- **Görevler:** CRUD; numara proje satırındaki sayaçtan atomik `UPDATE ... RETURNING` ile (20 paralel oluşturmada 1..20, testli). Atanan kişi çalışma alanı üyesi olmalı. Etiketler `PATCH /issues/:id` içinde `labelIds` ile, hepsi aynı projeden.
- **Sıralama:** fractional indexing (`keyBetween`, base62, `packages/shared/src/ranking`), kolon `COLLATE "C"`; JS `<` ile `ORDER BY rank`'ın aynı sırayı verdiği testli (ADR-0003).
- **Taşıma:** `POST /issues/:id/move`; rank'ı sunucu hesaplar, komşular aynı proje ve sütunda olmalı (400), bitişik değilse pano eski (409). Proje satırı kilitleniyor; `done`'a girerken `closedAt`.
- **Yorumlar:** `GET/POST /issues/:id/comments`, `PATCH/DELETE /comments/:id`. Düzenlemeyi sadece yazan (member+), silmeyi yazan ya da admin+ yapar; `editedAt`.
- **Markdown güvenliği:** `Markdown` bileşeni: react-markdown (`skipHtml`) + rehype-sanitize; `dangerouslySetInnerHTML` yok. Bileşen testi `renderToStaticMarkup` ile (jsdom yok).
- **Web:** Kanban panosu (5 sütun, dnd-kit, fare ve klavye, Türkçe ekran okuyucu duyuruları), sütun başında hızlı ekleme, görev detay paneli (`?issue=<id>`, shadcn Sheet): başlık, açıklama (Yaz/Önizle), öncelik, atanan, etiketler, yorumlar.
- **Testler:** shared 51, API 768, web 181 (faz sonu dahil). Yatay yetki tablosu proje, etiket, görev, taşıma ve yorum uçlarını da kapsıyor.

**Kırılgan noktalar**

- Panelde değişiklikler iyimser değil: seçici ve checkbox sunucu yanıtını bekliyor (Faz 3'te iyimser güncelleme). Aynı görevi iki kişi aynı anda düzenlerse son yazan kazanır, diğerinin ekranı sayfa yenilenene kadar eski kalır (Faz 3 canlı güncelleme).
- Görev paneli görevi panonun önbelleğinden okuyor; panonun yüklü olmadığı bir yerden (ör. arama sonucu, Faz 5) açılacaksa `GET /issues/:id` ile ayrı çekmek gerekecek.
- Yorum yazarı çalışma alanından çıkarılırsa yorumları kalıyor ve adı görünmeye devam ediyor (kullanıcı silme kapsam dışı).
- Web'de CSP ve diğer güvenlik başlıkları yok (`next.config.ts` `headers()`); XSS koruması Markdown bileşeninde. Faz 3'te yayından önce eklenmeli (security-check önerisi).
- `next dev`'de "Could not validate that a segment in your UI has instant navigation" konsol hatası sürüyor (Faz 1 sayfalarında da var; `next build` temiz). Henüz ele alınmadı.

**Faz sonu rutini**

- `test-writer` 125 uç durum testi ekledi. Kapsadıkları: önek kuralları ve çakışma yarışı, silmede cascade, paralel taşıma/oluşturma/etiket yarışları, Unicode ve sınır değerleri, 21 Markdown XSS vektörü. Bulduğu 1 hata düzeltildi: kart sütunun boş alanına bırakılınca ve önizleme henüz uygulanmamışsa `neighbors` ilk kartı komşu sanıyordu, kart sütunun başına düşüyordu. Bırakma mantığı saf `dropColumns`'a çıkarıldı ve testlendi.
- `security-check`: kritik bulgu yok, `pnpm audit --prod` temiz. GitHub avatar adresi artık yalnızca `https` kabul ediyor, değilse avatarsız devam ediliyor. CSP notu Faz 3'e bırakıldı.
- `reviewer`: kritik bulgu yok. NOTES'taki bayat maddeler güncellendi, hiçbir şey doğrulamayan bir XSS vakası açık bir teste çevrildi, paralel etiket PATCH'inin neden güvenli olduğu koda yorum olarak yazıldı. Markdown testindeki el yazımı entity çözücü karmaşık ama kendini doğruluyor; jsdom/Playwright gelince sadeleşebilir.
- Son durum: shared 51, API 768, web 181 test.

## Faz 3 — Canlı güncelleme + ilk yayın (devam ediyor)

**Kırılgan noktalar**

- Socket.IO oturumu sadece bağlantı açılırken kontrol ediliyor. Çıkış yapan kullanıcının açık socket'i kapanana kadar bağlı kalıyor ve kendi projelerinin olaylarını almaya devam ediyor (başkasının verisi değil). Web istemcisi çıkışta socket'i kendisi kapatacak (Commit noktası 2); sunucu tarafında `session:<id>` odası açıp çıkışta koparmak ileride eklenebilir. Çalışma alanından çıkarılma ise çözüldü (aşağıda Kararlar).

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
- **Oturumda sadece `userId`:** Ad, rol gibi bilgiler oturuma kopyalanmıyor, her istekte veritabanından okunuyor; kopya bayatlamaz (ör. üyelikten çıkarılan kişi eski rolüyle devam edemez).
- **`resave: false`, `saveUninitialized: false`:** Değişmeyen oturum geri yazılmıyor (paralel isteklerde birbirini ezmesin); giriş yapmamış ziyaretçiye çerez ve Redis kaydı açılmıyor.
- **Oturum 7 gün, `rolling` kapalı:** Süre giriş anından sayılıyor; kullanıcı aktif olsa da en geç 7 günde yeniden giriş ister. connect-redis TTL'i çerezin bitiş tarihinden alıyor, ikisi aynı anda bitiyor.
- **Çerez adı `cp.sid`:** Varsayılan `connect.sid` kullanılan kütüphaneyi ele veriyor.
- **`/healthz` oturum ara katmanından önce:** Sağlık kontrolü çerez okumuyor, oturum deposuna bağımlı değil.
- **Testlerde sabit `SESSION_SECRET`:** `vitest.config.ts` test sırrını kendisi veriyor; `.env`'deki gerçek sır testlere girmiyor, CI'da ek ayar gerekmiyor.
- **Şifre hash'i `@node-rs/argon2` (`argon2` değil):** Rust tabanlı, hazır derlenmiş; kurulum betiği yok (pnpm 12'de `allowBuilds` gerekmiyor). Varsayılanı argon2id, m=19 MiB, t=2, p=1 (OWASP'ın önerdiği asgari ayar). Node'un `crypto.argon2`'si hash'i PHC biçiminde (`$argon2id$v=19$...`) üretmiyor; tuz ve parametreleri saklamayı elle yazmak gerekirdi.
- **Şifre en fazla 256 karakter:** argon2 her uzunluğu hash'liyor; dev bir "şifre" ile CPU harcatılmasın.
- **E-posta kırpılıp küçük harfe çevriliyor:** `Ayse@x.com` ve `ayse@x.com` iki ayrı hesap açamasın.
- **Yanıtlarda kullanıcı `publicUserSelect` ile seçiliyor:** `passwordHash` select'te yok, veritabanından hiç okunmuyor; bir uçta unutulup yanıta sızması mümkün değil.
- **Kayıtta yarış durumu unique kısıtına bırakılıyor:** Önce e-posta kontrolü (dostça 409), ama iki paralel istek kontrolü birlikte geçebilir; `P2002` gelince e-posta alındıysa 409, sadece kullanıcı adı çakıştıysa yeni adla en fazla 3 deneme. Testle doğrulanıyor (5 paralel kayıt).
- **Kullanıcı adı 3 karakterden kısa kalırsa `user`:** `PATCH /me`'deki `^[a-z0-9_-]{3,30}$` kuralına uysun; `user2`, `user3`... diye devam eder. Türkçe karakterler atılıyor (ör. `gülşen` → `glen`), kullanıcı ayarlardan değiştirebilir.
- **CSRF:** Durum değiştiren uçlar sadece JSON gövde kabul ediyor; başka sitenin HTML formu `application/json` gönderemez (gönderirse CORS ön kontrolüne takılır), form gövdesi ayrıştırılmadığı için doğrulama 400 döner. `SameSite=Lax` ile birlikte iki katman.
- **Girişte kullanıcı yoksa da sahte bir hash doğrulanıyor:** Aynı hata mesajı tek başına yetmez; "e-posta yok" yanıtı argon2 atlandığı için belirgin şekilde hızlı dönseydi, kayıtlı e-postalar yanıt süresinden bulunabilirdi (timing attack).
- **Girişte şifre uzunluk kuralı yok (sadece 1–256):** Kural ileride değişirse eski şifreler "geçersiz istek" değil "yanlış şifre" alır; ayrıca kural, kullanıcı olup olmadığından bağımsız bilgi verir.
- **`POST /auth/logout` oturum yokken de 204:** Çıkış idempotent; istemci sonuçtan emin olmak için tekrar çağırabilir.
- **`/me`'de oturumdaki kullanıcı veritabanında yoksa oturum siliniyor, 401:** Hesap silinince açık oturumlar kendiliğinden geçersizleşiyor.
- **`PATCH /me` kullanıcı adı çakışmasını sadece unique kısıtıyla yakalıyor:** Ayrı bir "var mı?" sorgusu yarış durumuna açık olurdu ve gereksiz.
- **`isUniqueViolation` `db.ts`'de:** Prisma'ya özgü hata kodu (P2002) tek yerde.
- **Hız sınırı `express-rate-limit` + `rate-limit-redis`:** Sayaçlar Redis'te; API yeniden başlayınca sıfırlanmıyor, birden çok kopya aynı sayacı görüyor. Giriş ve kayıt ayrı sayılıyor (`rl:login:`, `rl:register:`). Başarılı istekler de sayılıyor: "başarılı girişte sıfırla" saldırganın kendi hesabıyla sayacı sıfırlamasına açık olurdu. 429 da tek tip hata formatında.
- **`server.ts`, `app.ts`'i Redis bağlantısından sonra dinamik import ediyor:** Hız sınırı deposu oluşturulurken Redis'e Lua betiği yüklüyor; bağlantıdan önce çalışınca açılışta yanıltıcı hata logu basıyordu (ilk istekte kendini toparlıyordu).
- **Zod hata mesajları Türkçe (`z.config(z.locales.tr())`, `validate.ts`):** `details[].message` formda alanın altında gösteriliyor.
- **Web'de oturum koruması istemci tarafında (`RequireAuth`):** Oturum çerezi API'nin alan adında; Next sunucusunun her sayfada API'ye çerezi iletip `/me` sorması (Vercel → VPS) ek gecikme ve karmaşıklık. Asıl koruma API'de, her uç oturumu kendisi kontrol ediyor; web sadece kullanıcıyı doğru ekrana yönlendiriyor. `/me` 401 → `/login`; ağ/5xx hatasında girişe atmıyor, "Tekrar dene" gösteriyor.
- **Route grupları `(app)` ve `(auth)`:** URL'i değiştirmeden iki ayrı layout; giriş/kayıt sayfalarında üst bar ve kenar çubuğu yok.
- **Giriş/kayıt sonrası `/me` tekrar çekilmiyor:** Yanıttaki kullanıcı `setQueryData` ile önbelleğe yazılıyor. Çıkışta `queryClient.clear()`: önceki kullanıcının verisi sonraki girişe kalmasın.
- **Girişten sonra hep `/`'a gidiliyor (`?next=` yok):** Dönüş adresi parametresi açık yönlendirme (open redirect) açığına kapı; gerekince sadece `/` ile başlayan iç yollar kabul edilerek eklenir.
- **Web Vitest'te `resolve.tsconfigPaths: true`:** Vite 8'in yerleşik özelliği; `@/` takma adları için eklenti gerekmiyor.
- **Kayıt ucu kayıtlı e-postaya 409 dönüyor (e-posta numaralandırma bilerek kabul):** ROADMAP böyle istiyor; kullanıcıya "bu e-posta kayıtlı, giriş yap" demek gerekiyor. Girişteki süre eşitlemesi giriş ucunu korur, kayıt ucu ise hız sınırıyla (15 dakikada 10) yavaşlatılıyor. Tam kapatmak e-posta doğrulaması ister ("kayıt linki gönderdik"), kapsam dışı.
- **GitHub OAuth'ta `state` + PKCE birlikte:** `state` (oturumda, tek kullanımlık) callback'in bizim başlattığımız akıştan geldiğini kanıtlar; saldırgan kendi `code`'unu kurbanın tarayıcısına sokup kurbanı kendi GitHub hesabıyla giriş yaptıramaz (login CSRF). PKCE (`code_challenge` S256) ise `code` sızsa bile verifier olmadan token'a çevrilmesini engeller; GitHub dokümanı ikisini de "şiddetle öneriyor".
- **Sadece `user:email` izni:** `/user`'ın herkese açık bilgisi izinsiz geliyor; e-posta listesi için bu izin yeterli. En az yetki.
- **GitHub token'ı saklanmıyor:** Sadece callback isteği içinde `/user` ve `/user/emails` için kullanılıyor; veritabanına, oturuma, loglara girmiyor (testle doğrulanıyor).
- **Token yanıtında `access_token`'ın varlığına bakılıyor, HTTP durumuna değil:** GitHub geçersiz `code` için 200 dönüp gövdede `{ error }` yollayabiliyor.
- **GitHub hataları kullanıcıyı web'in giriş sayfasına sabit bir kodla döndürüyor (`/login?error=github_failed` vb.), JSON değil:** Callback'e tarayıcı yönlendirmeyle geliyor; JSON hata sayfası kullanıcıya anlamsız. URL'de serbest metin yok (sabit kod listesi), web kendi mesajına çeviriyor. İstisna: `state` uyuşmazlığı ROADMAP gereği 400 JSON (normal kullanımda oluşmaz, saldırı belirtisi).
- **Otomatik hesap birleştirme yok:** GitHub'ın doğrulanmış birincil e-postası şifreli bir hesapla eşleşse bile birleştirilmiyor; biz e-posta doğrulamadığımız için o hesabı belki başkası açtı. Kullanıcı şifresiyle girip ayarlardan bağlar.
- **msw 3 ile GitHub taklidi:** `fetch` stub'lanmıyor, ağ katmanında yakalanıyor; taklit edilmemiş GitHub istekleri için "yakala hepsini" handler'ı hata dönüyor (testler gerçek ağa çıkamaz), Supertest'in yerel istekleri `onUnhandledFrame: "bypass"` ile geçiyor.
- **Hesap bağlamada e-posta eşleşmesi aranmıyor:** Kullanıcı hem kendi hesabında oturum açık hem GitHub'da izin verdi; iki hesabın sahibi olduğunu kanıtladı. Bağlama çakışması (GitHub hesabı başkasında) JSON 409 yerine `/settings?error=github_already_linked` yönlendirmesi (Enes onayı; ROADMAP güncellendi). Zaten bağlı bir kullanıcı başka bir GitHub hesabını bağlarsa eskisinin yerine geçer.
- **Kullanıcı yanıtlarında `githubId` yerine `githubLinked: boolean` (`toPublicUser`):** İstemcinin GitHub ID'sine ihtiyacı yok; BigInt de JSON'a doğrudan çevrilemiyor. Tüm kullanıcı yanıtları (kayıt, giriş, `/me`) aynı fonksiyondan geçiyor.
- **Web'de GitHub butonu `fetch` değil düz `<a href>`:** OAuth bir tarayıcı yönlendirme zinciri (web → API → GitHub → API → web); `fetch` yönlendirmeyi sayfa olarak izleyemez.
- **URL'deki hata kodları sabit listeden mesaja çevriliyor (`githubErrorMessage`):** Bilinmeyen kod hiç gösterilmiyor; `?error=<istediğin metin>` ile sahte mesaj (phishing) basılamıyor.
- **`useSearchParams` kullanan parça `<Suspense>` içinde (`SearchParamAlert`):** `cacheComponents` açıkken sayfa önceden render ediliyor; arama parametresi sadece istekte bilinir.
- **GitHub akışını başlatan uçlar hız sınırlı (15 dakikada 20), oturumsuz başlatılan akışın oturumu 10 dakika:** Akışı başlatmak Redis'te oturum açıyor; sınırsız ve 7 günlük olsa betikle Redis şişirilebilirdi. GitHub'ın `code`'u da 10 dakikada geçersiz. Girişte `regenerate` yeni oturumu normal süresiyle (7 gün) açıyor.
- **GitHub akışında her hata web'e yönlendirme:** Giriş akışı `/login?error=...`, bağlama akışı `/settings?error=...`. Callback'teki veritabanı/Redis hataları da yakalanıp `github_failed` ile yönlendiriliyor (tarayıcıda JSON 500 sayfası yok); ayrıntı logda.
- **Rol kuralları `@commitpano/shared`'da saf fonksiyon:** API yetki kontrolü ve web'in hangi butonu/seçeneği göstereceği aynı fonksiyondan; kural tek yerde, veritabanı olmadan birim testli. Web'deki kontrol sadece kullanıcı deneyimi, asıl karar API'de.
- **Rol her istekte veritabanından okunuyor (`loadMembership`):** Oturuma kopyalanmıyor; rolü düşürülen ya da çıkarılan kişi bir sonraki istekte yetkisini kaybediyor (testli).
- **UUID olmayan ID → 404:** Öyle bir kaynak olamaz; 400 dönmek bir şey kazandırmıyor, Prisma'ya geçersiz UUID gitse 500 olurdu.
- **Son owner kuralı 409 CONFLICT:** ROADMAP durum kodu vermiyordu. 403 "rolün yetmiyor" demek; burada yetki var ama işlem çalışma alanını sahipsiz bırakır. Yetki kontrolü önce: yetkisi olmayan 403 alır, son-owner durumunu öğrenmez.
- **Üyelik değişikliklerinde çalışma alanı satırı `SELECT ... FOR NO KEY UPDATE` ile kilitleniyor:** İki owner aynı anda birbirini düşürse ikisi de "2 owner var" görüp çalışma alanını sahipsiz bırakabilirdi. Kilit aynı çalışma alanındaki değişiklikleri sıraya sokuyor; roller ve owner sayısı kilitten sonra yeniden okunuyor. Kilidi kaldırınca eşzamanlılık testleri kırılıyor (denendi). `FOR UPDATE` değil `FOR NO KEY UPDATE`: iki değişiklik yine birbirini bekliyor, ama çalışma alanına FK ile bağlanan eklemeler (davet kabulündeki üyelik, Faz 2'de proje) beklemiyor. Rol değiştirmede ayrıca `requireRole("admin")` ön elemesi var: yetkisiz kişi kilit alamıyor, geçersiz gövdede 403 alıyor.
- **Slug istemciden geliyor, web addan öneriyor (`slugify`):** Sunucuda otomatik üretim ve çakışmada ek koymak daha çok kod; kullanıcı kısa adı görüp değiştirebiliyor. Çakışma unique kısıtıyla 409. `PATCH` ile slug değişebiliyor (URL'ler ID kullanıyor, slug bir şeyi bozmuyor).
- **Çalışma alanı + owner üyeliği tek `create` (iç içe yazma):** Prisma bunu tek transaction'da yapıyor; sahipsiz çalışma alanı oluşamıyor (paralel slug çakışması testinde de kayıt kalmadığı doğrulanıyor).
- **Davet token'ı tuzsuz SHA-256 ile saklanıyor (argon2 değil):** Token 256 bit rastgele; tahmin edilemez, sözlük saldırısı işe yaramaz, yavaş hash gerekmiyor. Tuzsuz olduğu için hash'le doğrudan arama yapılabiliyor (unique index).
- **Davet kabulünde koşullu güncelleme (`updateMany where used_at IS NULL`):** Aynı token iki kez paralel kabul edilirse ikincisi satır kilidini bekliyor, sonra 0 satır güncelliyor → 410 ve transaction üyeliği geri alıyor. Zaten üye olan kişi 409 alıyor ve davet harcanmıyor (başkası kullanabilir).
- **Biçimi tutmayan davet token'ı veritabanına sorulmadan 404:** 43 karakter base64url değilse hiçbir davete karşılık gelemez.
- **Davet kabulü bir butonla, sayfa açılınca otomatik değil:** Linkin bir önizleme botu ya da gömülü bir istekle çağrılması kimseyi çalışma alanına sokmasın.
- **Üye listesinde e-posta yok:** Takım arkadaşının adresini görmek gerekmiyor; ad, kullanıcı adı, avatar, rol yetiyor.
- **Davet ucu hız sınırları:** oluşturma 15 dakikada 20, kabul 15 dakikada 10 (IP başına).
- **`?next=` eklendi (`safeNextPath`):** Davet linkine oturumsuz gelen kullanıcı girişten sonra linke dönebilsin. Sadece aynı origin'deki yollar kabul ediliyor (`//kotu.site`, `/\kotu.site`, tam adres → `/`); açık yönlendirmeye karşı testli. Parametre olay anında `window.location`'dan okunuyor: render'da `useSearchParams` Suspense isterdi.
- **URL'den gelen ID'ler API yoluna `encodeURIComponent` ile ekleniyor (`workspacePath`):** `/w/..%2Fauth%2Flogout%3F/members` gibi elle bozulmuş bir link, üyeler sayfasındaki DELETE/PATCH isteğini API'de başka bir yola gönderemesin.
- **`(app)` layout'unda tek `<Suspense>`:** Kenar çubuğu ve sayfalar `useParams` okuyor; `cacheComponents` açıkken dinamik parametre önceden render'da bilinmiyor ve Suspense yoksa build kırılıyor. İçerik zaten `/me` yüklenene kadar gösterilmediği için tek sınır yetiyor.
- **Çalışma alanı seçimi URL'de (`/w/[workspaceId]`):** Ayrı bir istemci durumu (store) yok; yenilemede kaybolmuyor, link paylaşılabiliyor.
- **Yatay yetki testleri tek tabloda (`horizontal-access.test.ts`):** Her uç bir satır; tablo hem "başka çalışma alanından 404" hem "yetersiz rolle 403" testlerini üretiyor, ikisinde de tabloların anlık görüntüsü değişmemeli.
- **`test/helpers.ts` → `signUp`:** Testler gerçek kayıt ucundan oturum çerezi alıyor. Kayıt hız sınırı yüzünden bir testte en fazla 10 kullanıcı.
- **Davet kabulünde FK ihlali (P2003) → 404:** Davet okunduktan sonra çalışma alanı silinirse üyelik eklemesi bağlanacak satırı bulamıyor; 500 yerine 404 (davet de cascade ile silinmiş oluyor).
- **İstek logu kendi serializer'ıyla (`app.ts`, `redactUrl`):** pino-http'nin varsayılan `req` çıktısında `url`, `query` ve `params` var; davet token'ı yolda, OAuth `code`/`state` sorguda duruyor. Serializer sadece `id`, `method`, maskelenmiş `url` ve `headers` döndürüyor (başlıklardaki çerez/authorization `redact` ile gizleniyor). Veritabanında token'ın hash'ini tutup logda düz yazmak hash'in anlamını sıfırlardı.
- **`workspacePath`'te `.`/`..` → `invalid`:** Bu iki değer tek başına bir yol segmenti olunca URL ayrıştırıcısı onları çözüyor, `%2E` ile kodlamak da işe yaramıyor. Geçersiz bir sabit ID'ye çevrilince API UUID doğrulamasında 404 dönüyor.
- **Davet kabulünde oluşturanın rolü yeniden kontrol ediliyor (Enes onayı, 2026-12-11):** İptal ucu yok; çıkarılan bir admin önceden aldığı linkle başka bir hesaptan geri girebiliyordu. Kabul transaction'ında oluşturanın üyeliği `FOR SHARE` ile okunuyor, admin+ değilse 410 ve davet harcanmıyor. `FOR SHARE` sayesinde aynı anda çalışan çıkarma ya da rol düşürme ya kabulden önce bitip görülüyor ya da kabulün bitmesini bekliyor. İptal ucu eklemekten (kapsam değişikliği) daha küçük bir çözüm.
- **Proje uçlarında üyelik tek sorguyla (`loadProjectMembership`):** Üyelik, projenin bağlı olduğu çalışma alanında aranıyor (`workspace: { projects: { some: { id } } }`). Proje yoksa da başka çalışma alanındaysa da aynı 404; doğrulanmış ID `req.projectId`'ye yazılıyor. `loadMembership` ile aynı yardımcıyı (`attachMembership`) paylaşıyor.
- **Proje öneki değiştirilemez, `PATCH /projects/:id` `z.strictObject`:** `key` (ya da bilinmeyen bir alan) gönderilirse sessizce yok sayılmıyor, 400 dönüyor; istemci önekin değiştiğini sanmasın. Önek sabit çünkü eski commit mesajları `WEB-12` diye ona referans veriyor.
- **`issueCounter` yanıtlarda yok:** Sunucunun iç sayacı, istemcinin işine yaramıyor.
- **Silinen projenin öneki yeniden kullanılabilir:** UNIQUE(workspace_id, key) sadece var olan projeler arasında. Eski bir commit'teki `WEB-3` yeni `WEB` projesinin görevine bağlanabilir; ama referanslar sadece projeye bağlı repolardan işleniyor (Faz 4), silinen projenin repo bağları da cascade ile gidiyor. Önekleri sonsuza dek rezerve etmek ayrı tablo isterdi.
- **update/delete'te arada silinmiş satır (P2025) → 404 (`isRecordNotFound`):** Üyelik okunduktan sonra başka bir istek projeyi silerse 500 yerine 404.
- **Etiket rengi `#rrggbb` regex'iyle doğrulanıp küçük harfe çevriliyor:** Renk arayüzde `style` içinde kullanılacak; serbest metin kabul etmek CSS enjeksiyonuna (`#f00;background:url(...)`) kapı açardı. Küçük harf: `#FF0000` ve `#ff0000` aynı renk, tek biçimde saklansın.
- **Etiket uçlarında da tek sorguluk üyelik (`loadLabelMembership`):** etiket → proje → çalışma alanı; yoksa da başkasınınsa da 404. Etiket silinince görevler kalıyor, sadece `issue_labels` bağı cascade ile gidiyor.
- **🧑‍💻 `keyBetween` görev CRUD'dan önceye alındı (Enes onayı, 2026-12-13):** Yeni görev sütunun sonuna `keyBetween(sonRank, null)` ile ekleniyor; ROADMAP sırasıyla gidilse görev CRUD'a geçici bir rank üreticisi yazıp sonra atmak gerekecekti.
- **`keyBetween` Claude tarafından yazıldı (Enes "sen yap" dedi, 2026-12-13):** Saf kesir basamakları (tam sayı kısmı yok). `0` ile biten anahtar yasak ("a" ile "a0" arasına bir şey sığmaz); orta basamak her zaman ≥ 1 olduğu için üretilen anahtar da `0` ile bitmiyor. Bedeli: aynı noktaya art arda eklemede her ~5 eklemede bir karakter uzuyor (1000 eklemede ≤ 201 karakter, testli). Sona ekleme de aynı hızda uzuyor; `fractional-indexing` paketinin "tam sayı kısmı" hilesi bunu kısaltırdı, gerekirse ADR-0003'te ele alınır.
- **Görev numarası ve sütun sonu rank'ı aynı kilit altında:** `UPDATE projects SET issue_counter = issue_counter + 1 ... RETURNING` proje satırını transaction sonuna kadar kilitliyor; aynı projedeki paralel oluşturmalar sıraya giriyor. Sütunun son rank'ı bu kilitten sonra okunduğu için iki görev aynı rank'ı da alamıyor (20 paralel oluşturma testinde rank sırası = numara sırası).
- **Silinen görevin numarası geri verilmiyor:** Sayaç azalmıyor; `WEB-12` bir commit mesajında geçmiş olabilir, aynı numara başka göreve verilirse eski referans yanlış göreve bağlanırdı.
- **Görev oluştururken `status` verilebiliyor (varsayılan backlog):** Panoda her sütunun başında hızlı ekleme var. Doğrudan `done`'a eklenen görevin `closedAt`'i dolu.
- **`PATCH /issues/:id` `strictObject`, `status`/`rank` kabul etmiyor:** Sütun ve sıra sadece `POST /issues/:id/move`'dan değişiyor (rank'ı sunucu hesaplıyor, `closedAt` kuralı tek yerde).
- **`labelIds` tam liste, fark değil:** Gönderilen liste eskisinin yerine geçiyor (iç içe yazmayla tek transaction: `deleteMany` + `create`). Etiketlerin hepsi görevin projesine ait değilse 400 ve hiçbir şey değişmiyor. En fazla 20, tekrar yok.
- **Görev yanıtında `labelIds` düz ID listesi:** İstemci etiketlerin ad/rengini proje etiket listesinden alıyor; her görevle tekrar göndermek gereksiz.
- **Sadece etiketler değişince `updatedAt` elle yazılıyor:** Prisma `@updatedAt`'i iç içe (ilişki) yazmada güncellemiyor (testle yakalandı). Faz 3'te istemciler eski olayları `updatedAt`'e göre eleyecek.
- **Viewer'a görev atanabiliyor:** ROADMAP "çalışma alanı üyesi" diyor; atanmak yetki vermiyor.
- **`keyBetween` sona eklemede ortaya değil bir sonraki basamağa geçiyor (reviewer önerisi):** Sona ekleme en sık durum (yeni görev, `done` sütunu). Orta noktayla her ~5 eklemede bir karakter uzuyordu; sütun ~13 bin eklemede btree index satır sınırına (~2,7 KB) dayanırdı. `da + 1` ile ~61 eklemede bir karakter (1000 eklemede ~17 karakter, testli). Araya ve başa eklemede orta nokta kalıyor; aynı noktaya 1000 ekleme ≤ 201 karakter.
- **Çıkarılan üyenin görev atamaları kalıyor:** Atanmak yetki vermiyor; geçmişte kimin üzerinde olduğu bilgisi korunuyor. Yeni atamada üyelik kontrol ediliyor (transaction dışında: kontrolden hemen sonra çıkarılan biri atanabilir, zararsız yarış).
- **Move ucu da proje satırını kilitliyor:** "Aynı sütunda aynı rank çıkmaz" garantisi görev oluşturmadaki proje kilidinden geliyor. Move kilitlemeseydi sona taşıma ile paralel bir oluşturma aynı rank'ı üretebilirdi; sonraki `keyBetween(a, b)` `a >= b` ile patlardı.
- **Sıralama tutarlılık testi iki yönlü (`test/ranking-order.test.ts`):** ~600 anahtar (keyBetween'in rastgele eklemeleri + rastgele geçerli base62) veritabanına yazılıp `ORDER BY rank` ile JS `sort()` karşılaştırılıyor. Kanıtın öbür yarısı: aynı veri `COLLATE "und-x-icu"` ile sıralanınca sıra ayrışıyor; yani `COLLATE "C"` süs değil, gerçekten gerekli. Rastgelelik sabit tohumlu (hata çıkarsa aynı girdi tekrar üretilir).
- **Move ucunda komşular bitişik olmalı, değilse 409 CONFLICT (Enes onayı, 2026-12-13; ROADMAP güncellendi):** İstemcinin panosu eskiyse (biri araya kart koymuşsa) verdiği komşular arasında başka kart var; o aralıkta üretilen rank o kartla çakışabilir ya da sıra beklenmedik olur. Sunucu aralıktaki kartları sayıyor (taşınan hariç); varsa "pano güncel değil" 409, istemci yeniden çeker. "İki komşu da null" da "sütun boş" iddiası; sütun doluysa 409. Aynı boşluğa iki paralel taşımada biri 200, diğeri 409 (testli). Komşu yoksa, başka projede, başka sütunda ya da başka çalışma alanındaysa hepsi aynı 400 (varlık sızmaz); ters sıralı komşular da 400 (`keyBetween` 500 fırlatmasın).
- **Move proje satırını `FOR NO KEY UPDATE` ile kilitliyor:** Görev oluşturmadaki sayaç UPDATE'iyle aynı kilit; aynı projedeki taşıma ve oluşturmalar sıraya giriyor, komşu rank'ları okunduktan sonra değişemiyor. Görevin durumu kilitten sonra yeniden okunuyor (`closedAt` kararı güncel duruma göre).
- **`closedAt`:** `done`'a girerken yazılıyor, `done` içinde yer değiştirirken korunuyor, çıkınca temizleniyor.
- **dnd-kit: klasik `@dnd-kit/core` 6 + `@dnd-kit/sortable` 10:** Yeni `@dnd-kit/react` henüz 0.x (kararlı değil). Çarpışma `closestCorners` (çok sütunlu panoda dokümanın önerisi), fare sensörü 5 px eşikli (karta tıklama sürüklemeye dönmesin), klavye `sortableKeyboardCoordinates`. Ekran okuyucu duyuruları Türkçe ve görev başlığıyla (varsayılanı İngilizce ve ID okuyor).
- **Pano yerel durumu (`columns`) + önbellek:** Sürükleme sırasında kartların yeri yerel durumda; bırakınca `move` çağrılıyor. Başarıda yanıttaki görev TanStack Query önbelleğine yazılıyor ve pano ondan yeniden kuruluyor (render sırasında "önceki prop'u sakla" kalıbı, effect yok). Hatada yerel durum önbelleğe (sunucunun onayladığı hâle) dönüyor; 409'da liste yeniden çekiliyor.
- **Pano mantığı saf fonksiyonlar (`lib/board.ts`):** `toColumns`, `moveCard`, `neighbors`, `upsertIssue` React ve dnd-kit bilmiyor, birim testli. İstemci sıralaması sunucuyla aynı kural (`status`, sonra `rank <`).
- **ID'yi API yoluna kodlayan `idSegment` (`lib/api.ts`):** `workspacePath`'teki kural proje ve görev yollarına da gerekti; tek yerde.
- **Görevde atanan kişinin avatarı `<img>`, `next/image` değil:** GitHub'dan gelen küçük bir resim; `next/image` uzak alan adı ayarı ve optimizasyon sunucusu ister, kazancı yok.
- **Pano tarayıcıda denendi (2026-12-13, Chrome, playwright-core ile, repoya eklenmeden):** Hızlı ekleme, fareyle sütunlar arası ve sütun içi taşıma, klavyeyle taşıma (boşluk, ok, boşluk); sayfa yenilenince sıra aynı. Sunucu 500 dönünce kart eski yerine dönüyor ve "Kart taşınamadı" uyarısı çıkıyor. Faz 6'daki Playwright e2e testi bunu kalıcı hâle getirecek.
- **Commit noktası 2 reviewer düzeltmeleri:** Taşıma hatasında her durumda liste yeniden çekiliyor (komşu başka sütuna taşındıysa sunucu 400 döner, eski panoyla tekrar denemek hep aynı hatayı verirdi). Önceki taşıma bitmeden yeni sürükleme kapalı (`move.isPending`). Sürükleme sürerken önbellekten panoya senkron yapılmıyor (önizleme zıplamasın). dnd-kit'in `role="button"` öznitelikleri `li`'den içteki karta taşındı (liste anlamı bozulmasın). Duyurularda sıra bilgisi var ("Yapılacak sütununda, 2/3. sırada"). URL'deki çalışma alanı projeninkiyle uyuşmazsa "Kaynak bulunamadı". Tarayıcıda dolu sütuna 4 farklı bırakmada önizleme ile sonuç aynı çıktı.
- **Yorumda yazar kontrolü handler'da, üyelik middleware'de:** `loadCommentMembership` (yorum → görev → proje → çalışma alanı, tek sorgu) önce çalışıyor; başka çalışma alanından gelen yazarlık bilgisine hiç ulaşmadan 404 alıyor. Yazar/rol kontrolü ondan sonra (403). Sıra ters olsaydı 403 ile 404 farkı yorumun varlığını sızdırırdı.
- **Viewer'a düşürülen yazar kendi yorumunu düzenleyemez/silemez:** Bölüm 6'da "kendi yorumunu düzenleme/silme" member+ sütununda. Owner bile başkasının yorumunu düzenleyemez (sadece silebilir): yorum yazanın sözü, içeriği başkası değiştirmemeli.
- **Markdown: `skipHtml` + rehype-sanitize, ikisi birden:** react-markdown ham HTML'i zaten render etmiyor ve `javascript:` linkini `defaultUrlTransform` ile düşürüyor. rehype-sanitize ikinci katman: ileride bir plugin (ör. GFM, kod vurgulama) eklense bile çıktı GitHub'ın izin listesine göre temizleniyor. Dürüst not (reviewer): bugünkü testlerdeki tüm vakaları ilk katman zaten yakalıyor; sanitize satırı silinse testler yine geçer. Yani sanitize şu an yedek katman, testi dolaylı. Bileşene sadece test için `urlTransform` prop'u açmak buna değmedi.
- **Bileşen testi jsdom'suz (`renderToStaticMarkup`):** XSS testinin sorusu "tarayıcıya giden HTML'de tehlikeli etiket/öznitelik var mı"; bunun için DOM ortamı gerekmiyor. Ek bağımlılık yok, test hızlı. Etkileşim testleri Faz 6'da Playwright ile.
- **Görev paneli URL'de (`?issue=<id>`), ayrı sayfa değil:** Pano arkada kalıyor; link paylaşılabiliyor; geri tuşu paneli kapatıyor. shadcn Sheet (Base UI Dialog): odak tuzağı, Escape, `aria-modal` hazır.
- **Klavyede Enter paneli açar, Space kartı alır:** dnd-kit varsayılanında ikisi de kartı alıyordu. Kart `role="button"`; Enter'ın "aç" olması beklenen davranış. Sürükleme sürerken Enter paneli açmıyor. Viewer'da dnd-kit'in koyduğu `aria-disabled` kaldırıldı: kapalı olan sürükleme, kart değil (tarayıcı denemesinde yakalandı).
- **Panel ve yorumlar tarayıcıda denendi (2026-12-13, Chrome, playwright-core ile, repoya eklenmeden):** tıklayınca/Enter'la açılma, başlık/öncelik/atanan/etiket/açıklama kaydı, XSS içerikli açıklama ve yorum (çalışmadı), yorum düzenleme/silme, Escape, doğrudan link, olmayan görev, Space ile taşıma, viewer'ın salt okunur görünümü: 16/16.
- **Yorum gövdesi kırpılmıyor:** `trim()` baştaki girintiyi de siliyordu; Markdown'da 4 boşluk kod bloğu demek (reviewer). Sadece "tamamı boşluk mu" kontrol ediliyor. Görev açıklaması da kırpılmadan saklanıyor.
- **Commit noktası 3 reviewer düzeltmeleri:** `forbidden()` `access.ts`'e taşındı (üç kopyaydı). Yorum düzenleme/silme hata verince liste yeniden çekiliyor (başka yerde silinmiş yorum listede kalmasın). Testlere görev silmede 204, viewer'ın başkasının yorumunu silememesi ve girintinin korunması eklendi.
- **Socket.IO kimliği HTTP oturum çereziyle (`io.engine.use(sessionMiddleware)`):** Ayrı token yok; aynı Redis oturumu, aynı `httpOnly` çerez. JavaScript'in token saklaması gerekmiyor (XSS'te çalınacak bir şey yok), çıkışta oturum silinince yeni bağlantı da reddediliyor. Bedeli: kontrol sadece el sıkışmada yapılıyor (bkz. Faz 3 kırılgan noktalar).
- **Express ve Socket.IO aynı HTTP sunucusunda (`http.createServer(app)`):** Tek port, tek Caddy kuralı; çerez aynı host'a gidiyor. `app.listen` bu yüzden bırakıldı.
- **Yayın tek yardımcıdan (`broadcast` in `realtime.ts`), yanıttan sonra:** Route yazma başarılı olunca HTTP yanıtında döndüğü nesneyi aynen yayınlıyor; başarısız yazma (400/403/404) hiç `broadcast`'a ulaşmıyor. Socket.IO sunucusu modül seviyesinde tutuluyor; Supertest testlerinde kurulmadığı için yayın sessizce atlanıyor, route'lar Socket.IO'yu bilmiyor.
- **Silinen görevin olayı tam satırla (`delete` + `select`):** Hangi odaya gideceği (`projectId`) ve istemcinin önbellekten çıkaracağı kart aynı nesneden.
- **`project:join` üyeliği her seferinde veritabanından okuyor:** HTTP'deki `loadProjectMembership` ile aynı tek sorgu; proje yoksa da başka çalışma alanındaysa da `{ ok: false }` (404 kuralının socket karşılığı). Viewer da katılabiliyor (okuma yetkisi). Ack fonksiyon değilse yok sayılıyor, geçersiz ID'de veritabanına gidilmiyor.
- **Üye çıkarılınca socket'leri o çalışma alanının proje odalarından çıkarılıyor (`leaveWorkspaceRooms`), bağlantı koparılmıyor:** Koparmak kullanıcının diğer çalışma alanlarını da keserdi; sunucunun kopardığı Socket.IO istemcisi de kendiliğinden yeniden bağlanmaz. Reviewer bulgusu (yatay yetki: çıkarılan üye açık bağlantısında görev ve yorumları almaya devam ediyordu).
- **WebSocket el sıkışmasında Origin kontrolü (`allowRequest`):** Socket.IO'nun `cors` ayarı sadece long-polling'e uygulanır; tarayıcı WebSocket'te CORS yapmaz. Başka bir site kullanıcının çereziyle WebSocket açamasın (CSWSH) diye Origin `WEB_ORIGIN` değilse bağlantı reddediliyor. `SameSite=Lax` ikinci savunma. Origin'i tarayıcı dışı bir istemci taklit edebilir ama onun zaten çerezi yok.
- **Yanıt ve yayın `try` dışında:** Yayın hata verseydi `catch` → hata işleyici, gönderilmiş yanıtın üstüne yazmaya çalışırdı (`ERR_HTTP_HEADERS_SENT`).
- **E-posta bildirimi ve BullMQ çıkarıldı, bildirim sadece uygulama içi:** Kuyruk ve worker deseni başka bir projede (Liman) zaten BullMQ ile gösteriliyor; burada tekrarlamak yeni bir şey katmıyor, sadece süre yiyor. Bildirim veritabanına yazılıp Socket.IO `user:<id>` odasına gönderiliyor: canlı altyapının üstüne kuruluyor, çevrimdışı kullanıcı kaçırdığını `GET /notifications` ile görüyor. Redis oturum ve hız sınırı için kalıyor. Aynı kararla kalan fazlar 4'ten 3'e indi (eski Faz 5 ve 6 birleşti; dosya ekleri ve ağır erişilebilirlik işi çıktı), aktivite kaydı Faz 4'e taşındı. ADR-0001'e güncelleme notu eklendi.
