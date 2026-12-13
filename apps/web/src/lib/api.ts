// API istemcisi: tüm istekler buradan geçer.
// - credentials: "include" → oturum çerezi API'ye (başka alt alan adı) gönderilir.
// - API'nin tek tip hata formatını ({ error: { code, message, details } }) ApiError'a çevirir.

const API_URL = process.env.NEXT_PUBLIC_API_URL;

// Tarayıcının API'ye doğrudan gideceği adresler (fetch değil, sayfa yönlendirmesi):
// GitHub OAuth akışı API'de başlıyor.
export function apiUrl(path: string): string {
  if (!API_URL) throw new Error("NEXT_PUBLIC_API_URL tanımlı değil");
  return `${API_URL}${path}`;
}

// URL'den gelen ID kodlanarak API yoluna eklenir: elle bozulmuş bir link ("..%2F" ya da
// "?" içeren) API'de başka bir yola istek attıramasın.
// "." ve ".." tek başına segment olunca URL'de çözülür (encodeURIComponent onları
// kodlamaz, %2E de aynı sayılır). Onlar geçersiz bir ID'ye çevrilir; API 404 döner.
export function idSegment(id: string): string {
  return id === "." || id === ".." ? "invalid" : encodeURIComponent(id);
}

export type ApiErrorDetail = { path: string; message: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: ApiErrorDetail[],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// Gövde API'nin hata formatında mı? Değilse (ör. proxy'nin HTML 502 sayfası) null.
export function parseErrorBody(
  body: unknown,
): { code: string; message: string; details?: ApiErrorDetail[] } | null {
  if (typeof body !== "object" || body === null || !("error" in body))
    return null;
  const error = body.error;
  if (
    typeof error !== "object" ||
    error === null ||
    !("code" in error) ||
    typeof error.code !== "string" ||
    !("message" in error) ||
    typeof error.message !== "string"
  ) {
    return null;
  }
  const details =
    "details" in error && Array.isArray(error.details)
      ? (error.details as ApiErrorDetail[])
      : undefined;
  return { code: error.code, message: error.message, details };
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  if (!API_URL) throw new Error("NEXT_PUBLIC_API_URL tanımlı değil");

  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers,
      credentials: "include",
    });
  } catch {
    // fetch sadece ağ hatasında (sunucuya ulaşılamadı, CORS reddi) fırlatır.
    throw new ApiError(0, "NETWORK_ERROR", "Sunucuya ulaşılamadı");
  }

  if (response.status === 204) return undefined as T;

  const body: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const parsed = parseErrorBody(body);
    throw parsed
      ? new ApiError(
          response.status,
          parsed.code,
          parsed.message,
          parsed.details,
        )
      : new ApiError(
          response.status,
          "UNKNOWN_ERROR",
          "Beklenmeyen bir hata oluştu",
        );
  }

  return body as T;
}
