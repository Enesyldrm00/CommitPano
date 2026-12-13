import type { Role } from "@commitpano/shared";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, idSegment } from "@/lib/api";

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

// ID kodlanarak eklenir (idSegment): bozuk bir link başka bir API yoluna kaçamaz.
export function workspacePath(id: string): string {
  return `/workspaces/${idSegment(id)}`;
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
