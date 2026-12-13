// Kanban sıralaması için fractional indexing (ROADMAP Faz 2, ADR-0003).
// Her kartın `rank`'ı bir string; iki kartın arasına taşımak, aralarında kalan yeni bir
// string üretmek demek. Sadece taşınan kartın satırı güncellenir.
//
// Anahtarı "0," dan sonraki base62 basamakları gibi düşün: "V" ≈ 31/62 ≈ 0,5.
// Basamak sırası ASCII sırasıyla aynı (0-9 < A-Z < a-z): JavaScript'in `<`'ü ve
// PostgreSQL'in COLLATE "C"'si anahtarları aynı sıraya dizer.

export const RANK_ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = RANK_ALPHABET.length; // 62

// Boş olmayan, sadece base62 ve "0" ile bitmeyen. "0" ile biten anahtar yasak:
// "a" ile "a0" arasına hiçbir string sığmaz ("a" < "a0" ama ikisi aynı sayı).
const VALID_KEY = /^[0-9A-Za-z]*[1-9A-Za-z]$/;

function assertValidKey(key: string): void {
  if (!VALID_KEY.test(key)) {
    throw new Error(`Geçersiz sıra anahtarı: ${JSON.stringify(key)}`);
  }
}

// a < sonuç < b olan bir anahtar döner. null = liste ucu: a null ise başa,
// b null ise sona, ikisi de null ise boş listeye ekleniyor.
export function keyBetween(a: string | null, b: string | null): string {
  if (a !== null) assertValidKey(a);
  if (b !== null) assertValidKey(b);
  if (a !== null && b !== null && a >= b) {
    throw new Error(
      `Sıra anahtarları sırasız: ${JSON.stringify(a)} >= ${JSON.stringify(b)}`,
    );
  }

  let prefix = "";
  // b üst sınır olmaya devam ediyor mu? Öneke b'nin basamağından küçük bir basamak
  // yazdığımız anda sonuç zaten b'den küçük; sonraki basamaklarda b'yi "sonsuz" sayarız.
  let boundedByB = b !== null;

  for (let i = 0; ; i++) {
    // a'nın basamağı; a bittiyse (ya da null) 0: "a" ile "a000..." aynı sayı.
    const da =
      a !== null && i < a.length ? RANK_ALPHABET.indexOf(a.charAt(i)) : 0;
    // b'nin basamağı; b sınırlamıyorsa 62, yani alfabenin bir ötesi (sonsuz).
    // b sınırlarken b'nin bitmesi imkânsız: o zaman b, a'nın öneki olurdu (a >= b).
    const db = boundedByB ? RANK_ALPHABET.indexOf(b!.charAt(i)) : BASE;

    // Arada en az bir basamak boşluk var: bir basamak seç, bitti.
    // Sona ekleme (a var, b yok) en sık durum (yeni görev, done sütunu): ortaya değil
    // bir sonraki basamağa geç, anahtar ~5 yerine ~61 eklemede bir uzasın.
    // Diğer durumlarda orta: iki yana da eşit yer kalsın.
    // Seçilen basamak en az da + 1 ≥ 1, yani sonuç asla "0" ile bitmez.
    if (db - da > 1) {
      const digit =
        a !== null && b === null ? da + 1 : Math.floor((da + db) / 2);
      return prefix + RANK_ALPHABET.charAt(digit);
    }

    // Yer yok (aynı ya da ardışık basamaklar): a'nın basamağını yaz, bir basamak aşağı in.
    prefix += RANK_ALPHABET.charAt(da);
    if (db > da) boundedByB = false;
  }
}
