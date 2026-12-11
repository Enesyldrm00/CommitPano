import { describe, expect, it } from "vitest";
import { ApiError, apiUrl } from "./api";
import { fieldErrors, githubErrorMessage, isUnauthorized } from "./auth";
import { formText } from "./utils";

describe("fieldErrors", () => {
  it("details'i alan adına göre mesaja çevirir", () => {
    const error = new ApiError(400, "VALIDATION_ERROR", "Geçersiz istek", [
      { path: "email", message: "Geçersiz e-posta adresi" },
      { path: "password", message: "Çok küçük" },
    ]);

    expect(fieldErrors(error)).toEqual({
      email: "Geçersiz e-posta adresi",
      password: "Çok küçük",
    });
  });

  it("aynı alanda birden çok hata varsa ilkini alır", () => {
    const error = new ApiError(400, "VALIDATION_ERROR", "x", [
      { path: "email", message: "ilk" },
      { path: "email", message: "ikinci" },
    ]);

    expect(fieldErrors(error)).toEqual({ email: "ilk" });
  });

  it.each([
    ["details'siz ApiError (409)", new ApiError(409, "CONFLICT", "Kayıtlı")],
    ["ağ hatası", new ApiError(0, "NETWORK_ERROR", "Ulaşılamadı")],
    ["sıradan Error", new Error("x")],
    ["null (hata yok)", null],
  ])("%s → boş nesne (genel mesaj gösterilir)", (_case, error) => {
    expect(fieldErrors(error)).toEqual({});
  });
});

describe("isUnauthorized", () => {
  it("sadece 401 ApiError için true", () => {
    expect(isUnauthorized(new ApiError(401, "UNAUTHORIZED", "x"))).toBe(true);
    expect(isUnauthorized(new ApiError(403, "FORBIDDEN", "x"))).toBe(false);
    expect(isUnauthorized(new ApiError(0, "NETWORK_ERROR", "x"))).toBe(false);
    expect(isUnauthorized(new Error("401"))).toBe(false);
    expect(isUnauthorized(null)).toBe(false);
  });
});

describe("formText", () => {
  it("metin alanını döner, olmayan alan ve dosya için boş string", () => {
    const form = new FormData();
    form.set("email", "ayse@example.com");
    form.set("avatar", new Blob(["x"]), "a.png");

    expect(formText(form, "email")).toBe("ayse@example.com");
    expect(formText(form, "yok")).toBe("");
    expect(formText(form, "avatar")).toBe("");
  });
});

describe("githubErrorMessage", () => {
  it.each([
    "github_denied",
    "github_failed",
    "github_no_email",
    "github_email_exists",
    "github_already_linked",
  ])("%s için mesaj döner", (code) => {
    expect(githubErrorMessage(code)).toEqual(expect.any(String));
  });

  // URL'e elle yazılan metin ekrana basılmasın (sahte mesaj gösterme / phishing).
  it.each([
    null,
    "",
    "<script>alert(1)</script>",
    "Şifreni şu adrese gönder",
    "toString",
    "__proto__",
  ])("bilinmeyen kod %j → null", (code) => {
    expect(githubErrorMessage(code)).toBeNull();
  });
});

describe("apiUrl", () => {
  it("API adresinin önüne ekler", () => {
    expect(apiUrl("/auth/github")).toBe("http://api.test/auth/github");
  });
});
