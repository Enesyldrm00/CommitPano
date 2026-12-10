"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";
import type { ComponentProps } from "react";

// next-themes: seçilen temayı localStorage'da tutar ve <html>'e "dark" class'ı ekler
// (Tailwind'in dark: varyantı bu class'a bakar). shadcn dokümanındaki kalıp.
export function ThemeProvider({
  children,
  ...props
}: ComponentProps<typeof NextThemesProvider>) {
  return <NextThemesProvider {...props}>{children}</NextThemesProvider>;
}
