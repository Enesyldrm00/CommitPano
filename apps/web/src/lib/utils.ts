export { cn } from "cn";

// FormData'dan metin alanı: get() dosya (File) ya da null da dönebilir.
export function formText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}
