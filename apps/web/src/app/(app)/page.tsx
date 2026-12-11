"use client";

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useWorkspaces } from "@/lib/workspaces";

// Ana sayfa: üyesi olunan çalışma alanları; hiç yoksa oluşturmaya davet.
export default function Home() {
  const workspaces = useWorkspaces();

  if (workspaces.isPending) {
    return <p className="text-sm text-muted-foreground">Yükleniyor…</p>;
  }
  if (workspaces.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {workspaces.error.message}
      </p>
    );
  }

  if (workspaces.data.length === 0) {
    return (
      <div className="flex max-w-md flex-col items-start gap-3">
        <h1 className="text-2xl font-semibold">Hoş geldin</h1>
        <p className="text-sm text-muted-foreground">
          Henüz bir çalışma alanın yok. Yeni bir tane oluştur ya da sana
          gönderilen davet linkini aç.
        </p>
        <Link href="/workspaces/new" className={buttonVariants()}>
          Çalışma alanı oluştur
        </Link>
      </div>
    );
  }

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <h1 className="text-2xl font-semibold">Çalışma alanları</h1>
      <div className="grid gap-3 sm:grid-cols-2">
        {workspaces.data.map((ws) => (
          <Link key={ws.id} href={`/w/${ws.id}`}>
            <Card className="transition-colors hover:bg-muted/50">
              <CardHeader>
                <CardTitle>{ws.name}</CardTitle>
                <CardDescription>
                  {ws.slug} · {ws.role}
                </CardDescription>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
