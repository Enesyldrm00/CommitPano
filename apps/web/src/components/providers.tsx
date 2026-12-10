"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { ThemeProvider } from "@/components/theme-provider";

// İstemci tarafı sağlayıcılar tek yerde; layout (server component) bunu sarar.
export function Providers({ children }: { children: ReactNode }) {
  // useState: QueryClient her render'da yeniden oluşmasın (önbellek kaybolurdu).
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // 30 sn boyunca veri taze sayılır; sekmeye dönünce gereksiz yeniden çekme olmaz.
            // Canlı güncellemeyi Faz 3'te Socket.IO olayları sağlayacak.
            staleTime: 30_000,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider
        attribute="class"
        defaultTheme="system"
        enableSystem
        disableTransitionOnChange
      >
        {children}
      </ThemeProvider>
    </QueryClientProvider>
  );
}
