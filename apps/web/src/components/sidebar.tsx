"use client";

import { FolderKanban, Plus, Users } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useProjects } from "@/lib/projects";
import { cn } from "@/lib/utils";
import { useWorkspaces } from "@/lib/workspaces";

// Çalışma alanı seçici: üyesi olunan çalışma alanları; seçili olanın altında
// üyeler bağlantısı. Seçim URL'de (/w/[workspaceId]): sayfa yenilense de kaybolmaz,
// link paylaşılabilir.
export function Sidebar() {
  const { workspaceId, projectId } = useParams<{
    workspaceId?: string;
    projectId?: string;
  }>();
  const workspaces = useWorkspaces();

  return (
    <aside className="hidden w-60 shrink-0 flex-col gap-1 border-r p-3 text-sm md:flex">
      <p className="px-2 py-1 text-xs font-medium text-muted-foreground">
        Çalışma alanları
      </p>
      {workspaces.isError && (
        <p role="alert" className="px-2 text-destructive">
          Liste yüklenemedi
        </p>
      )}
      {workspaces.data?.map((ws) => {
        const active = ws.id === workspaceId;
        return (
          <div key={ws.id} className="flex flex-col">
            <Link
              href={`/w/${ws.id}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                "truncate rounded-md px-2 py-1.5 hover:bg-muted",
                active && "bg-muted font-medium",
              )}
            >
              {ws.name}
            </Link>
            {active && (
              <>
                <WorkspaceProjects
                  workspaceId={ws.id}
                  activeProjectId={projectId}
                />
                <Link
                  href={`/w/${ws.id}/members`}
                  className="ml-3 flex items-center gap-2 rounded-md px-2 py-1 text-muted-foreground hover:bg-muted"
                >
                  <Users className="size-3.5" /> Üyeler
                </Link>
              </>
            )}
          </div>
        );
      })}
      <Link
        href="/workspaces/new"
        className="mt-2 flex items-center gap-2 rounded-md px-2 py-1.5 text-muted-foreground hover:bg-muted"
      >
        <Plus className="size-3.5" /> Yeni çalışma alanı
      </Link>
    </aside>
  );
}

// Seçili çalışma alanının projeleri. Ayrı bileşen: sorgu sadece seçili alan için çalışsın.
function WorkspaceProjects({
  workspaceId,
  activeProjectId,
}: {
  workspaceId: string;
  activeProjectId: string | undefined;
}) {
  const projects = useProjects(workspaceId);
  return projects.data?.map((p) => (
    <Link
      key={p.id}
      href={`/w/${workspaceId}/p/${p.id}`}
      aria-current={p.id === activeProjectId ? "page" : undefined}
      className={cn(
        "ml-3 flex items-center gap-2 truncate rounded-md px-2 py-1 text-muted-foreground hover:bg-muted",
        p.id === activeProjectId && "bg-muted text-foreground",
      )}
    >
      <FolderKanban className="size-3.5 shrink-0" /> {p.name}
    </Link>
  ));
}
