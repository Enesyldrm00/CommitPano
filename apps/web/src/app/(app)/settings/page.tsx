"use client";

import { Check } from "lucide-react";
import { Suspense } from "react";
import { GithubButton } from "@/components/github-button";
import { SearchParamAlert } from "@/components/search-param-alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { githubErrorMessage, useMe } from "@/lib/auth";

// API bağlama akışından ?github=linked ile döner.
function linkedMessage(value: string | null) {
  return value === "linked" ? "GitHub hesabın bağlandı." : null;
}

export default function SettingsPage() {
  // RequireAuth içinde: buraya gelindiyse kullanıcı yüklenmiş durumda.
  const { data: user } = useMe();
  if (!user) return null;

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <h1 className="text-2xl font-semibold">Ayarlar</h1>

      <Card>
        <CardHeader>
          <CardTitle>Profil</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-1 text-sm">
          <p>{user.name}</p>
          <p className="text-muted-foreground">
            @{user.username} · {user.email}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>GitHub</CardTitle>
          <CardDescription>
            Bağlarsan GitHub ile de giriş yapabilirsin.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col items-start gap-3">
          <Suspense fallback={null}>
            <SearchParamAlert
              param="github"
              toMessage={linkedMessage}
              tone="success"
            />
            <SearchParamAlert param="error" toMessage={githubErrorMessage} />
          </Suspense>
          {user.githubLinked ? (
            <p className="flex items-center gap-2 text-sm">
              <Check className="size-4" /> GitHub hesabın bağlı
            </p>
          ) : (
            <GithubButton path="/auth/github/link">
              GitHub hesabını bağla
            </GithubButton>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
