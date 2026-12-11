"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { fieldErrors } from "@/lib/auth";
import { slugify, workspaceKeys, type Workspace } from "@/lib/workspaces";

export default function NewWorkspacePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  // Kullanıcı kısa adı elle değiştirdiyse addan türetmeyi bırak.
  const [slugEdited, setSlugEdited] = useState(false);

  const create = useMutation({
    mutationFn: (body: { name: string; slug: string }) =>
      apiFetch<{ workspace: Workspace }>("/workspaces", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: async ({ workspace }) => {
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
      router.push(`/w/${workspace.id}`);
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    create.mutate({ name, slug });
  }

  const errors = fieldErrors(create.error);

  return (
    <Card className="max-w-md">
      <CardHeader>
        <CardTitle>Yeni çalışma alanı</CardTitle>
        <CardDescription>
          Ekibin projeleri ve görevleri burada toplanır.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <FormField
            name="name"
            label="Ad"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (!slugEdited) setSlug(slugify(e.target.value));
            }}
            required
            error={errors.name}
          />
          <FormField
            name="slug"
            label="Kısa ad"
            value={slug}
            onChange={(e) => {
              setSlug(e.target.value);
              setSlugEdited(true);
            }}
            required
            error={errors.slug}
          />
          {/* Alan hatası değilse (409 kısa ad alınmış, ağ hatası) genel mesaj. */}
          {create.error && Object.keys(errors).length === 0 && (
            <p role="alert" className="text-sm text-destructive">
              {create.error.message}
            </p>
          )}
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? "Oluşturuluyor…" : "Oluştur"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
