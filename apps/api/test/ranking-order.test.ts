import { keyBetween, RANK_ALPHABET } from "@commitpano/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/db.js";

// Sıralama tutarlılığı (ROADMAP Faz 2): keyBetween'in ürettiği ve rastgele anahtarlar
// JavaScript'te `<` ile ve PostgreSQL'de ORDER BY rank ile aynı sıraya dizilmeli.
// İstemci panoyu JS'te sıralıyor, sunucu veritabanından okuyor: iki sıra ayrışırsa
// kartlar sayfa yenilenince yer değiştirir.

// Tekrarlanabilir "rastgele" (Math.random değil): hata çıkarsa aynı girdiyle tekrar üretilir.
function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

// Geçerli ama keyBetween'den gelmeyen anahtarlar: 1–8 karakter, "0" ile bitmez.
// Büyük/küçük harf ve rakam karışık; dil kurallı sıralamanın şaşırdığı durumlar bunlar.
function randomKey(random: () => number): string {
  const length = 1 + Math.floor(random() * 8);
  let key = "";
  for (let i = 0; i < length; i++) {
    key += RANK_ALPHABET.charAt(Math.floor(random() * RANK_ALPHABET.length));
  }
  return key.endsWith("0") ? key.slice(0, -1) + "1" : key;
}

// keyBetween ile rastgele konumlara ekleme: panoda gerçekten oluşan anahtarlar.
function generatedKeys(random: () => number, count: number): string[] {
  const keys: string[] = [];
  for (let i = 0; i < count; i++) {
    const pos = Math.floor(random() * (keys.length + 1));
    keys.splice(pos, 0, keyBetween(keys[pos - 1] ?? null, keys[pos] ?? null));
  }
  return keys;
}

// JS'in varsayılan sort'u UTF-16 kod birimi sırası, yani `<` ile aynı.
const jsSorted = (keys: string[]) => [...keys].sort();

let projectId: string;

beforeEach(async () => {
  const user = await prisma.user.create({
    data: { email: "a@example.com", name: "A", username: "a" },
  });
  const workspace = await prisma.workspace.create({
    data: { name: "Acme", slug: "acme" },
  });
  const project = await prisma.project.create({
    data: { workspaceId: workspace.id, name: "Web", key: "WEB" },
  });
  projectId = project.id;

  const random = seededRandom(2026);
  const keys = [
    ...generatedKeys(random, 300),
    ...Array.from({ length: 300 }, () => randomKey(random)),
  ];
  // Rastgele anahtarlar çakışabilir; aynı sütunda aynı rank olmaz, tekilleştir.
  await prisma.issue.createMany({
    data: [...new Set(keys)].map((rank, i) => ({
      projectId,
      number: i + 1,
      title: `G${i}`,
      rank,
      createdById: user.id,
    })),
  });
});

async function ranksFromDb(collation: "default" | "icu"): Promise<string[]> {
  const rows =
    collation === "default"
      ? await prisma.$queryRaw<{ rank: string }[]>`
          SELECT rank FROM issues WHERE project_id = ${projectId}::uuid ORDER BY rank`
      : await prisma.$queryRaw<{ rank: string }[]>`
          SELECT rank FROM issues WHERE project_id = ${projectId}::uuid
          ORDER BY rank COLLATE "und-x-icu"`;
  return rows.map((r) => r.rank);
}

describe("sıralama tutarlılığı: JS < ile PostgreSQL ORDER BY rank", () => {
  it("kolonun kendi collation'ı (C) ile aynı sıra", async () => {
    const fromDb = await ranksFromDb("default");

    expect(fromDb.length).toBeGreaterThan(500);
    expect(fromDb).toEqual(jsSorted(fromDb));
  });

  it("Prisma'nın orderBy'ı da aynı sırayı verir (API bunu kullanıyor)", async () => {
    const issues = await prisma.issue.findMany({
      where: { projectId },
      orderBy: { rank: "asc" },
      select: { rank: true },
    });
    const ranks = issues.map((i) => i.rank);

    expect(ranks).toEqual(jsSorted(ranks));
  });

  // Not: "und-x-icu" PostgreSQL ICU desteğiyle derlendiyse var (resmî Docker imajında ve CI'daki
  // postgres servisinde var). Yoksa bu test "collation does not exist" hatasıyla kırılır.
  // Kanıtın öbür yarısı: COLLATE "C" olmasaydı ne olurdu? Dil kurallı sıralama
  // büyük/küçük harfi harmanlar ("a" < "B"), JS ise kod sırasına bakar ("B" < "a").
  it('dil kurallı collation (ICU) ile sıra ayrışır, yani COLLATE "C" gerçekten gerekli', async () => {
    const fromDb = await ranksFromDb("icu");

    expect(fromDb).not.toEqual(jsSorted(fromDb));
  });
});
