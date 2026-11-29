import { NextResponse } from "next/server";
import { isNoindex } from "@/robots-noindex";

// Next 16 "proxy" (formerly middleware): staging and previews are never indexed.
export function proxy() {
  const res = NextResponse.next();
  if (isNoindex()) res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

export const config = { matcher: "/((?!_next/static|_next/image).*)" };
