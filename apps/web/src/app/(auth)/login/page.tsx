"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, type FormEvent } from "react";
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
import { SearchParamAlert } from "@/components/search-param-alert";
import {
  fieldErrors,
  githubErrorMessage,
  meQueryKey,
  type User,
} from "@/lib/auth";
import { formText, safeNextPath } from "@/lib/utils";

export default function LoginPage() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const login = useMutation({
    mutationFn: (body: { email: string; password: string }) =>
      apiFetch<{ user: User }>("/auth/login", {
        method: "POST",
        body: JSON.stringify(body),
      }),
    onSuccess: ({ user }) => {
      // /me'yi tekrar çekmeye gerek yok: yanıt zaten kullanıcıyı içeriyor.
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
    login.mutate({
      email: formText(form, "email"),
      password: formText(form, "password"),
    });
  }

  const errors = fieldErrors(login.error);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Giriş yap</CardTitle>
        <CardDescription>CommitPano hesabınla devam et</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          {/* GitHub akışından hata koduyla dönüldüyse (ör. ?error=github_email_exists). */}
          <Suspense fallback={null}>
            <SearchParamAlert param="error" toMessage={githubErrorMessage} />
          </Suspense>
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
            label="Şifre"
            autoComplete="current-password"
            required
            error={errors.password}
          />
          {/* Alan hatası değilse (yanlış şifre, 429, ağ hatası) genel mesaj. */}
          {login.error && Object.keys(errors).length === 0 && (
            <p role="alert" className="text-sm text-destructive">
              {login.error.message}
            </p>
          )}
          <Button type="submit" disabled={login.isPending}>
            {login.isPending ? "Giriş yapılıyor…" : "Giriş yap"}
          </Button>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            veya
            <span className="h-px flex-1 bg-border" />
          </div>
          <GithubButton path="/auth/github">GitHub ile devam et</GithubButton>
          <p className="text-center text-sm text-muted-foreground">
            Hesabın yok mu?{" "}
            <Link href="/register" className="underline underline-offset-4">
              Kayıt ol
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
