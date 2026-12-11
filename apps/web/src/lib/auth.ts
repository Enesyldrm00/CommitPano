import { useQuery } from "@tanstack/react-query";
import { ApiError, apiFetch } from "@/lib/api";

// API'nin döndüğü kullanıcı (publicUserSelect ile aynı alanlar).
export type User = {
  id: string;
  email: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  createdAt: string;
  githubLinked: boolean;
};

export const meQueryKey = ["me"] as const;

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

// Oturumdaki kullanıcı. 401 = oturum yok; tekrar denemenin anlamı yok.
export function useMe() {
  return useQuery({
    queryKey: meQueryKey,
    queryFn: () => apiFetch<{ user: User }>("/me").then((res) => res.user),
    retry: (failureCount, error) => !isUnauthorized(error) && failureCount < 3,
  });
}

// API'nin doğrulama hatasındaki details'i alan adına göre mesaja çevirir;
// form her alanın altında kendi mesajını gösterir. Alan başına ilk mesaj.
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || !error.details) return {};
  const result: Record<string, string> = {};
  for (const detail of error.details) {
    result[detail.path] ??= detail.message;
  }
  return result;
}

// API'nin GitHub akışından dönerken URL'e koyduğu sabit hata kodları → kullanıcı mesajı.
// Bilinmeyen kod (elle yazılmış URL) yok sayılır: URL'deki metin asla ekrana basılmaz.
const GITHUB_ERRORS: Record<string, string> = {
  github_denied: "GitHub erişim izni verilmedi.",
  github_failed: "GitHub ile bağlantı kurulamadı, tekrar dene.",
  github_no_email:
    "GitHub hesabında doğrulanmış birincil e-posta yok; GitHub ayarlarından ekleyip tekrar dene.",
  github_email_exists:
    "Bu e-postayla kayıtlı bir hesap var. Şifrenle giriş yapıp ayarlardan GitHub hesabını bağla.",
  github_already_linked: "Bu GitHub hesabı başka bir kullanıcıya bağlı.",
};

export function githubErrorMessage(code: string | null): string | null {
  if (!code || !Object.hasOwn(GITHUB_ERRORS, code)) return null;
  return GITHUB_ERRORS[code] ?? null;
}
