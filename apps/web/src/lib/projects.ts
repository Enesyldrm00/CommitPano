import type { IssuePriority, IssueStatus } from "@commitpano/shared";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, idSegment } from "@/lib/api";
import { workspacePath } from "@/lib/workspaces";

// API'nin döndüğü proje, görev ve etiket (apps/api/src/{projects,issues,labels}.ts).

export type Project = {
  id: string;
  workspaceId: string;
  name: string;
  key: string;
  createdAt: string;
};

export type Issue = {
  id: string;
  projectId: string;
  number: number;
  title: string;
  description: string | null;
  status: IssueStatus;
  priority: IssuePriority;
  assigneeId: string | null;
  rank: string;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  labelIds: string[];
};

export type Label = {
  id: string;
  projectId: string;
  name: string;
  color: string;
};

// Proje listesi çalışma alanının altında: üyelik değişip ["workspaces"] tazelenince o da tazelenir.
export const projectKeys = {
  list: (workspaceId: string) =>
    ["workspaces", workspaceId, "projects"] as const,
  one: (id: string) => ["projects", id] as const,
  issues: (id: string) => ["projects", id, "issues"] as const,
  labels: (id: string) => ["projects", id, "labels"] as const,
};

export function projectPath(id: string): string {
  return `/projects/${idSegment(id)}`;
}

export function issuePath(id: string): string {
  return `/issues/${idSegment(id)}`;
}

// Görev anahtarı: proje öneki + numara (WEB-12). Commit mesajları bunu kullanır.
export function issueKey(projectKey: string, number: number): string {
  return `${projectKey}-${number}`;
}

export function useProjects(workspaceId: string) {
  return useQuery({
    queryKey: projectKeys.list(workspaceId),
    queryFn: () =>
      apiFetch<{ projects: Project[] }>(
        `${workspacePath(workspaceId)}/projects`,
      ).then((res) => res.projects),
    retry: false,
  });
}

export function useProject(id: string) {
  return useQuery({
    queryKey: projectKeys.one(id),
    queryFn: () =>
      apiFetch<{ project: Project }>(projectPath(id)).then(
        (res) => res.project,
      ),
    // 404 = yok ya da üye değil; tekrar denemek sonucu değiştirmez.
    retry: false,
  });
}

export function useIssues(projectId: string) {
  return useQuery({
    queryKey: projectKeys.issues(projectId),
    queryFn: () =>
      apiFetch<{ issues: Issue[] }>(`${projectPath(projectId)}/issues`).then(
        (res) => res.issues,
      ),
    retry: false,
  });
}

export function useLabels(projectId: string) {
  return useQuery({
    queryKey: projectKeys.labels(projectId),
    queryFn: () =>
      apiFetch<{ labels: Label[] }>(`${projectPath(projectId)}/labels`).then(
        (res) => res.labels,
      ),
    retry: false,
  });
}
