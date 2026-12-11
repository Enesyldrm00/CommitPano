"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LogOut, Settings } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { apiFetch } from "@/lib/api";
import { useMe } from "@/lib/auth";

export function UserMenu() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useMe();

  const logout = useMutation({
    mutationFn: () => apiFetch<void>("/auth/logout", { method: "POST" }),
    onSuccess: () => {
      router.replace("/login");
      // Önceki kullanıcının önbellekteki verisi bir sonraki girişe kalmasın.
      queryClient.clear();
    },
  });

  if (!me.data) return null;

  return (
    <div className="flex items-center gap-2 text-sm">
      {/* Çıkış başarısızsa oturum hâlâ açık: kullanıcı çıktığını sanmasın. */}
      {logout.isError && (
        <span role="alert" className="text-destructive">
          Çıkış yapılamadı
        </span>
      )}
      <span className="hidden sm:inline">{me.data.name}</span>
      <Link
        href="/settings"
        className={buttonVariants({ variant: "ghost", size: "icon" })}
        aria-label="Ayarlar"
        title="Ayarlar"
      >
        <Settings />
      </Link>
      <Button
        variant="ghost"
        size="icon"
        onClick={() => logout.mutate()}
        disabled={logout.isPending}
        aria-label="Çıkış yap"
        title="Çıkış yap"
      >
        <LogOut />
      </Button>
    </div>
  );
}
