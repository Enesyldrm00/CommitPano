export { cn } from "cn";

// FormData'dan metin alanı: get() dosya (File) ya da null da dönebilir.
export function formText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

// Girişten sonra dönülecek yol (?next=). Sadece bu sitenin içindeki bir yol kabul
// edilir; yoksa saldırgan "?next=https://kotu.site" ya da "?next=//kotu.site" ile
// kullanıcıyı girişten hemen sonra başka siteye yönlendirebilirdi (open redirect).
export function safeNextPath(next: string | null, origin: string): string {
  if (!next?.startsWith("/")) return "/";
  try {
    const url = new URL(next, origin);
    if (url.origin !== origin) return "/";
    // "/..//kotu.site" aynı origin'de çözülür ama pathname "//kotu.site" olur;
    // tarayıcı bunu protokolsüz adres sayıp başka siteye gider.
    // "/\\" kontrolü savunma amaçlı: http(s)'de URL zaten \'yi /'ye çeviriyor.
    if (url.pathname.startsWith("//") || url.pathname.startsWith("/\\"))
      return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}
