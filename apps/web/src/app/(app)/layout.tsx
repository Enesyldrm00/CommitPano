import { Suspense } from "react";
import { RequireAuth } from "@/components/require-auth";
import { Sidebar } from "@/components/sidebar";
import { TopBar } from "@/components/top-bar";

// Oturum gerektiren sayfalar: üst bar + kenar çubuğu + içerik.
// Suspense: kenar çubuğu ve sayfalar URL'deki ID'yi (useParams) okuyor; cacheComponents
// açıkken bu değer önceden render sırasında bilinmez, Next bir yedek (fallback) ister.
// İçerik zaten /me yüklenene kadar gösterilmiyor, tek sınır yetiyor.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={null}>
      <RequireAuth>
        <TopBar />
        <div className="flex flex-1">
          <Sidebar />
          <main className="flex-1 p-6">{children}</main>
        </div>
      </RequireAuth>
    </Suspense>
  );
}
