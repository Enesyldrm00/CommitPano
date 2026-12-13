import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import { cn } from "@/lib/utils";

// Görev açıklaması ve yorumlar kullanıcı girdisi: XSS'e karşı üç katman.
// 1) react-markdown HTML string'i değil React elemanı üretir (dangerouslySetInnerHTML yok).
// 2) skipHtml: Markdown içindeki ham HTML (<script>, <img onerror>) hiç render edilmez.
// 3) rehype-sanitize: çıktı GitHub'ın izin listesine göre temizlenir; javascript: gibi
//    protokoller zaten react-markdown'ın varsayılan urlTransform'unda da düşer.
export function Markdown({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "space-y-2 text-sm break-words",
        "[&_a]:text-primary [&_a]:underline [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5",
        "[&_code]:bg-muted [&_code]:rounded [&_code]:px-1 [&_pre]:bg-muted [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:p-2",
        "[&_blockquote]:text-muted-foreground [&_blockquote]:border-l-2 [&_blockquote]:pl-3",
        "[&_h1]:text-lg [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-medium",
        className,
      )}
    >
      <ReactMarkdown skipHtml rehypePlugins={[rehypeSanitize]}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
