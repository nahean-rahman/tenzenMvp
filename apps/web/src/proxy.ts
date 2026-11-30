import { NextResponse, type NextRequest } from "next/server";
import { isNoindex } from "@/robots-noindex";

// Next 16 "proxy" (formerly middleware): staging and previews are never indexed.
// It also hands the requested path to server layouts (x-tz-pathname) so guards can build `?next=` redirects.
export function proxy(req: NextRequest) {
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-tz-pathname", `${req.nextUrl.pathname}${req.nextUrl.search}`);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  if (isNoindex()) res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

export const config = { matcher: "/((?!_next/static|_next/image).*)" };
