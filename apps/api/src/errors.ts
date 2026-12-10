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

// express.json()'ın fırlattığı hatalar (body-parser, http-errors ile): bozuk JSON,
// büyük gövde, desteklenmeyen charset/encoding, bozuk gzip... İstemci hatalarında
// status 4xx ve expose true olur. `type` önekine bakmak (entity.*) bazılarını kaçırıyordu;
// bozuk gzip hatası hiç `type` taşımıyor. Bedeli: http-errors fırlatan başka bir ara katman
// (bugün yok) 401/403/429 fırlatırsa o da 400 olur; böyle biri eklenirse burası daraltılmalı.
function isClientRequestError(
  err: unknown,
): err is { status: number; expose: true } {
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    typeof err.status === "number" &&
    err.status >= 400 &&
    err.status < 500 &&
    "expose" in err &&
    err.expose === true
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
  } else if (isClientRequestError(err)) {
    // Bozuk JSON, büyük gövde, desteklenmeyen charset/encoding, bozuk gzip; ayrıntıyı (yığın izi) sızdırma.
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
