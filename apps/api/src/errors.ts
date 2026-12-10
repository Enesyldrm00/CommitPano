import type { ErrorRequestHandler, RequestHandler } from "express";
import { logger } from "./logger.js";

// ROADMAP Bölüm 5'teki tek tip hata kodları.
export type ErrorCode =
  | "VALIDATION_ERROR" // 400
  | "UNAUTHORIZED" // 401
  | "FORBIDDEN" // 403
  | "NOT_FOUND" // 404 (kaynak yok ya da üye değil)
  | "CONFLICT" // 409
  | "GONE" // 410
  | "RATE_LIMITED" // 429
  | "INTERNAL_ERROR"; // 500

export type ErrorDetail = { path: string; message: string };

// Route'lar beklenen hataları bunu fırlatarak bildirir; merkezi işleyici yanıta çevirir.
// Express 5 async handler'dan fırlayan hatayı kendisi error handler'a iletir.
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = "HttpError";
  }
}

// Hiçbir route eşleşmezse.
export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new HttpError(404, "NOT_FOUND", "Kaynak bulunamadı"));
};

// express.json()'ın fırlattığı hatalar bu alanları taşır (body-parser).
function isBodyParserError(
  err: unknown,
): err is { status: number; type: string } {
  return (
    typeof err === "object" &&
    err !== null &&
    "type" in err &&
    typeof err.type === "string" &&
    err.type.startsWith("entity.") &&
    "status" in err &&
    typeof err.status === "number"
  );
}

// Merkezi hata işleyici: Express bunu 4 parametresinden tanır, en sona eklenir.
export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  // Yanıt yazılmaya başlandıysa artık JSON gönderemeyiz; Express'in varsayılan
  // işleyicisi bağlantıyı kapatsın.
  if (res.headersSent) {
    next(err);
    return;
  }

  let httpError: HttpError;

  if (err instanceof HttpError) {
    httpError = err;
  } else if (isBodyParserError(err) && err.status < 500) {
    // Bozuk JSON, çok büyük gövde vb. İstemci hatası; ayrıntıyı (yığın izi) sızdırma.
    httpError = new HttpError(
      400,
      "VALIDATION_ERROR",
      "İstek gövdesi okunamadı",
    );
  } else {
    // Beklenmeyen hata: tamamını logla, istemciye genel mesaj dön.
    (req.log ?? logger).error({ err }, "Beklenmeyen hata");
    httpError = new HttpError(500, "INTERNAL_ERROR", "Sunucu hatası");
  }

  res.status(httpError.status).json({
    error: {
      code: httpError.code,
      message: httpError.message,
      ...(httpError.details && { details: httpError.details }),
    },
  });
};
