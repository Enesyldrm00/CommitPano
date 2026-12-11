# ADR-0002: Oturum yönetimi ve GitHub ile giriş

- **Durum:** Kabul edildi
- **Tarih:** 2026-12-11

## Bağlam

Kullanıcılar e-posta/şifre ya da GitHub hesabıyla giriş yapacak. Mimariyi belirleyen kısıtlar:

- **Önyüz ve API ayrı alt alan adlarında** (`app.<alanadi>` Vercel'de, `api.<alanadi>` VPS'te; ADR-0001).
  Aynı site sayıldıkları için çerez paylaşılabiliyor.
- **Oturum anında kapatılabilmeli:** Çıkış, üyelikten çıkarma ya da hesap silme hemen etkili olmalı.
- **Socket.IO (Faz 3)** aynı oturumu bağlantı anında doğrulayacak.
- **E-posta doğrulaması yok** (kapsam dışı): Bir e-posta adresinin hesabı açan kişiye ait olduğu kanıtlanmıyor.
- Redis zaten yığında (hız sınırı, BullMQ kuyruğu).

## Karar

1. **Sunucu taraflı oturum:** `express-session` + `connect-redis`. Tarayıcıda sadece imzalı, rastgele bir
   oturum kimliği (`cp.sid` çerezi) var; oturumun içeriği (`userId`) Redis'te.
2. **Çerez:** `httpOnly` (JavaScript okuyamaz), `SameSite=Lax` (başka sitelerin POST'larına eklenmez),
   üretimde `Secure` ve `Domain=.<alanadi>`; 7 gün.
3. **Girişte `session.regenerate`, çıkışta `session.destroy`.** Giriş öncesi kimlik girişten sonra geçersiz
   (session fixation); çıkışta oturum Redis'ten silinir, eski çerez hiçbir şey açmaz.
4. **Şifreler argon2id** (`@node-rs/argon2`, OWASP'ın asgari parametreleri). Girişte kullanıcı yoksa da
   sahte bir hash doğrulanır; yanıt süresi kayıtlı e-postaları ele vermez.
5. **GitHub ile giriş:** OAuth web akışı, `state` (oturumda, tek kullanımlık) + PKCE (S256), sadece
   `user:email` izni. GitHub token'ı sadece callback isteğinde kullanılır, saklanmaz.
6. **Otomatik hesap birleştirme yok:** GitHub'ın doğrulanmış birincil e-postası mevcut bir hesapla
   eşleşirse giriş yapılmaz; kullanıcı şifresiyle girip ayarlardan GitHub'ı kendisi bağlar.

## Elenen alternatifler

### JWT (sunucu taraflı oturum yerine)

Token içinde kullanıcı bilgisi taşır, sunucu her istekte imzayı doğrular; depo gerekmez. Ama:

- **Geri alınamaz:** İmzalı token süresi dolana kadar geçerli. Çıkış, şifre değişikliği ya da üyelikten
  çıkarma anında etkili olsun diye bir "kara liste" gerekir; bu da sunucu taraflı bir depo demek, yani
  JWT'nin "durumsuz" avantajı kaybolur.
- **Nerede saklanacak?** `localStorage`'da XSS ile çalınabilir; çerezde saklanırsa zaten oturum çerezi
  gibi davranır, sadece daha büyük ve iptal edilemez.
- Tek API sunucusu ve zaten var olan bir Redis ile durumsuzluğun ölçeklenme avantajı bu projede
  gerçek bir ihtiyaç değil.

### Oturumları PostgreSQL'de tutmak (Redis yerine)

Çalışır ama her istek bir veritabanı sorgusu ve süresi dolan oturumları silen bir temizlik işi ister.
Redis'te anahtarın TTL'i çerezin süresine eşit; süre dolunca Redis kendisi siler. Redis zaten
hız sınırı ve kuyruk için yığında, yeni bir servis eklemiyor.

### GitHub e-postası eşleşince otomatik birleştirme

Kullanıcı için en rahatı. Ama e-posta doğrulaması olmadığı için hesap ele geçirmeye açık:

1. Saldırgan, kurbanın e-postasıyla (`ayse@x.com`) şifreli bir hesap açar. Doğrulama yok, açabilir.
2. Kurban ileride "GitHub ile devam et"e basar. GitHub'daki doğrulanmış e-postası `ayse@x.com`.
3. Otomatik birleştirme kurbanı saldırganın hesabına sokar. Saldırgan şifreyi bildiği için hesabı ve
   kurbanın oraya koyacağı her şeyi görür.

Bağlamayı sadece **iki hesapta da oturum açmış** kişiye izin vermek sahipliği kanıtlıyor.

### Ayrı bir kimlik sağlayıcı (Auth0, Clerk vb.)

Ücretli/harici servis ve mülakatta anlatılacak çekirdek mantığın (oturum, OAuth, hesap bağlama)
dışarıda kalması demek. Projenin amacı bunu anlayarak kurmak.

## Sonuçlar

- (+) Çıkış ve hesap silme anında etkili; Socket.IO aynı oturum deposunu okuyabilecek.
- (+) Tarayıcıda okunabilir bir token yok; XSS olsa bile oturum kimliği çalınamaz (`httpOnly`).
- (−) Her istekte Redis'e bir okuma; Redis kapalıyken oturum gerektiren uçlar çalışmaz (`/healthz` bunu raporluyor).
- (−) Önyüz ile API aynı sitenin alt alan adlarında olmalı; farklı alan adlarında `SameSite=Lax` çerez gitmez.
- (−) Üretimde Caddy arkasında `trust proxy` şart (Faz 3); yoksa `Secure` çerez yazılmaz.
- (−) E-postası eşleşen kullanıcı GitHub ile ilk girişte bir adım fazla yapıyor (şifreyle gir, ayarlardan bağla).
