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
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}
