/**
 * RichTextEditor helpers (pure, no DOM). The editor emits a SMALL HTML subset; the server must sanitise it again
 * with an allowlist (never trust client HTML). These helpers only give fast feedback and keep links safe.
 */

/** Tags the editor can produce. The server sanitiser should use the same allowlist. */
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

/** Attributes the editor can produce (only on <a>). */
export const RICH_TEXT_ALLOWED_ATTRIBUTES = { a: ["href"] } as const;

const SAFE_SCHEMES = ["http:", "https:", "mailto:"];

/**
 * Normalises what a user typed into the link field: trims, adds `https://` to bare domains, and rejects anything
 * that is not http(s) or mailto (e.g. `javascript:`). Returns null when the link is not allowed.
 */
export function normaliseLink(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  // Control characters and whitespace inside a URL are never valid here (and are a classic scheme-smuggling trick).
  if (/\s/.test(raw) || [...raw].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f))
    return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw);
  const candidate = hasScheme
    ? raw
    : raw.includes("@") && !raw.includes("/")
      ? `mailto:${raw}`
      : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (!SAFE_SCHEMES.includes(url.protocol)) return null;
  if (url.protocol !== "mailto:" && !url.hostname.includes(".") && url.hostname !== "localhost")
    return null;
  return url.href;
}

export type RichTextCommand =
  "bold" | "italic" | "insertUnorderedList" | "insertOrderedList" | "link";

/**
 * Keyboard shortcuts (documented in docs/DESIGN_SYSTEM.md): Mod+B bold, Mod+I italic, Mod+K link,
 * Mod+Shift+7 numbered list, Mod+Shift+8 bulleted list. Mod is Cmd on macOS and Ctrl elsewhere.
 */
export function richTextShortcut(e: {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}): RichTextCommand | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (!e.shiftKey) {
    if (k === "b") return "bold";
    if (k === "i") return "italic";
    if (k === "k") return "link";
    return null;
  }
  if (e.code === "Digit7" || k === "7" || k === "&") return "insertOrderedList";
  if (e.code === "Digit8" || k === "8" || k === "*") return "insertUnorderedList";
  return null;
}

/** Rough visible-text view of editor HTML (for empty checks and counters outside the browser). */
export function richTextToPlain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export const isRichTextEmpty = (html: string | null | undefined) =>
  !html || richTextToPlain(html) === "";
