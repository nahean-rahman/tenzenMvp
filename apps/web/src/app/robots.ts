import type { MetadataRoute } from "next";
import { isNoindex } from "@/robots-noindex";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  if (isNoindex()) return { rules: { userAgent: "*", disallow: "/" } };
  return { rules: { userAgent: "*", allow: "/" } };
}
