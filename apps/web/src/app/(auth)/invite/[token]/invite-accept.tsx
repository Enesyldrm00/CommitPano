"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ApiError, apiFetch } from "@/lib/api";
import { isUnauthorized, useMe } from "@/lib/auth";
import { workspaceKeys, type Workspace } from "@/lib/workspaces";

// API'nin kabul hatası → kullanıcıya mesaj. 404'ün genel metni ("Kaynak bulunamadı")
// burada anlamsız; 409 ve 410'un API mesajı zaten açıklayıcı.
function acceptErrorMessage(error: Error): string {
  if (error instanceof ApiError && error.status === 404) {
    return "Davet linki geçersiz.";
  }
  return error.message;
}

// Katılmak bilerek bir tıklama ister: sayfayı açmak (ör. bir <img> ya da önizleme
// botunun linki çağırması) kimseyi bir çalışma alanına sokmaz.
export function InviteAccept() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useMe();

  const accept = useMutation({
    mutationFn: () =>
      // Kodlanmış: elle bozulmuş bir link ("..%2F" ya da "?" içeren) API'de başka bir
      // yola istek attıramasın.
      apiFetch<{ workspace: Workspace }>(
        `/invites/${encodeURIComponent(token)}/accept`,
        { method: "POST" },
      ),
    onSuccess: async ({ workspace }) => {
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.all });
      router.replace(`/w/${workspace.id}`);
    },
  });

  // Oturum yoksa: giriş/kayıttan sonra bu sayfaya geri dön.
  const next = encodeURIComponent(`/invite/${token}`);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Çalışma alanı daveti</CardTitle>
        <CardDescription>
          Bir CommitPano çalışma alanına davet edildin.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {me.isPending && (
          <p className="text-sm text-muted-foreground">Yükleniyor…</p>
        )}

        {isUnauthorized(me.error) && (
          <>
            <p className="text-sm">
              Daveti kabul etmek için giriş yap ya da hesap oluştur.
            </p>
            <Link href={`/login?next=${next}`} className={buttonVariants()}>
              Giriş yap
            </Link>
            <Link
              href={`/register?next=${next}`}
              className={buttonVariants({ variant: "outline" })}
            >
              Kayıt ol
            </Link>
          </>
        )}

        {me.isError && !isUnauthorized(me.error) && (
          <p role="alert" className="text-sm text-destructive">
            {me.error.message}
          </p>
        )}

        {me.data && (
          <>
            <p className="text-sm text-muted-foreground">
              {me.data.name} (@{me.data.username}) olarak katılacaksın.
            </p>
            {accept.error && (
              <p role="alert" className="text-sm text-destructive">
                {acceptErrorMessage(accept.error)}
              </p>
            )}
            <Button
              onClick={() => accept.mutate()}
              disabled={accept.isPending || accept.isSuccess}
            >
              {accept.isPending ? "Katılınıyor…" : "Daveti kabul et"}
            </Button>
            <Link
              href="/"
              className="text-center text-sm text-muted-foreground underline underline-offset-4"
            >
              Ana sayfaya dön
            </Link>
          </>
        )}
      </CardContent>
    </Card>
  );
}
