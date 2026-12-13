"use client";

import {
  hasRole,
  ISSUE_PRIORITIES,
  type IssuePriority,
  type Role,
} from "@commitpano/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { CommentList } from "@/components/issue/comment-list";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch } from "@/lib/api";
import { PRIORITY_LABELS, STATUS_LABELS, upsertIssue } from "@/lib/board";
import {
  issueKey,
  issuePath,
  projectKeys,
  type Issue,
  type Label,
  type Project,
} from "@/lib/projects";
import type { Member } from "@/lib/workspaces";

// PATCH /issues/:id'nin kabul ettiği alanlar (status/rank move'un işi).
type IssueUpdate = Partial<
  Pick<Issue, "title" | "description" | "priority" | "assigneeId" | "labelIds">
>;

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30";

// Görev detay paneli: sağdan açılan, URL'deki ?issue=<id> ile bağlı.
// Görev panonun önbelleğinden okunur (ayrı istek yok); değişiklikler PATCH ile gider,
// dönen görev önbelleğe yazılır, pano da aynı anda güncellenir.
export function IssuePanel({
  issue,
  project,
  labels,
  members,
  meId,
  role,
  onClose,
}: {
  issue: Issue | undefined;
  project: Project;
  labels: Label[];
  members: Member[];
  meId: string;
  role: Role;
  onClose: () => void;
}) {
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        {issue ? (
          // key: başka göreve geçilince taslaklar (başlık, açıklama) sıfırlansın.
          <IssueDetails
            key={issue.id}
            issue={issue}
            project={project}
            labels={labels}
            members={members}
            meId={meId}
            role={role}
          />
        ) : (
          <SheetHeader>
            <SheetTitle>Görev bulunamadı</SheetTitle>
            <SheetDescription>
              Silinmiş olabilir ya da bu projeye ait değil.
            </SheetDescription>
          </SheetHeader>
        )}
      </SheetContent>
    </Sheet>
  );
}

function IssueDetails({
  issue,
  project,
  labels,
  members,
  meId,
  role,
}: {
  issue: Issue;
  project: Project;
  labels: Label[];
  members: Member[];
  meId: string;
  role: Role;
}) {
  const queryClient = useQueryClient();
  const canEdit = hasRole(role, "member");

  const update = useMutation({
    mutationFn: (body: IssueUpdate) =>
      apiFetch<{ issue: Issue }>(issuePath(issue.id), {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    onSuccess: ({ issue: updated }) => {
      queryClient.setQueryData<Issue[]>(projectKeys.issues(project.id), (old) =>
        upsertIssue(old ?? [], updated),
      );
    },
  });

  function toggleLabel(labelId: string, checked: boolean) {
    const labelIds = checked
      ? [...issue.labelIds, labelId]
      : issue.labelIds.filter((id) => id !== labelId);
    update.mutate({ labelIds });
  }

  return (
    <div className="flex flex-col gap-6 p-4 pt-10">
      <SheetHeader className="gap-2 p-0">
        <SheetDescription className="font-mono">
          {issueKey(project.key, issue.number)} · {STATUS_LABELS[issue.status]}
        </SheetDescription>
        {/* Diyaloğun adı hep başlık; düzenlenebiliyorsa görünen kısım input. */}
        <SheetTitle className={canEdit ? "sr-only" : "text-lg"}>
          {issue.title}
        </SheetTitle>
        {canEdit && (
          <TitleEditor
            title={issue.title}
            disabled={update.isPending}
            onSave={(title) => update.mutate({ title })}
          />
        )}
      </SheetHeader>

      {update.isError && (
        <p role="alert" className="text-sm text-destructive">
          {update.error.message}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Öncelik
          <select
            className={selectClass}
            value={issue.priority}
            disabled={!canEdit || update.isPending}
            onChange={(e) =>
              update.mutate({ priority: e.target.value as IssuePriority })
            }
          >
            {ISSUE_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          Atanan
          <select
            className={selectClass}
            value={issue.assigneeId ?? ""}
            disabled={!canEdit || update.isPending}
            onChange={(e) =>
              update.mutate({ assigneeId: e.target.value || null })
            }
          >
            <option value="">Atanmamış</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} (@{m.username})
              </option>
            ))}
          </select>
        </label>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-xs text-muted-foreground">
          Etiketler
        </legend>
        {labels.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Bu projede etiket yok.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {labels.map((label) => (
              <label
                key={label.id}
                className="flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs has-disabled:opacity-60"
              >
                <input
                  type="checkbox"
                  checked={issue.labelIds.includes(label.id)}
                  disabled={!canEdit || update.isPending}
                  onChange={(e) => toggleLabel(label.id, e.target.checked)}
                />
                {/* Renk API'de #rrggbb olarak doğrulanıyor. */}
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{ backgroundColor: label.color }}
                />
                {label.name}
              </label>
            ))}
          </div>
        )}
      </fieldset>

      <DescriptionEditor
        description={issue.description}
        canEdit={canEdit}
        pending={update.isPending}
        onSave={(description, done) =>
          update.mutate({ description }, { onSuccess: done })
        }
      />

      <CommentList issueId={issue.id} meId={meId} role={role} />
    </div>
  );
}

// Başlık yerinde düzenlenir: Enter ya da odaktan çıkınca kaydedilir; boşsa eski hâline döner.
function TitleEditor({
  title,
  disabled,
  onSave,
}: {
  title: string;
  disabled: boolean;
  onSave: (title: string) => void;
}) {
  const [value, setValue] = useState(title);
  // Sunucudan yeni başlık gelince (kayıt sonrası) taslak ona eşitlenir.
  const [synced, setSynced] = useState(title);
  if (title !== synced) {
    setSynced(title);
    setValue(title);
  }

  function save() {
    const trimmed = value.trim();
    if (trimmed === "") setValue(title);
    else if (trimmed !== title) onSave(trimmed);
  }

  return (
    <Input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      aria-label="Görev başlığı"
      maxLength={200}
      disabled={disabled}
      className="h-9 text-lg font-medium"
    />
  );
}

// Açıklama: okurken Markdown; düzenlerken "Yaz" / "Önizle" sekmeleri.
function DescriptionEditor({
  description,
  canEdit,
  pending,
  onSave,
}: {
  description: string | null;
  canEdit: boolean;
  pending: boolean;
  onSave: (description: string, done: () => void) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft === null) return;
    onSave(draft, () => {
      setDraft(null);
      setPreview(false);
    });
  }

  return (
    <section
      aria-labelledby="description-heading"
      className="flex flex-col gap-2"
    >
      <div className="flex items-center justify-between">
        <h3 id="description-heading" className="text-sm font-medium">
          Açıklama
        </h3>
        {canEdit && draft === null && (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setDraft(description ?? "")}
          >
            Düzenle
          </Button>
        )}
      </div>

      {draft === null ? (
        description ? (
          <Markdown>{description}</Markdown>
        ) : (
          <p className="text-sm text-muted-foreground">Açıklama yok.</p>
        )
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-2">
          <div className="flex gap-1" role="group" aria-label="Görünüm">
            <Button
              type="button"
              size="xs"
              variant={preview ? "ghost" : "secondary"}
              aria-pressed={!preview}
              onClick={() => setPreview(false)}
            >
              Yaz
            </Button>
            <Button
              type="button"
              size="xs"
              variant={preview ? "secondary" : "ghost"}
              aria-pressed={preview}
              onClick={() => setPreview(true)}
            >
              Önizle
            </Button>
          </div>
          {preview ? (
            <div className="min-h-16 rounded-lg border p-2">
              {draft.trim() ? (
                <Markdown>{draft}</Markdown>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Önizlenecek bir şey yok.
                </p>
              )}
            </div>
          ) : (
            <Textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label="Açıklama (Markdown)"
              maxLength={20_000}
              disabled={pending}
              className="min-h-32"
            />
          )}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              Kaydet
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setDraft(null);
                setPreview(false);
              }}
            >
              Vazgeç
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
