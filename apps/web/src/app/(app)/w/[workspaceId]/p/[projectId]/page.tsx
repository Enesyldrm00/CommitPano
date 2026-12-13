"use client";

import { hasRole } from "@commitpano/shared";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { KanbanBoard } from "@/components/board/kanban-board";
import { IssuePanel } from "@/components/issue/issue-panel";
import { useMe } from "@/lib/auth";
import { useIssues, useLabels, useProject } from "@/lib/projects";
import { useMembers, useWorkspace } from "@/lib/workspaces";

// Proje sayfası: Kanban panosu. ?issue=<id> varsa görev detay paneli de açık:
// link paylaşılabilir, geri tuşu paneli kapatır.
// useSearchParams: layout'taki <Suspense> sınırının içinde.
export default function ProjectPage() {
  const { workspaceId, projectId } = useParams<{
    workspaceId: string;
    projectId: string;
  }>();
  const router = useRouter();
  const openIssueId = useSearchParams().get("issue");
  const basePath = `/w/${encodeURIComponent(workspaceId)}/p/${encodeURIComponent(projectId)}`;
  const me = useMe();
  const workspace = useWorkspace(workspaceId);
  const project = useProject(projectId);
  const issues = useIssues(projectId);
  const labels = useLabels(projectId);
  const members = useMembers(workspaceId);

  // Proje 404 ise (yok ya da üye değil) diğer isteklerin de anlamı yok; ilk hatayı göster.
  const failed = [workspace, project, issues, labels, members].find(
    (q) => q.isError,
  );
  if (failed?.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {failed.error.message}
      </p>
    );
  }
  if (
    !workspace.data ||
    !project.data ||
    !issues.data ||
    !labels.data ||
    !members.data ||
    !me.data
  ) {
    return <p className="text-sm text-muted-foreground">Yükleniyor…</p>;
  }

  // URL'deki çalışma alanı projeninki değilse (elle değiştirilmiş link) rol ve üye listesi
  // yanlış alandan gelirdi; API'nin "yok ya da üye değil" yanıtıyla aynı mesaj.
  if (project.data.workspaceId !== workspaceId) {
    return (
      <p role="alert" className="text-sm text-destructive">
        Kaynak bulunamadı
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">
        {project.data.name}{" "}
        <span className="font-mono text-base text-muted-foreground">
          {project.data.key}
        </span>
      </h1>
      <KanbanBoard
        project={project.data}
        issues={issues.data}
        labels={labels.data}
        members={members.data}
        // Viewer panoyu görür ama kart taşıyamaz, görev ekleyemez (API de 403 döner).
        canEdit={hasRole(workspace.data.role, "member")}
        onOpenIssue={(id) =>
          router.push(`${basePath}?issue=${encodeURIComponent(id)}`, {
            scroll: false,
          })
        }
      />
      {openIssueId && (
        <IssuePanel
          issue={issues.data.find((i) => i.id === openIssueId)}
          project={project.data}
          labels={labels.data}
          members={members.data}
          meId={me.data.id}
          role={workspace.data.role}
          onClose={() => router.push(basePath, { scroll: false })}
        />
      )}
    </div>
  );
}
