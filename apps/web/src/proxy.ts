import { NextResponse, type NextRequest } from "next/server";
import { robotsHeader } from "@/robots-noindex";
import { contentSecurityPolicy, newCspNonce } from "@/security-headers";

// Next 16 "proxy" (formerly middleware):
// - staging and previews are never indexed (BR-MKT-04), and private workspaces never in any environment (ADR-007 §4):
//   `X-Robots-Tag` on every response, the sitemap included,
// - it hands the requested path to server layouts (x-tz-pathname) so guards can build `?next=` redirects,
// - security R2-02 (T1-20): a fresh CSP nonce per request. The policy goes on the REQUEST headers, where Next.js picks
//   the nonce up and adds it to every script it renders (pages are rendered per request, see app/layout.tsx), and on
//   the response, where the browser enforces it. `x-nonce` carries the nonce to server components that need it.
export function proxy(req: NextRequest) {
  const nonce = newCspNonce();
  const csp = contentSecurityPolicy(nonce, { dev: process.env.NODE_ENV === "development" });
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-tz-pathname", `${req.nextUrl.pathname}${req.nextUrl.search}`);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("Content-Security-Policy", csp);
  const robots = robotsHeader(req.nextUrl.pathname);
  if (robots) res.headers.set("X-Robots-Tag", robots);
  return res;
}

export const config = { matcher: "/((?!_next/static|_next/image).*)" };
