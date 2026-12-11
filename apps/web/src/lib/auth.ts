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
