# ADR-0001: Teknoloji seçimi

- **Durum:** Kabul edildi
- **Tarih:** 2026-12-10

## Bağlam

CommitPano küçük ekipler için Kanban tabanlı, GitHub entegrasyonlu bir görev takip uygulaması.
Gereksinimlerin mimariyi belirleyen kısmı:

- **Canlı güncelleme:** Aynı panodaki herkes değişikliği anında görmeli (WebSocket, uzun ömürlü bağlantı).
- **GitHub webhook'ları:** İmzası doğrulanan, tekrar korumalı, transaction içinde işlenen olaylar.
- **Arka plan işleri:** E-posta gönderimi isteği bekletmemeli (kuyruk).
- **Tek geliştirici, 5–6 hafta:** Her satır mülakatta anlatılabilmeli; sihirli soyutlamalar maliyet.
- **Ortak tipler:** Durum, rol ve öncelik gibi değerler hem sunucuda hem arayüzde aynı olmalı.

## Karar

1. **pnpm workspaces monorepo:** `apps/api`, `apps/web`, `packages/shared`.
2. **API: Express 5 + TypeScript + Zod;** veritabanı erişimi **Prisma** (PostgreSQL), oturum ve kuyruk için **Redis**.
3. **Önyüz: Next.js (App Router)**, API'den **ayrı** bir uygulama; Tailwind + shadcn/ui, sunucu durumu için TanStack Query.
4. **Yayın:** Önyüz **Vercel**'de; API + PostgreSQL + Redis bir **VPS**'te Docker Compose ve Caddy (otomatik HTTPS) ile.

## Elenen alternatifler

### NestJS (Express yerine)

Modüller, dependency injection, decorator'lar ve guard'lar hazır geliyor. Ama:

- Bu ölçekte (birkaç düzine uç) getirdiği katmanlar işten çok yapı üretir.
- Akışın çoğu çerçevenin içinde gizli: "Bu istek nereden geçiyor, yetki kontrolü nerede?" sorusuna
  Express'te cevap düz kod (middleware sırası), NestJS'te çerçeve bilgisi.
- Express 5 async hataları kendisi yakalıyor; Zod ile doğrulama ve tek bir hata işleyiciyle
  NestJS'in pipe ve filter'larının bu projede gereken kısmı birkaç dosyada kuruluyor.

### Ayrı repolar (monorepo yerine)

- `packages/shared`'deki sabitler ve tipler (ileride sıralama ve commit mesajı ayrıştırıcı) iki
  tarafta da aynı kalmalı. Ayrı repoda bu ya npm paketi yayınlamak ya da kopyalamak demek.
- Tek PR'da API, arayüz ve paylaşılan kod birlikte değişebiliyor; CI hepsini birlikte test ediyor.
- Turborepo/Nx eklenmedi: üç paket için pnpm'in `-r` komutları yetiyor.

### TypeORM / Drizzle / düz SQL (Prisma yerine)

- **Prisma:** Şema tek dosyada okunur; migration'lar SQL olarak üretilir ve elle düzenlenebilir
  (`rank` kolonuna `COLLATE "C"` böyle eklendi); sorgu sonuçları tipli.
- **Drizzle** daha ince ve SQL'e yakın, güçlü bir aday. Prisma'nın şema dosyası ve migration akışı
  veri modelini anlatmayı kolaylaştırdığı için Prisma seçildi.
- **TypeORM:** Decorator tabanlı entity'ler ve tip güvenliği zayıf sorgular.
- **Düz SQL:** Atomik görev numarası gibi kritik yerlerde zaten ham SQL kullanılabiliyor
  (`$queryRaw`); her yerde elle yazmak tip güvenliğini kaybettirir.

### Next.js API route'ları / tek uygulama (ayrı API yerine)

- Canlı güncelleme için Socket.IO uzun ömürlü bir sunucu süreci ister; Vercel'in serverless
  fonksiyonları bağlantıyı tutamaz.
- Webhook işleme, BullMQ worker'ı ve oturum deposu kalıcı bir Node sürecinde daha doğal.
- Ayrı API, arayüzden bağımsız test edilebiliyor (Supertest) ve sınırı net: arayüz sadece HTTP konuşur.

### Her şey tek sunucuda ya da her şey PaaS'ta (Vercel + VPS yerine)

- **Önyüz Vercel'de:** Next.js'in geliştiricisi; ücretsiz katman, önizleme ortamları, CDN.
- **API VPS'te:** WebSocket ve worker kalıcı süreç istiyor; aylık sabit düşük maliyet;
  Docker Compose ile yereldeki ortamın aynısı.
- Bedeli: VPS'in bakımı (güncelleme, yedek) bizde. İkisi aynı alan adının alt alan adlarında
  (`app.` ve `api.`) olmalı ki oturum çerezi paylaşılabilsin.

## Sonuçlar

- (+) Her katman ayrı anlatılabilir ve test edilebilir; çerçeve sihri az.
- (+) Paylaşılan tipler tek kaynaktan; enum değerlerinin veritabanıyla senkronu testle korunuyor.
- (−) NestJS'in hazır verdiği yapıyı (yetki katmanı, doğrulama, hata formatı) kendimiz kuruyoruz;
  tutarlılık disipline ve testlere bağlı.
- (−) İki ayrı yayın hedefi: CORS, çerez alan adı ve `trust proxy` ayarları doğru yapılmalı (Faz 3).
- (−) Prisma 7'de istemci üretimi (`prisma generate`) ve `prisma.config.ts` ek adımlar getiriyor.
- **Sürüm notu:** TypeScript `~6.0.3`'te tutuluyor; typescript-eslint henüz TS 7'yi desteklemiyor.
  Destek gelince yükseltilecek.

## Güncelleme (2026-12-14)

E-posta bildirimi ve onun için düşünülen kuyruk (BullMQ + ayrı worker) kapsamdan çıkarıldı;
bildirimler sadece uygulama içi, Socket.IO'nun `user:<id>` odası üzerinden. Bağlam'daki
"arka plan işleri" kısıtı artık geçerli değil. Redis yığında kalıyor: oturumlar (connect-redis)
ve hız sınırı sayaçları (rate-limit-redis). Mailpit yerel ortamdan kaldırıldı.
