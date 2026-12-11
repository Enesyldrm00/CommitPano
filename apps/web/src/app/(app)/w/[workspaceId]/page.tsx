"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { useWorkspace } from "@/lib/workspaces";

// Çalışma alanı ana sayfası; projeler Faz 2'de buraya gelecek.
export default function WorkspacePage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const workspace = useWorkspace(workspaceId);

  if (workspace.isPending) {
    return <p className="text-sm text-muted-foreground">Yükleniyor…</p>;
  }
  if (workspace.isError) {
    // 404: yok ya da üye değil; API ikisini ayırt etmiyor, biz de etmiyoruz.
    return (
      <p role="alert" className="text-sm text-destructive">
        {workspace.error.message}
      </p>
    );
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <h1 className="text-2xl font-semibold">{workspace.data.name}</h1>
      <p className="text-sm text-muted-foreground">
        Rolün: {workspace.data.role} · Projeler yakında.
      </p>
      <Link
        href={`/w/${workspaceId}/members`}
        className={buttonVariants({ variant: "outline" })}
      >
        Üyeler
      </Link>
    </div>
  );
}
