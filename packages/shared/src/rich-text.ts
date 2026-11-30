// Rich text allowlist and server-side HTML sanitiser (BR-FILE-06 engineering control, security R2-02).
// Product descriptions and the company "about" text are user-written HTML from the RichTextEditor. The server never
// trusts it: every rich-text field is passed through sanitizeRichText() before it is stored.
//
// The allowlist is defined HERE, once. The editor (packages/ui/src/lib/rich-text.ts) must produce only
// RICH_TEXT_ALLOWED_TAGS; apps/web/src/server/rich-text-allowlist.test.ts fails if the two lists drift.
//
// Output contains only: p, br, strong, em, ul, ol, li, and a[href] with an http, https or mailto URL and
// rel="noopener nofollow". The editor's aliases are normalised (b → strong, i → em, div → p). Every other tag is
// dropped (its text kept, escaped); script-like elements are dropped with their content; comments, doctype, CDATA and
// processing instructions are removed; every attribute other than a[href] is removed. No DOM is needed, so the same
// function runs on the server and in unit tests.

/** Tags the editor may emit (input allowlist). */
export const RICH_TEXT_ALLOWED_TAGS = [
  "p",
  "br",
  "div",
  "b",
  "strong",
  "i",
  "em",
  "ul",
  "ol",
  "li",
  "a",
] as const;
export type RichTextTag = (typeof RICH_TEXT_ALLOWED_TAGS)[number];

/** Attributes the editor may emit (only on <a>). */
export const RICH_TEXT_ALLOWED_ATTRIBUTES = { a: ["href"] } as const;

/** Tags the sanitiser outputs (stored form). */
export const RICH_TEXT_OUTPUT_TAGS = ["p", "br", "strong", "em", "ul", "ol", "li", "a"] as const;

/** Link schemes kept in href. */
export const RICH_TEXT_LINK_SCHEMES = ["http:", "https:", "mailto:"] as const;

/** rel added to every link (user content: no referrer opener, no SEO endorsement). */
export const RICH_TEXT_LINK_REL = "noopener nofollow";

const ALIAS: Record<string, string> = { b: "strong", i: "em", div: "p" };
const OUTPUT = new Set<string>(RICH_TEXT_OUTPUT_TAGS);
const VOID = new Set(["br"]);
/** Elements whose whole content is dropped (raw text or active content). */
const DROP_WITH_CONTENT = new Set([
  "script",
  "style",
  "iframe",
  "frameset",
  "object",
  "applet",
  "template",
  "noscript",
  "noembed",
  "noframes",
  "textarea",
  "title",
  "xmp",
  "plaintext",
  "svg",
  "math",
  "select",
  "option",
  "head",
]);

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: String.fromCharCode(0xa0),
  colon: ":",
  tab: "\t",
  newline: "\n",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  hellip: "\u2026",
  mdash: "\u2014",
  ndash: "\u2013",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  bull: "\u2022",
  deg: "\u00b0",
  times: "\u00d7",
  euro: "\u20ac",
  pound: "\u00a3",
};

/** Decodes the character references an attacker could use to hide a scheme or tag (named subset + numeric). */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);?/gi, (m, ref: string) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "�";
      return String.fromCodePoint(code);
    }
    const named = NAMED[ref.toLowerCase()];
    return named ?? m;
  });
}

const NBSP = String.fromCharCode(0xa0);
/** C0 controls, space, DEL and C1 controls (never valid inside a URL we keep). */
function isControlOrSpace(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c <= 0x20 || (c >= 0x7f && c <= 0x9f);
}

const escapeText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Returns a safe absolute http(s)/mailto href, or null. */
export function safeHref(raw: string): string | null {
  // Browsers ignore control characters and whitespace inside schemes ("java\tscript:"); reject them outright.
  const value = decodeEntities(raw).trim();
  if (!value || [...value].some(isControlOrSpace)) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) return null; // relative URLs are not allowed
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (!(RICH_TEXT_LINK_SCHEMES as readonly string[]).includes(url.protocol)) return null;
  if (url.protocol !== "mailto:" && !url.hostname) return null;
  return url.href;
}

/** Parses the attribute part of a start tag. Names are lower-cased; values are raw (entity-encoded). */
function parseAttributes(src: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const name = m[1]!.toLowerCase();
    if (!out.has(name)) out.set(name, m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

/** Finds the `>` that ends a tag starting at `start` (quotes respected). -1 when unterminated. */
function tagEnd(html: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < html.length; i++) {
    const c = html[i]!;
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return i;
  }
  return -1;
}

export interface SanitizeOptions {
  /** Hard limit on the input length (characters) before parsing; longer input is cut. Default 100 000. */
  maxInputLength?: number;
}

/**
 * Sanitises editor HTML to the stored allowlist. Idempotent: sanitizeRichText(sanitizeRichText(x)) === sanitizeRichText(x).
 * Returns "" for empty or whitespace-only content.
 */
export function sanitizeRichText(input: string | null | undefined, opts: SanitizeOptions = {}): string {
  if (!input) return "";
  const html = input.slice(0, opts.maxInputLength ?? 100_000).split(String.fromCharCode(0)).join("");
  const out: string[] = [];
  const stack: string[] = [];
  let dropDepth = 0;
  let dropTag: string | null = null;
  let i = 0;

  const close = (tag: string) => {
    const idx = stack.lastIndexOf(tag);
    if (idx < 0) return;
    while (stack.length > idx) out.push(`</${stack.pop()}>`);
  };

  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      if (!dropTag) out.push(escapeText(decodeEntities(html.slice(i))));
      break;
    }
    if (lt > i && !dropTag) out.push(escapeText(decodeEntities(html.slice(i, lt))));
    i = lt;

    // Comments, CDATA, doctype, processing instructions: removed.
    if (html.startsWith("<!--", i)) {
      const end = html.indexOf("-->", i + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith("<![CDATA[", i)) {
      const end = html.indexOf("]]>", i + 9);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html[i + 1] === "!" || html[i + 1] === "?") {
      const end = html.indexOf(">", i + 2);
      i = end < 0 ? html.length : end + 1;
      continue;
    }

    const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/.exec(html.slice(i, i + 64));
    if (!m) {
      // A lone "<" is text.
      if (!dropTag) out.push("&lt;");
      i += 1;
      continue;
    }
    const end = tagEnd(html, i + m[0].length);
    if (end < 0) {
      // Unterminated tag: everything left is text.
      if (!dropTag) out.push(escapeText(decodeEntities(html.slice(i))));
      break;
    }
    const closing = m[1] === "/";
    const rawName = m[2]!.toLowerCase();
    const attrSrc = html.slice(i + m[0].length, end);
    i = end + 1;

    if (dropTag) {
      if (rawName === dropTag) dropDepth += closing ? -1 : attrSrc.trimEnd().endsWith("/") ? 0 : 1;
      if (dropDepth <= 0) {
        dropTag = null;
        dropDepth = 0;
      }
      continue;
    }
    if (DROP_WITH_CONTENT.has(rawName)) {
      if (!closing && !attrSrc.trimEnd().endsWith("/")) {
        dropTag = rawName;
        dropDepth = 1;
      }
      continue;
    }

    const name = ALIAS[rawName] ?? rawName;
    if (!OUTPUT.has(name)) continue; // unknown tag: dropped, text kept

    if (closing) {
      if (!VOID.has(name)) close(name);
      continue;
    }
    if (VOID.has(name)) {
      out.push(`<${name}>`);
      continue;
    }
    if (name === "a") {
      close("a"); // links never nest
      const href = safeHref(parseAttributes(attrSrc).get("href") ?? "");
      if (!href) continue; // unsafe link: keep the text only
      out.push(`<a href="${escapeAttr(href)}" rel="${RICH_TEXT_LINK_REL}">`);
      stack.push("a");
      continue;
    }
    if (name === "p") close("p"); // paragraphs never nest
    if (name === "li") {
      const idx = stack.lastIndexOf("li");
      const list = Math.max(stack.lastIndexOf("ul"), stack.lastIndexOf("ol"));
      if (idx > list) close("li");
    }
    out.push(`<${name}>`);
    stack.push(name);
  }
  while (stack.length) out.push(`</${stack.pop()}>`);

  const result = out.join("");
  return richTextIsBlank(result) ? "" : result;
}

/** Plain text of sanitised rich text (for previews, search and length checks). */
export function richTextPlain(html: string | null | undefined): string {
  if (!html) return "";
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|li|div)>/gi, "\n")
      .replace(/<[^>]*>/g, ""),
  )
    .split(NBSP)
    .join(" ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function richTextIsBlank(html: string): boolean {
  return richTextPlain(html).length === 0;
}
