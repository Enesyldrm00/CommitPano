import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./markdown";

// Bileşen sunucu tarafında HTML'e render edilir; tarayıcıya giden işaretleme bu.
// jsdom gerekmez: zararlı bir şey varsa bu string'de görünür.
function render(markdown: string): string {
  return renderToStaticMarkup(<Markdown>{markdown}</Markdown>);
}

// Tehlike metinde değil öznitelikte: "javascript:alert(1)" düz metin olarak
// görünebilir, tıklanabilir bir href ya da yüklenen bir src olamaz.
const DANGEROUS_URL_ATTR = /(href|src)="\s*(javascript|data|vbscript):/i;

describe("Markdown güvenliği", () => {
  it("<script> etiketi render edilmez", () => {
    const html = render("Merhaba <script>alert(1)</script> dünya");

    expect(html).not.toMatch(/<script/i);
    expect(html).toContain("Merhaba");
  });

  it("<img onerror> render edilmez", () => {
    const html = render("<img src=x onerror=alert(1)>");

    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/onerror/i);
  });

  it("javascript: linki zararsız hale gelir", () => {
    const html = render("[x](javascript:alert(1))");

    expect(html).not.toMatch(/javascript:/i);
    // Link metni kalır, href tamamen düşer (tıklanınca hiçbir yere gitmez).
    expect(html).toContain("<a>x</a>");
  });

  it.each([
    ["büyük harfli protokol", "[x](JaVaScRiPt:alert(1))"],
    [
      "data: URL",
      "[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
    ],
    ["vbscript:", "[x](vbscript:msgbox(1))"],
    ["resim olarak javascript:", "![x](javascript:alert(1))"],
    ["otomatik link", "<javascript:alert(1)>"],
  ])("%s zararsız", (_, markdown) => {
    const html = render(markdown);

    expect(html).not.toMatch(DANGEROUS_URL_ATTR);
  });

  it.each([
    ["iframe", '<iframe src="https://evil.example"></iframe>'],
    ["svg onload", "<svg onload=alert(1)></svg>"],
    ["style etiketi", "<style>body{display:none}</style>"],
    ["satır içi olay özniteliği", '<a href="#" onclick="alert(1)">x</a>'],
  ])("ham HTML (%s) render edilmez", (_, markdown) => {
    const html = render(markdown);

    expect(html).not.toMatch(/<iframe|<svg|<style|onclick|onload/i);
  });

  it("normal Markdown çalışır: kalın, liste, güvenli link, kod", () => {
    const html = render(
      "**kalın**\n\n- bir\n- iki\n\n[site](https://example.com)\n\n`kod`",
    );

    expect(html).toContain("<strong>kalın</strong>");
    expect(html).toContain("<li>bir</li>");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain("<code>kod</code>");
  });
});
