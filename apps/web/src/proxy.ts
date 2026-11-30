import { NextResponse, type NextRequest } from "next/server";
import { robotsHeader } from "@/robots-noindex";
import { contentSecurityPolicy, newCspNonce } from "@/security-headers";
import {
  NOT_FOUND_HEADER,
  NOT_FOUND_REWRITE_PATH,
  isDocumentRequest,
  notFoundKindOf,
  notFoundTarget,
  type NotFoundKind,
} from "@/server/seo/not-found-target";

// Next 16 "proxy" (formerly middleware):
// - staging and previews are never indexed (BR-MKT-04), and private workspaces never in any environment (ADR-007 §4):
//   `X-Robots-Tag` on every response, the sitemap included,
// - it hands the requested path to server layouts (x-tz-pathname) so guards can build `?next=` redirects,
// - security R2-02 (T1-20): a fresh CSP nonce per request. The policy goes on the REQUEST headers, where Next.js picks
//   the nonce up and adds it to every script it renders (pages are rendered per request, see app/layout.tsx), and on
//   the response, where the browser enforces it. `x-nonce` carries the nonce to server components that need it.
// - SEO-02: a document request for a public detail URL whose page would answer 404 is rewritten to app/not-found.tsx
//   (status 404, original URL kept), because a notFound() thrown while a page renders is only drawn by client
//   JavaScript (server/seo/not-found-target.ts explains why). The database checks load only for those paths.
export async function proxy(req: NextRequest) {
  const nonce = newCspNonce();
  const csp = contentSecurityPolicy(nonce, { dev: process.env.NODE_ENV === "development" });
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-tz-pathname", `${req.nextUrl.pathname}${req.nextUrl.search}`);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  requestHeaders.delete(NOT_FOUND_HEADER);
  const missing = await probeNotFound(req);
  if (missing) requestHeaders.set(NOT_FOUND_HEADER, missing);
  const res = missing
    ? NextResponse.rewrite(new URL(NOT_FOUND_REWRITE_PATH, req.url), {
        status: 404,
        request: { headers: requestHeaders },
      })
    : NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("Content-Security-Policy", csp);
  const robots = robotsHeader(req.nextUrl.pathname);
  if (robots) res.headers.set("X-Robots-Tag", robots);
  return res;
}

/** The 404 body to rewrite to when this document request's page would answer 404, else null. */
async function probeNotFound(req: NextRequest): Promise<NotFoundKind | null> {
  if (!isDocumentRequest(req.method, req.headers)) return null;
  const target = notFoundTarget(req.nextUrl.pathname);
  if (!target) return null;
  const probe = await import("@/server/seo/not-found-probe");
  if ((await probe.pageWouldNotFound(target)) !== true) return null;
  return (await probe.spendNotFoundRead(req)) ? notFoundKindOf(target) : null;
}

export const config = { matcher: "/((?!_next/static|_next/image).*)" };
