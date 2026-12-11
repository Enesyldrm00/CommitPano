import { describe, expect, it } from "vitest";
import { slugify, workspacePath } from "./workspaces";

// API'nin slug kuralı; öneri her zaman buna uymalı (yeterince uzunsa).
const API_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

describe("slugify", () => {
  it.each([
    ["Acme Yazılım", "acme-yazilim"],
    ["Çağrı Şükrü Ödül", "cagri-sukru-odul"],
    ["İstanbul Ekibi", "istanbul-ekibi"],
    ["  Ön--Yüz  ", "on-yuz"],
    ["Takım #1 (2026)", "takim-1-2026"],
  ])("%s → %s", (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it("40 karakterde keser, sonda tire bırakmaz", () => {
    const slug = slugify(`${"a".repeat(39)} bbb`);

    expect(slug).toBe("a".repeat(39));
    expect(slug).toMatch(API_SLUG);
  });

  it("harf/rakam yoksa boş döner", () => {
    expect(slugify("!!! ???")).toBe("");
  });
});

describe("workspacePath", () => {
  it("normal ID'yi olduğu gibi ekler", () => {
    expect(workspacePath("4b2f-1")).toBe("/workspaces/4b2f-1");
  });

  it("URL'den gelen bozuk ID başka bir yola kaçamaz", () => {
    const path = workspacePath("../auth/logout?x=");

    expect(path).toBe("/workspaces/..%2Fauth%2Flogout%3Fx%3D");
    expect(new URL(path, "http://api").pathname).toBe(path);
  });
});

// Faz 1 sonu uç durumları.
describe("workspacePath edge cases", () => {
  it.each([
    ["dot-dot", ".."],
    ["single dot", "."],
    ["slash", "a/b"],
    ["hash", "x#frag"],
    ["already encoded traversal", "%2e%2e%2fauth"],
  ])("keeps %s inside a single /workspaces/<id> segment", (_, id) => {
    const url = new URL(workspacePath(id), "http://api");

    expect(url.pathname.startsWith("/workspaces/")).toBe(true);
    expect(url.pathname.split("/")).toHaveLength(3);
    // Son parça boş kalırsa istek /workspaces/ (liste) ucuna düşer.
    expect(url.pathname.split("/")[2]).not.toBe("");
    expect(url.search).toBe("");
    expect(url.hash).toBe("");
  });
});

describe("slugify output always passes the API slug rule when long enough", () => {
  it.each(["Ğ-Ü-Ş", "a — b", "ÇOK  BÜYÜK   HARF", `${"ş".repeat(50)}`])(
    "%s",
    (name) => {
      const slug = slugify(name);
      if (slug.length >= 3) expect(slug).toMatch(API_SLUG);
      expect(slug.length).toBeLessThanOrEqual(40);
    },
  );
});
