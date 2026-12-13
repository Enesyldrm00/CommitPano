import { hasRole, type Role } from "@commitpano/shared";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, idSegment } from "@/lib/api";
import { issuePath } from "@/lib/projects";

// API'nin döndüğü yorum (apps/api/src/comments.ts).
export type Comment = {
  id: string;
  issueId: string;
  body: string;
  createdAt: string;
  editedAt: string | null;
  author: {
    id: string;
    name: string;
    username: string;
    avatarUrl: string | null;
  };
};

export const commentKeys = {
  list: (issueId: string) => ["issues", issueId, "comments"] as const,
};

export function commentPath(id: string): string {
  return `/comments/${idSegment(id)}`;
}

export function useComments(issueId: string) {
  return useQuery({
    queryKey: commentKeys.list(issueId),
    queryFn: () =>
      apiFetch<{ comments: Comment[] }>(`${issuePath(issueId)}/comments`).then(
        (res) => res.comments,
      ),
    retry: false,
  });
}

// API'deki kuralların aynısı (Bölüm 6); buton gösterip göstermemek için. Asıl kontrol API'de.
// Düzenleme: sadece yazan, o da en az member ise.
export function canEditComment(
  comment: Comment,
  meId: string,
  role: Role,
): boolean {
  return comment.author.id === meId && hasRole(role, "member");
}

// Silme: member olan yazar ya da admin+.
export function canDeleteComment(
  comment: Comment,
  meId: string,
  role: Role,
): boolean {
  return canEditComment(comment, meId, role) || hasRole(role, "admin");
}
