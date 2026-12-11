import { buttonVariants } from "@/components/ui/button";
import { apiUrl } from "@/lib/api";

// Düz bağlantı (fetch değil): tarayıcı API'ye, oradan GitHub'a gider ve
// akış bitince API tarayıcıyı web'e geri yönlendirir.
export function GithubButton({
  path,
  children,
}: {
  path: "/auth/github" | "/auth/github/link";
  children: React.ReactNode;
}) {
  return (
    <a href={apiUrl(path)} className={buttonVariants({ variant: "outline" })}>
      {children}
    </a>
  );
}
