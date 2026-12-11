import { z } from "zod";
import { HttpError } from "./errors.js";

// Doğrulama mesajları (details[].message) arayüzde gösteriliyor: Türkçe olsun.
z.config(z.locales.tr());

// req.body, req.query ya da req.params'ı şemaya göre doğrular ve tipli sonucu döner.
// Geçersizse 400 VALIDATION_ERROR fırlatır; hangi alanın neden hatalı olduğu details'te.
// Kullanım: const body = parse(createIssueSchema, req.body);
// (Middleware yerine fonksiyon: Express 5'te req.query salt okunur ve dönen değer tipli olur.)
export function parse<T extends z.ZodType>(
  schema: T,
  data: unknown,
): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new HttpError(
      400,
      "VALIDATION_ERROR",
      "Geçersiz istek",
      result.error.issues.map((issue) => ({
        path: issue.path.map(String).join("."),
        message: issue.message,
      })),
    );
  }
  return result.data;
}
