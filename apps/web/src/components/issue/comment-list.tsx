"use client";

import type { Role } from "@commitpano/shared";
import { hasRole } from "@commitpano/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch } from "@/lib/api";
import {
  canDeleteComment,
  canEditComment,
  commentKeys,
  commentPath,
  useComments,
  type Comment,
} from "@/lib/comments";
import { issuePath } from "@/lib/projects";

const MAX_LENGTH = 10_000;

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("tr-TR", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

// Görevin yorumları: eskiden yeniye liste, ekleme, düzenleme, silme.
export function CommentList({
  issueId,
  meId,
  role,
}: {
  issueId: string;
  meId: string;
  role: Role;
}) {
  const comments = useComments(issueId);

  return (
    <section aria-labelledby="comments-heading" className="flex flex-col gap-3">
      <h3 id="comments-heading" className="text-sm font-medium">
        Yorumlar
      </h3>
      {comments.isError && (
        <p role="alert" className="text-sm text-destructive">
          {comments.error.message}
        </p>
      )}
      {comments.data?.length === 0 && (
        <p className="text-sm text-muted-foreground">Henüz yorum yok.</p>
      )}
      {comments.data && comments.data.length > 0 && (
        <ul className="flex flex-col gap-3">
          {comments.data.map((comment) => (
            <CommentItem
              key={comment.id}
              comment={comment}
              canEdit={canEditComment(comment, meId, role)}
              canDelete={canDeleteComment(comment, meId, role)}
            />
          ))}
        </ul>
      )}
      {hasRole(role, "member") && <NewComment issueId={issueId} />}
    </section>
  );
}

function CommentItem({
  comment,
  canEdit,
  canDelete,
}: {
  comment: Comment;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const queryClient = useQueryClient();
  const listKey = commentKeys.list(comment.issueId);
  const [draft, setDraft] = useState<string | null>(null);

  const edit = useMutation({
    mutationFn: (body: string) =>
      apiFetch<{ comment: Comment }>(commentPath(comment.id), {
        method: "PATCH",
        body: JSON.stringify({ body }),
      }),
    onSuccess: ({ comment: updated }) => {
      queryClient.setQueryData<Comment[]>(listKey, (old) =>
        old?.map((c) => (c.id === updated.id ? updated : c)),
      );
      setDraft(null);
    },
    // Yorum bu arada silinmiş olabilir (404): listeyi tazele, aynı hata tekrar tekrar gelmesin.
    onError: () => void queryClient.invalidateQueries({ queryKey: listKey }),
  });

  const remove = useMutation({
    mutationFn: () =>
      apiFetch<void>(commentPath(comment.id), { method: "DELETE" }),
    onSuccess: () => {
      queryClient.setQueryData<Comment[]>(listKey, (old) =>
        old?.filter((c) => c.id !== comment.id),
      );
    },
    onError: () => void queryClient.invalidateQueries({ queryKey: listKey }),
  });

  function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft === null || draft.trim() === "") return;
    edit.mutate(draft);
  }

  const error = edit.error ?? remove.error;

  return (
    <li className="flex flex-col gap-1 rounded-lg border p-3">
      <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">
          {comment.author.name}
        </span>
        <span>@{comment.author.username}</span>
        <time dateTime={comment.createdAt}>
          {formatDate(comment.createdAt)}
        </time>
        {comment.editedAt && (
          <span title={formatDate(comment.editedAt)}>(düzenlendi)</span>
        )}
      </div>

      {draft === null ? (
        <Markdown>{comment.body}</Markdown>
      ) : (
        <form onSubmit={onSave} className="flex flex-col gap-2">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label="Yorumu düzenle"
            maxLength={MAX_LENGTH}
            disabled={edit.isPending}
          />
          <div className="flex gap-2">
            <Button
              type="submit"
              size="sm"
              disabled={edit.isPending || draft.trim() === ""}
            >
              Kaydet
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setDraft(null);
                edit.reset();
              }}
            >
              Vazgeç
            </Button>
          </div>
        </form>
      )}

      {draft === null && (canEdit || canDelete) && (
        <div className="flex gap-2">
          {canEdit && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setDraft(comment.body)}
            >
              Düzenle
            </Button>
          )}
          {canDelete && (
            <Button
              size="xs"
              variant="ghost"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm("Yorum silinsin mi?")) remove.mutate();
              }}
            >
              Sil
            </Button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error.message}
        </p>
      )}
    </li>
  );
}

function NewComment({ issueId }: { issueId: string }) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");

  const create = useMutation({
    mutationFn: (text: string) =>
      apiFetch<{ comment: Comment }>(`${issuePath(issueId)}/comments`, {
        method: "POST",
        body: JSON.stringify({ body: text }),
      }),
    onSuccess: ({ comment }) => {
      queryClient.setQueryData<Comment[]>(commentKeys.list(issueId), (old) => [
        ...(old ?? []),
        comment,
      ]);
      setBody("");
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (body.trim() === "" || create.isPending) return;
    create.mutate(body);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Yorum yaz (Markdown destekli)"
        aria-label="Yeni yorum"
        maxLength={MAX_LENGTH}
        disabled={create.isPending}
      />
      {create.isError && (
        <p role="alert" className="text-xs text-destructive">
          {create.error.message}
        </p>
      )}
      <Button
        type="submit"
        size="sm"
        className="self-end"
        disabled={create.isPending || body.trim() === ""}
      >
        Yorum yap
      </Button>
    </form>
  );
}
