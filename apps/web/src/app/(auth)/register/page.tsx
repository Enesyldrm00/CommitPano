"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { FormField } from "@/components/form-field";
import { GithubButton } from "@/components/github-button";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { apiFetch } from "@/lib/api";
import { fieldErrors, meQueryKey, type User } from "@/lib/auth";
import { formText, safeNextPath } from "@/lib/utils";

export default function RegisterPage() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const register = useMutation({
    mutationFn: (body: { name: string; email: string; password: string }) =>
      apiFetch<{ user: User }>("/auth/register", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: ({ user }) => {
      // Kayıttan sonra API oturumu açtı; doğrudan uygulamaya geç.
      queryClient.setQueryData(meQueryKey, user);
      // ?next= (ör. davet sayfası) varsa oraya; sadece sitenin içindeki bir yol.
      // Arama parametresi olay anında okunuyor: render'da okumak Suspense isterdi.
      router.replace(
        safeNextPath(
          new URLSearchParams(window.location.search).get("next"),
          window.location.origin,
        ),
      );
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    register.mutate({
      name: formText(form, "name"),
      email: formText(form, "email"),
      password: formText(form, "password"),
    });
  }

  const errors = fieldErrors(register.error);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Kayıt ol</CardTitle>
        <CardDescription>Yeni bir CommitPano hesabı oluştur</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <FormField
            name="name"
            label="Ad soyad"
            autoComplete="name"
            required
            error={errors.name}
          />
          <FormField
            name="email"
            type="email"
            label="E-posta"
            autoComplete="email"
            required
            error={errors.email}
          />
          <FormField
            name="password"
            type="password"
            label="Şifre (en az 8 karakter)"
            autoComplete="new-password"
            required
            minLength={8}
            error={errors.password}
          />
          {/* Alan hatası değilse (e-posta kayıtlı, 429, ağ hatası) genel mesaj. */}
          {register.error && Object.keys(errors).length === 0 && (
            <p role="alert" className="text-sm text-destructive">
              {register.error.message}
            </p>
          )}
          <Button type="submit" disabled={register.isPending}>
            {register.isPending ? "Hesap oluşturuluyor…" : "Kayıt ol"}
          </Button>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            veya
            <span className="h-px flex-1 bg-border" />
          </div>
          <GithubButton path="/auth/github">GitHub ile devam et</GithubButton>
          <p className="text-center text-sm text-muted-foreground">
            Zaten hesabın var mı?{" "}
            <Link href="/login" className="underline underline-offset-4">
              Giriş yap
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
