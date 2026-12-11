"use client";

import { useSearchParams } from "next/navigation";

// URL'deki bir parametreyi (ör. ?error=github_failed) mesaja çevirip gösterir.
// useSearchParams kullandığı için çağıran yer bunu <Suspense> ile sarmalı
// (cacheComponents açık: sayfanın geri kalanı önceden render edilebilsin).
export function SearchParamAlert({
  param,
  toMessage,
  tone = "error",
}: {
  param: string;
  toMessage: (value: string | null) => string | null;
  tone?: "error" | "success";
}) {
  const message = toMessage(useSearchParams().get(param));
  if (!message) return null;
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={
        tone === "error"
          ? "text-sm text-destructive"
          : "text-sm text-muted-foreground"
      }
    >
      {message}
    </p>
  );
}
