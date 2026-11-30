import { describe, expect, it } from "vitest";
import { richTextPlain, safeHref, sanitizeRichText } from "./rich-text";

const s = (html: string | null) => sanitizeRichText(html);

describe("sanitizeRichText allowlist (p, br, strong, em, ul, ol, li, a[href])", () => {
  it("keeps the allowed markup", () => {
    const html =
      '<p>Jute <strong>bags</strong> and <em>totes</em><br></p><ul><li>One</li><li>Two</li></ul><ol><li>A</li></ol>';
    expect(s(html)).toBe(html);
  });

  it("normalises the editor aliases b, i and div", () => {
    expect(s("<div><b>Bold</b> <i>it</i></div>")).toBe("<p><strong>Bold</strong> <em>it</em></p>");
  });

  it("adds rel=noopener nofollow to http, https and mailto links and drops every other attribute", () => {
    expect(s('<a href="https://example.test/x?a=1&amp;b=2" target="_blank" onclick="x()">site</a>')).toBe(
      '<a href="https://example.test/x?a=1&amp;b=2" rel="noopener nofollow">site</a>',
    );
    expect(s('<a href="mailto:sales@example.test">mail</a>')).toBe(
      '<a href="mailto:sales@example.test" rel="noopener nofollow">mail</a>',
    );
    expect(s('<p class="x" style="color:red" id="y">t</p>')).toBe("<p>t</p>");
  });

  it.each([
    '<a href="javascript:alert(1)">x</a>',
    '<a href="JaVaScRiPt:alert(1)">x</a>',
    '<a href="java\tscript:alert(1)">x</a>',
    '<a href="&#106;avascript:alert(1)">x</a>',
    '<a href="&#x6A;avascript&colon;alert(1)">x</a>',
    '<a href=" javascript:alert(1)">x</a>',
    '<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>',
    '<a href="vbscript:msgbox(1)">x</a>',
    '<a href="/relative">x</a>',
    '<a href="//evil.test">x</a>',
    "<a>x</a>",
  ])("drops unsafe or relative links but keeps their text: %s", (html) => {
    expect(s(html)).toBe("x");
  });

  it.each([
    ["<script>alert(1)</script>ok", "ok"],
    ["<SCRIPT SRC=//evil.test/x.js></SCRIPT>ok", "ok"],
    ["<style>p{}</style>ok", "ok"],
    ["<iframe src=x></iframe>ok", "ok"],
    ["<svg><script>alert(1)</script></svg>ok", "ok"],
    ["<math><mi>x</mi></math>ok", "ok"],
    ["<textarea><a href=x>t</a></textarea>ok", "ok"],
    ["<img src=x onerror=alert(1)>ok", "ok"],
    ["<p onmouseover=alert(1)>ok</p>", "<p>ok</p>"],
    ["<!-- <script>x</script> -->ok", "ok"],
    ["<![CDATA[<script>x</script>]]>ok", "ok"],
    ['<object data="x"></object><embed src="x">ok', "ok"],
    ["<form><input value=x><button>b</button></form>ok", "bok"],
    ['<frame src="x">ok', "ok"],
  ])("removes active content: %s", (html, expected) => {
    expect(s(html)).toBe(expected);
  });

  it("escapes text and stray angle brackets so nothing new becomes markup", () => {
    expect(s("1 < 2 & 3 > 2")).toBe("1 &lt; 2 &amp; 3 &gt; 2");
    expect(s("&lt;script&gt;alert(1)&lt;/script&gt;")).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(s("<p>unterminated <a href='https://x.test'")).toBe(
      "<p>unterminated &lt;a href='https://x.test'</p>",
    );
    expect(s('<a href="https://x.test/"onmouseover="alert(1)">x</a>')).toBe(
      '<a href="https://x.test/" rel="noopener nofollow">x</a>',
    );
  });

  it("balances tags and never nests links or paragraphs", () => {
    expect(s("<p><strong>open")).toBe("<p><strong>open</strong></p>");
    expect(s("</em>text</p>")).toBe("text");
    expect(s('<a href="https://a.test">a<a href="https://b.test">b</a>')).toBe(
      '<a href="https://a.test/" rel="noopener nofollow">a</a><a href="https://b.test/" rel="noopener nofollow">b</a>',
    );
    expect(s("<p>a<p>b")).toBe("<p>a</p><p>b</p>");
  });

  it("is idempotent and returns an empty string for blank content", () => {
    const once = s('<div>A &amp; B <a href="https://x.test/a b">l</a> &copy; <x-foo>t</x-foo></div><script>x</script>');
    expect(s(once)).toBe(once);
    expect(s("")).toBe("");
    expect(s(null)).toBe("");
    expect(s("<p> </p><p><br></p>")).toBe("");
  });

  it("caps the input length", () => {
    expect(sanitizeRichText("a".repeat(50), { maxInputLength: 10 })).toBe("a".repeat(10));
  });
});

describe("safeHref and richTextPlain", () => {
  it("accepts only absolute http, https and mailto URLs", () => {
    expect(safeHref("https://example.test")).toBe("https://example.test/");
    expect(safeHref("http://example.test/a")).toBe("http://example.test/a");
    expect(safeHref("mailto:a@example.test")).toBe("mailto:a@example.test");
    expect(safeHref("ftp://example.test")).toBeNull();
    expect(safeHref("https:")).toBeNull();
  });

  it("extracts plain text", () => {
    expect(richTextPlain("<p>A &amp; B</p><ul><li>x</li></ul>")).toBe("A & B\nx");
  });
});
