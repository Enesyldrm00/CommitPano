"use client";

import { hasRole } from "@commitpano/shared";
import { useParams } from "next/navigation";
import { KanbanBoard } from "@/components/board/kanban-board";
import { useIssues, useLabels, useProject } from "@/lib/projects";
import { useMembers, useWorkspace } from "@/lib/workspaces";

// Proje sayfası: Kanban panosu.
export default function ProjectPage() {
  const { workspaceId, projectId } = useParams<{
    workspaceId: string;
    projectId: string;
  }>();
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
    !members.data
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
      />
    </div>
  );
}
