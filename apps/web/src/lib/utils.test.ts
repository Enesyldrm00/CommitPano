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
