"use client";

import { hasRole } from "@commitpano/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { FormField } from "@/components/form-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { apiFetch } from "@/lib/api";
import { fieldErrors } from "@/lib/auth";
import { projectKeys, useProjects, type Project } from "@/lib/projects";
import { useWorkspace, workspacePath } from "@/lib/workspaces";

// Çalışma alanı ana sayfası: projeler ve (admin+ için) yeni proje formu.
export default function WorkspacePage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const workspace = useWorkspace(workspaceId);
  const projects = useProjects(workspaceId);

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
    <div className="flex max-w-2xl flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{workspace.data.name}</h1>
        <Link
          href={`/w/${workspaceId}/members`}
          className={buttonVariants({ variant: "outline" })}
        >
          Üyeler
        </Link>
      </div>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-medium">Projeler</h2>
        {projects.isError && (
          <p role="alert" className="text-sm text-destructive">
            {projects.error.message}
          </p>
        )}
        {projects.data?.length === 0 && (
          <p className="text-sm text-muted-foreground">Henüz proje yok.</p>
        )}
        <ul className="flex flex-col gap-1">
          {projects.data?.map((p) => (
            <li key={p.id}>
              <Link
                href={`/w/${workspaceId}/p/${p.id}`}
                className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted"
              >
                <span className="w-14 font-mono text-xs text-muted-foreground">
                  {p.key}
                </span>
                {p.name}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {hasRole(workspace.data.role, "admin") && (
        <NewProjectForm workspaceId={workspaceId} />
      )}
    </div>
  );
}

function NewProjectForm({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [key, setKey] = useState("");

  const create = useMutation({
    mutationFn: (body: { name: string; key: string }) =>
      apiFetch<{ project: Project }>(`${workspacePath(workspaceId)}/projects`, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: async ({ project }) => {
      await queryClient.invalidateQueries({
        queryKey: projectKeys.list(workspaceId),
      });
      router.push(`/w/${workspaceId}/p/${project.id}`);
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    create.mutate({ name, key });
  }

  const errors = fieldErrors(create.error);

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">Yeni proje</h2>
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <FormField
          name="name"
          label="Ad"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          error={errors.name}
        />
        <FormField
          name="key"
          label="Önek (görev anahtarı: WEB-12). Sonradan değiştirilemez."
          value={key}
          // Önek büyük harf; kullanıcı küçük yazsa da çevir (kural API'de).
          onChange={(e) => setKey(e.target.value.toUpperCase())}
          maxLength={5}
          required
          error={errors.key}
        />
        {/* Alan hatası değilse (409 önek alınmış, ağ hatası) genel mesaj. */}
        {create.error && Object.keys(errors).length === 0 && (
          <p role="alert" className="text-sm text-destructive">
            {create.error.message}
          </p>
        )}
        <Button
          type="submit"
          disabled={create.isPending}
          className="self-start"
        >
          {create.isPending ? "Oluşturuluyor…" : "Proje oluştur"}
        </Button>
      </form>
    </section>
  );
}
