import { describe, expect, it } from "vitest";
import { safeNextPath } from "./utils";

const origin = "http://localhost:3000";

describe("safeNextPath", () => {
  it.each([
    ["/invite/abc", "/invite/abc"],
    ["/w/1/members?tab=x#y", "/w/1/members?tab=x#y"],
    ["/", "/"],
  ])("iç yolu olduğu gibi döner (%s)", (next, expected) => {
    expect(safeNextPath(next, origin)).toBe(expected);
  });

  it.each([
    ["yok", null],
    ["boş", ""],
    ["tam adres", "https://kotu.site/giris"],
    ["protokolsüz adres", "//kotu.site"],
    ["ters bölü", "/\\kotu.site"],
    ["javascript:", "javascript:alert(1)"],
    ["göreli yol", "invite/abc"],
  ])("başka siteye çıkamaz: %s → /", (_, next) => {
    expect(safeNextPath(next, origin)).toBe("/");
  });
});

// Faz 1 sonu uç durumları: yol normalleştirmesinden sonra "//" ile başlayan sonuç
// tarayıcıda protokolsüz (başka siteye giden) bir adres olur.
describe("safeNextPath after path normalisation", () => {
  it.each([
    ["dot-dot segment", "/..//kotu.site"],
    ["dot segment", "/.//kotu.site"],
    ["encoded dot-dot", "/%2e%2e//kotu.site"],
    ["climb out of a subpath", "/a/..//kotu.site/x"],
  ])("never returns a protocol-relative path: %s", (_, next) => {
    const result = safeNextPath(next, origin);

    expect(result.startsWith("//")).toBe(false);
    expect(new URL(result, origin).origin).toBe(origin);
  });

  it.each([
    ["tab inside the slashes", "/\t/kotu.site"],
    ["newline inside the slashes", "/\n/kotu.site"],
    ["backslash pair", "/\\\\kotu.site"],
    ["triple slash", "///kotu.site"],
  ])("rejects whitespace/backslash tricks: %s → /", (_, next) => {
    expect(safeNextPath(next, origin)).toBe("/");
  });

  it("keeps encoded slashes inside a single path segment", () => {
    const result = safeNextPath("/invite/%2F%2Fkotu.site", origin);

    expect(new URL(result, origin).origin).toBe(origin);
  });
});
