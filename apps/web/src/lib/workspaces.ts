import type { Role } from "@commitpano/shared";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";

// API'nin döndüğü çalışma alanı; `role` oturumdaki kullanıcının oradaki rolü.
export type Workspace = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  role: Role;
};

export type Member = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  role: Role;
  joinedAt: string;
};

// Hepsi "workspaces" ile başlıyor: üyelikte bir değişiklik olunca
// invalidateQueries({ queryKey: ["workspaces"] }) hepsini birden tazeler.
export const workspaceKeys = {
  all: ["workspaces"] as const,
  one: (id: string) => ["workspaces", id] as const,
  members: (id: string) => ["workspaces", id, "members"] as const,
};

// URL'den gelen ID kodlanarak yola eklenir: elle bozulmuş bir link ("..%2F" ya da
// "?" içeren) API'de başka bir yola istek attıramasın.
// "." ve ".." tek başına segment olunca URL'de çözülür (encodeURIComponent onları
// kodlamaz, %2E de aynı sayılır). Onlar geçersiz bir ID'ye çevrilir; API 404 döner.
export function workspacePath(id: string): string {
  const segment =
    id === "." || id === ".." ? "invalid" : encodeURIComponent(id);
  return `/workspaces/${segment}`;
}

export function useWorkspaces() {
  return useQuery({
    queryKey: workspaceKeys.all,
    queryFn: () =>
      apiFetch<{ workspaces: Workspace[] }>("/workspaces").then(
        (res) => res.workspaces,
      ),
  });
}

export function useWorkspace(id: string) {
  return useQuery({
    queryKey: workspaceKeys.one(id),
    queryFn: () =>
      apiFetch<{ workspace: Workspace }>(workspacePath(id)).then(
        (res) => res.workspace,
      ),
    // 404 = yok ya da üye değil; tekrar denemek sonucu değiştirmez.
    retry: false,
  });
}

export function useMembers(id: string) {
  return useQuery({
    queryKey: workspaceKeys.members(id),
    queryFn: () =>
      apiFetch<{ members: Member[] }>(`${workspacePath(id)}/members`).then(
        (res) => res.members,
      ),
    retry: false,
  });
}

// Addan kısa ad önerisi (API'nin kuralı: küçük harf, rakam, tek tire, 3–40).
// Kullanıcı değiştirebilir; asıl doğrulama API'de.
const TR_MAP: Record<string, string> = {
  ç: "c",
  ğ: "g",
  ı: "i",
  ö: "o",
  ş: "s",
  ü: "u",
};

export function slugify(name: string): string {
  return name
    .toLocaleLowerCase("tr")
    .replace(/[çğıöşü]/g, (ch) => TR_MAP[ch] ?? "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}
