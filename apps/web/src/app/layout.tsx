import type { Metadata } from "next";
import { Geist } from "next/font/google";
import { Providers } from "@/components/providers";
import { cn } from "@/lib/utils";
import "./globals.css";

// next/font: font derleme anında indirilip uygulamayla birlikte sunulur
// (tarayıcı Google'a istek atmaz). Tailwind'in font-sans'ı bu değişkeni kullanır.
const geist = Geist({
  subsets: ["latin", "latin-ext"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "CommitPano",
  description: "GitHub entegrasyonlu ekip görev takibi",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: next-themes <html>'e class'ı tarayıcıda ekler;
    // sunucu HTML'iyle bu tek farkı React'in uyarı olarak göstermesin.
    <html
      lang="tr"
      className={cn("font-sans", geist.variable)}
      suppressHydrationWarning
    >
      <body className="flex min-h-screen flex-col">
        {/* Sayfa düzeni route grubunda: (app) korumalı, (auth) giriş/kayıt. */}
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
