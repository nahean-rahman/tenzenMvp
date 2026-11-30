// `?next=` handling for the auth screens (WF-131, WF-056, WF-076). Only same-origin absolute paths are honoured;
// anything else (other origins, protocol-relative URLs, backslash tricks, auth pages, API routes) is dropped so a
// crafted link can never send a user off-site or into a sign-in redirect loop.

const BASE = "http://tenzen.invalid";

/** Paths that must never be a post-sign-in destination (they would loop back to sign-in or are not pages). */
function isExcluded(pathname: string): boolean {
  return (
    pathname === "/auth" ||
    // The invitation page (/auth/invite/:token) is the one auth page a signed-in user returns to: "Sign in to accept".
    (pathname.startsWith("/auth/") && !/^\/auth\/invite\/[A-Za-z0-9_-]+$/.test(pathname)) ||
    pathname.startsWith("/api/") ||
    pathname === "/admin/sign-in" ||
    pathname === "/support/sign-in"
  );
}

/** The validated path (with query and hash) or null. */
export function safeNext(raw: string | string[] | null | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || typeof value !== "string" || value.length > 2048) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  // Control characters and backslashes are never part of a legitimate in-app path.
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c < 0x20 || c === 0x7f || c === 0x5c) return null;
  }
  if (/%(?:[01][0-9a-f]|7f|5c)/i.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  if (isExcluded(url.pathname)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** `path?next=…` (plus extra params), or the path alone when there is no valid next. */
export function withNextParam(
  path: string,
  next: string | null,
  extra: Record<string, string | null | undefined> = {},
): string {
  const q = new URLSearchParams();
  if (next) q.set("next", next);
  for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}
