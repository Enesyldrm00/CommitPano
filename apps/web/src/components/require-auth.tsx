"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { isUnauthorized, useMe } from "@/lib/auth";

// Korumalı sayfaların kapısı: oturum yoksa /login'e yönlendirir.
// Asıl koruma API'de (her uç oturumu kendisi kontrol eder); bu sadece kullanıcıyı
// boş/hatalı bir sayfa yerine giriş ekranına götürür.
export function RequireAuth({ children }: { children: ReactNode }) {
  const router = useRouter();
  const me = useMe();
  const unauthorized = isUnauthorized(me.error);

  useEffect(() => {
    if (unauthorized) router.replace("/login");
  }, [unauthorized, router]);

  if (me.isSuccess) return children;

  // API'ye ulaşılamadı ya da 5xx: oturumu yok sayıp girişe atmak yanıltıcı olur.
  if (me.isError && !unauthorized) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-sm">
        <p role="alert">{me.error.message}</p>
        <Button variant="outline" onClick={() => void me.refetch()}>
          Tekrar dene
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
      Yükleniyor…
    </div>
  );
}
