"use client";

import type { IssueStatus } from "@commitpano/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Input } from "@/components/ui/input";
import { apiFetch } from "@/lib/api";
import { STATUS_LABELS, upsertIssue } from "@/lib/board";
import { projectKeys, projectPath, type Issue } from "@/lib/projects";

// Sütun başında hızlı görev ekleme: başlığı yaz, Enter. Görev o sütunun sonuna eklenir
// (rank'ı sunucu hesaplar).
export function QuickAdd({
  projectId,
  status,
}: {
  projectId: string;
  status: IssueStatus;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");

  const create = useMutation({
    mutationFn: (body: { title: string; status: IssueStatus }) =>
      apiFetch<{ issue: Issue }>(`${projectPath(projectId)}/issues`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: ({ issue }) => {
      // Yanıttaki görev önbelleğe yazılır; listeyi yeniden çekmeye gerek yok.
      queryClient.setQueryData<Issue[]>(projectKeys.issues(projectId), (old) =>
        upsertIssue(old ?? [], issue),
      );
      setTitle("");
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (title.trim() === "" || create.isPending) return;
    create.mutate({ title, status });
  }

  const errorId = `quick-add-${status}-error`;
  return (
    <form onSubmit={onSubmit}>
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="+ Görev ekle"
        aria-label={`${STATUS_LABELS[status]} sütununa görev ekle`}
        aria-invalid={create.isError ? true : undefined}
        aria-describedby={create.isError ? errorId : undefined}
        maxLength={200}
        disabled={create.isPending}
      />
      {create.isError && (
        <p id={errorId} role="alert" className="mt-1 text-xs text-destructive">
          {create.error.message}
        </p>
      )}
    </form>
  );
}
