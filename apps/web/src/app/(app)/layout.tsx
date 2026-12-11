import { RequireAuth } from "@/components/require-auth";
import { Sidebar } from "@/components/sidebar";
import { TopBar } from "@/components/top-bar";

// Oturum gerektiren sayfalar: üst bar + kenar çubuğu + içerik.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <RequireAuth>
      <TopBar />
      <div className="flex flex-1">
        <Sidebar />
        <main className="flex-1 p-6">{children}</main>
      </div>
    </RequireAuth>
  );
}
