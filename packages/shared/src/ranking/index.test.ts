import { describe, expect, it } from "vitest";
import { keyBetween, RANK_ALPHABET } from "./index.ts";

// Tekrarlanabilir "rastgele": test her çalıştığında aynı girdileri üretsin (Math.random değil).
function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

// Aynı noktaya art arda eklemede en kötü durum: boşluk 62 → 31 → 15 → 7 → 3 → 1 diye
// daralır, her 5 eklemede bir basamak uzar. 1000 eklemede en fazla ~201 karakter.
const MAX_LEN_AFTER_1000 = 1000 / 5 + 1;

function expectStrictlySorted(keys: string[]) {
  for (let i = 1; i < keys.length; i++) {
    expect(keys[i - 1]! < keys[i]!, `${keys[i - 1]} < ${keys[i]}`).toBe(true);
  }
}

describe("keyBetween: temel durumlar", () => {
  it("boş liste → ortadaki basamak", () => {
    expect(keyBetween(null, null)).toBe("V");
  });

  it.each([
    ["sona ekleme: bir sonraki basamak", "V", null, "W"],
    ["başa ekleme", null, "V", "F"],
    ["arada yer var", "A", "C", "B"],
    ["ardışık basamaklar → bir basamak aşağı", "a", "b", "aV"],
    ["kısa ile uzun arası", "a", "a1", "a0V"],
    ["b, a'dan uzun ve aynı önekli", "aV", "aW", "aVV"],
    ["en küçük anahtarın önü", null, "1", "0V"],
    ["en büyük basamağın arkası", "z", null, "z1"],
  ])("%s: keyBetween(%j, %j) = %j", (_, a, b, expected) => {
    const key = keyBetween(a, b);

    expect(key).toBe(expected);
    if (a !== null) expect(a < key).toBe(true);
    if (b !== null) expect(key < b).toBe(true);
  });
});

describe("keyBetween: art arda ekleme", () => {
  it("sona 1000 ekleme: sıra korunur, anahtar makul uzunlukta", () => {
    const keys = [keyBetween(null, null)];
    for (let i = 0; i < 1000; i++) keys.push(keyBetween(keys.at(-1)!, null));

    expectStrictlySorted(keys);
    // Sona eklemede her ~61 eklemede bir basamak: 1000 eklemede ~17 karakter.
    expect(keys.at(-1)!.length).toBeLessThanOrEqual(20);
  });

  it("başa 1000 ekleme: sıra korunur", () => {
    const keys = [keyBetween(null, null)];
    for (let i = 0; i < 1000; i++) keys.unshift(keyBetween(null, keys[0]!));

    expectStrictlySorted(keys);
    expect(keys[0]!.length).toBeLessThanOrEqual(MAX_LEN_AFTER_1000);
  });

  it("aynı noktaya 1000 ekleme (hep a'nın hemen arkasına): sıra korunur", () => {
    const a = keyBetween(null, null);
    let b = keyBetween(a, null);
    const inserted: string[] = [];
    for (let i = 0; i < 1000; i++) {
      b = keyBetween(a, b);
      inserted.unshift(b);
    }

    expectStrictlySorted([a, ...inserted]);
    expect(new Set(inserted).size).toBe(1000);
    expect(inserted[0]!.length).toBeLessThanOrEqual(MAX_LEN_AFTER_1000);
  });

  it("aynı noktaya 1000 ekleme (hep b'nin hemen önüne): sıra korunur", () => {
    const b = keyBetween(null, null);
    let a = keyBetween(null, b);
    const inserted: string[] = [];
    for (let i = 0; i < 1000; i++) {
      a = keyBetween(a, b);
      inserted.push(a);
    }

    expectStrictlySorted([...inserted, b]);
    expect(inserted.at(-1)!.length).toBeLessThanOrEqual(MAX_LEN_AFTER_1000);
  });

  it("rastgele konumlara 2000 ekleme: liste hep sıralı, tekrar yok", () => {
    const random = seededRandom(42);
    const keys: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const pos = Math.floor(random() * (keys.length + 1));
      const key = keyBetween(keys[pos - 1] ?? null, keys[pos] ?? null);
      keys.splice(pos, 0, key);
    }

    expectStrictlySorted(keys);
  });

  it("üretilen anahtarlar hep geçerli: yalnız alfabe, '0' ile bitmez", () => {
    const random = seededRandom(7);
    const keys: string[] = [];
    for (let i = 0; i < 500; i++) {
      const pos = Math.floor(random() * (keys.length + 1));
      keys.splice(pos, 0, keyBetween(keys[pos - 1] ?? null, keys[pos] ?? null));
    }

    for (const key of keys) {
      expect([...key].every((c) => RANK_ALPHABET.includes(c))).toBe(true);
      expect(key.endsWith("0")).toBe(false);
    }
  });
});

describe("keyBetween: hatalı girdi", () => {
  it.each([
    ["eşit", "V", "V"],
    ["ters", "k", "V"],
    ["b, a'nın öneki", "aV", "a"],
  ])("a >= b (%s) hata", (_, a, b) => {
    expect(() => keyBetween(a, b)).toThrow();
  });

  it.each([
    ["tire", "a-b"],
    ["Türkçe karakter", "ç"],
    ["boşluk", "a b"],
    ["boş string", ""],
    ["'0' ile biten", "a0"],
    ["sadece '0'", "0"],
  ])("geçersiz anahtar (%s) hem a hem b olarak hata", (_, bad) => {
    expect(() => keyBetween(bad, null)).toThrow(/Geçersiz sıra anahtarı/);
    expect(() => keyBetween(null, bad)).toThrow(/Geçersiz sıra anahtarı/);
  });
});
