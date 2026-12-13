# ADR-0003: Kanban sıralaması (fractional indexing)

- **Durum:** Kabul edildi
- **Tarih:** 2026-12-13

## Bağlam

Panoda her sütunun kartları kullanıcının belirlediği bir sırada duruyor ve kartlar sürükle-bırakla
sütun içinde ya da sütunlar arasında taşınıyor. Kısıtlar:

- **Sık yazma:** Her sürükleme bir yazma. Taşıma ucuz olmalı, başka kartları etkilememeli.
- **Eşzamanlılık:** Aynı panoda birden çok kişi çalışıyor (Faz 3'te canlı güncelleme). İki kişinin farklı
  kartları taşıması birbirini bozmamalı; yayınlanan olay tek bir kartı anlatabilmeli.
- **İki yerde sıralama:** Sunucu sırayı veritabanından (`ORDER BY`), istemci iyimser güncellemede
  JavaScript'te kuruyor. İkisi aynı sırayı vermeli; yoksa kartlar sayfa yenilenince yer değiştirir.

## Karar

1. **Her kartın bir sıra anahtarı var:** `issues.rank`, metin. Sütun `(status, rank)` ile sıralanır;
   `(project_id, status, rank)` index'i tam bu sorgu için.
2. **Taşımada yeni anahtar iki komşunun arasından üretilir:** `keyBetween(a, b)` (`packages/shared/src/ranking`),
   `a < sonuç < b`, null = sütunun ucu. Sadece taşınan kartın satırı güncellenir.
3. **Anahtar base62 basamaklı bir kesir:** `0-9A-Za-z`, "0," dan sonraki basamaklar gibi okunur (`"V"` ≈ 0,5).
   Alfabe ASCII sırasında; JavaScript'in `<`'ü (karakter kodu karşılaştırması) basamak değeri sırasını verir.
   `0` ile biten anahtar yasak (`"a"` ile `"a0"` aynı sayı, aralarına bir şey sığmaz).
4. **Kolon `COLLATE "C"`:** PostgreSQL de bayt sırasıyla karşılaştırır. Prisma şemasında collation
   yazılamadığı için migration SQL'i elle düzenlendi; kolonun collation'ı testle doğrulanıyor.
5. **Rank'ı sunucu hesaplar:** İstemci `POST /issues/:id/move`'a sadece hedef sütunu ve komşuların ID'lerini
   (`afterId`, `beforeId`) gönderir. Sunucu komşuların aynı proje ve sütunda, bitişik ve doğru sırada olduğunu
   doğrular; değilse 400 (geçersiz) ya da 409 (pano eski).
6. **Proje satırı kilidi:** Görev oluşturma (numara sayacının `UPDATE`'i) ve taşıma (`SELECT ... FOR NO KEY UPDATE`)
   aynı satırı kilitler. Aynı projedeki yazmalar sıraya girer; komşuların rank'ları okunduktan sonra
   değişemez, iki kart aynı rank'ı alamaz.

7. **Eski pano 409 alır (ROADMAP'e ek):** Komşular arasında (taşınan kart hariç) başka kart varsa istemcinin
   panosu eskidir; o aralıkta üretilen rank o kartla çakışabilirdi. İstemci 409'da (ve her hatada) listeyi
   yeniden çeker. Faz 3'teki "aynı kartı iki kişi taşırsa son yazan kazanır" kuralıyla çelişmez: taşınan
   kartın kendisi sayılmaz, ikinci taşıma da geçerli komşularla gelirse kabul edilir.

## Elenen alternatifler

### Tam sayı pozisyon + yeniden numaralama

`position` 0, 1, 2…; araya ekleyince arkadaki her kartın pozisyonu bir artar.

- Bir taşıma sütundaki N satırı günceller; uzun sütunda pahalı ve kilit süresi uzun.
- Eşzamanlı iki taşıma aynı satırlara dokunur; biri diğerini ezebilir ya da kilitlenme (deadlock) riski.
- Canlı güncellemede "bir kart taşındı" olayı yetmez, bütün sütunun yeni pozisyonları yayınlanmalı.

Aralıklı tam sayılar (10, 20, 30…) yeniden numaralamayı geciktirir ama ortadan kaldırmaz; aralık bitince
yine toplu güncelleme gerekir.

### Bağlı liste (`prev_id` / `next_id`)

Taşıma sabit sayıda satıra dokunur (kart ve iki komşusunun bağları). Ama:

- Sıralı okumak için listeyi baştan sona izlemek gerekir: `ORDER BY` ile tek sorgu olmaz, özyinelemeli
  sorgu ya da uygulamada sıralama gerekir.
- Bir taşıma üç satırı (eski komşular, yeni komşular, kart) tutarlı güncellemeli; yarım kalan bir yazma
  listeyi koparır ya da döngü oluşturur. Bozulmayı fark etmek ve onarmak zor.

### Ondalık sayı (`double`)

Fractional indexing'in sayısal hâli: `(a + b) / 2`. Basit ama `double` 52 bit hassasiyetli; aynı noktaya
yaklaşık 50 eklemeden sonra iki komşunun ortası bunlardan birine eşit çıkar ve sıra bozulur.
String anahtarın uzunluk sınırı yok.

## Sonuçlar

- **Anahtar uzaması:** Aynı noktaya art arda eklemede boşluk 62 → 31 → 15 → 7 → 3 → 1 diye daralır,
  her ~5 eklemede anahtar bir karakter uzar (1000 eklemede ≤ 201 karakter, testli). Sona eklemede
  (en sık durum: yeni görev, `done` sütunu) ortaya değil bir sonraki basamağa geçilir; ~61 eklemede
  bir karakter (1000 eklemede ~17).
  B-tree index'in satır sınırı ~2,7 KB; aynı noktaya ~13 bin ekleme gerekir. Gerekirse bir sütunun
  anahtarlarını eşit aralıklarla yeniden üreten bir bakım işi eklenebilir (şimdilik yok).
- **Doğruluk testleri:** `keyBetween` birim testleri (baş/son/ara, 1000 ekleme, rastgele 2000 ekleme,
  hatalı girdi); JS `sort()` ile `ORDER BY rank`'in aynı sırayı verdiği ve dil kurallı bir collation'da
  (`und-x-icu`) ayrıştığı entegrasyon testi; move ucunda paralel taşıma ve oluşturma testleri.
- **İstemci sırası sunucuyla aynı:** Web, önbellekteki görevleri aynı kuralla (`status`, sonra `rank <`)
  sıralıyor; sunucunun döndüğü rank önbelleğe yazılınca pano yeniden kuruluyor.
