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

// Faz 2 faz sonu: ek XSS vektörleri. Regex yerine tarayıcının yapacağını taklit ediyoruz:
// her href/src değerini entity'lerden çözüp boşluk ve kontrol karakterlerini atınca
// tehlikeli bir protokolle başlıyor mu?
function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_, h: string) =>
      String.fromCodePoint(parseInt(h, 16)),
    )
    .replace(/&#(\d+);?/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

function dangerousUrls(html: string): string[] {
  const values = [...html.matchAll(/\s(?:href|src)="([^"]*)"/gi)].map(
    (m) => m[1]!,
  );
  return values.filter((v) =>
    // Boşluk ve kontrol karakterleri: tarayıcı protokolü okurken bunları atıyor.
    /^(javascript|data|vbscript):/i.test(
      decodeEntities(v).replace(/[\s\p{Cc}]/gu, ""),
    ),
  );
}

// Tırnak dışına taşan bir olay özniteliği (ör. ` onerror=`); tırnak içindeki metin zararsız.
function eventAttributes(html: string): string[] {
  const tags = html.match(/<[a-z][^>]*>/gi) ?? [];
  return tags.flatMap((tag) => {
    // Tırnaklı öznitelik değerlerini çıkar; geriye kalan öznitelik adları.
    const names = tag.replace(/"[^"]*"/g, '""').match(/\son[a-z]+\s*=/gi);
    return names ?? [];
  });
}

describe("Markdown güvenliği: ek vektörler", () => {
  it.each([
    ["ondalık entity ile j", "[x](&#106;avascript:alert(1))"],
    ["onaltılık entity ile j", "[x](&#x6A;avascript:alert(1))"],
    ["&colon; entity", "[x](javascript&colon;alert(1))"],
    [
      "tamamı entity",
      "[x](&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1))",
    ],
    ["açılı ayraçlı boşluklu hedef", "[x](<java script:alert(1)>)"],
    ["sekme içeren protokol", "[x](<java\tscript:alert(1)>)"],
    ["entity sekme", "[x](java&Tab;script:alert(1))"],
    ["baştaki boşluklar", "[x](   javascript:alert(1))"],
    ["referans tarzı link", "[x][1]\n\n[1]: javascript:alert(1)"],
    ["referans tarzı resim", "![x][1]\n\n[1]: javascript:alert(1)"],
    ["kısa referans", "[x]\n\n[x]: javascript:alert(1)"],
    ["büyük harf otomatik link", "<JAVASCRIPT:alert(1)>"],
    [
      "resim olarak data:",
      "![x](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+)",
    ],
    ["satır sonu kırılmış protokol", "[x](<javascript\n:alert(1)>)"],
  ])("%s yields no dangerous href/src", (_, markdown) => {
    const html = render(markdown);

    expect(dangerousUrls(html)).toEqual([]);
  });

  it("yüzde kodlu iki nokta göreli yol olarak kalır, protokol olmaz", () => {
    // Tarayıcı "javascript%3Aalert(1)"i protokol değil göreli yol sayar; zararsız.
    const href = /href="([^"]*)"/.exec(
      render("[x](javascript%3Aalert(1))"),
    )?.[1];

    expect(href).toBe("javascript%3Aalert(1)");
    expect(href).not.toMatch(/^\s*javascript:/i);
  });

  it.each([
    [
      "başlıkta tırnak kaçırma",
      '[x](https://example.com "a\\" onmouseover=\\"alert(1)")',
    ],
    [
      "resim başlığında onerror",
      '![x](https://example.com/a.png "x\\" onerror=\\"alert(1)")',
    ],
    [
      "alt metinde tırnak",
      '![a" onerror="alert(1)](https://example.com/a.png)',
    ],
    [
      "link metninde HTML",
      "[<img src=x onerror=alert(1)>](https://example.com)",
    ],
    ["kod bloğunda HTML", "```\n<img src=x onerror=alert(1)>\n```"],
    ["satır içi kodda HTML", "`<svg onload=alert(1)>`"],
  ])("%s does not produce an event attribute", (_, markdown) => {
    const html = render(markdown);

    expect(eventAttributes(html)).toEqual([]);
    expect(html).not.toMatch(/<script|<svg|<iframe/i);
  });

  it("HTML inside a code block is shown as escaped text", () => {
    const html = render("```\n<script>alert(1)</script>\n```");

    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/<script/i);
  });

  it.each([
    [
      "https",
      "[x](https://example.com/a?b=1&c=2)",
      'href="https://example.com/a?b=1&amp;c=2"',
    ],
    ["mailto", "[x](mailto:a@example.com)", 'href="mailto:a@example.com"'],
    ["göreli yol", "[x](/projects/1)", 'href="/projects/1"'],
    ["sayfa içi çapa", "[x](#bolum)", 'href="#bolum"'],
  ])("safe %s link keeps its href", (_, markdown, expected) => {
    expect(render(markdown)).toContain(expected);
  });

  it("empty and whitespace-only input render without crashing", () => {
    expect(() => render("")).not.toThrow();
    expect(() => render("   \n\t")).not.toThrow();
  });

  it("Unicode text (Turkish, emoji, RTL) is preserved", () => {
    const html = render("Şimşek ⚡ 👩‍💻 مرحبا");

    expect(html).toContain("Şimşek ⚡ 👩‍💻 مرحبا");
  });

  it("deeply nested brackets and blockquotes render (no crash on pathological input)", () => {
    const nestedBrackets = "[".repeat(2_000) + "x" + "]".repeat(2_000);
    const nestedQuotes = ">".repeat(500) + " x";

    expect(() => render(nestedBrackets)).not.toThrow();
    expect(() => render(nestedQuotes)).not.toThrow();
  });
});

describe("XSS checker sanity", () => {
  // Yardımcılar her şeye "temiz" demesin: bilinen kötü işaretlemeyi yakalamalılar.
  it("flags encoded javascript: hrefs and unquoted event attributes", () => {
    expect(
      dangerousUrls('<a href="&#106;ava&#x09;script&colon;alert(1)">x</a>'),
    ).toHaveLength(1);
    expect(dangerousUrls('<img src=" data:text/html,x">')).toHaveLength(1);
    expect(eventAttributes('<img src="x" onerror="alert(1)">')).toHaveLength(1);
    expect(eventAttributes('<img title="x onerror=alert(1)">')).toEqual([]);
  });
});
