import type { MetadataRoute } from "next";
import { PRIVATE_PATH_PREFIXES, isNoindex } from "@/robots-noindex";
import { absoluteUrl } from "@/server/seo/metadata";

export const dynamic = "force-dynamic";

/**
 * robots.txt (ADR-007 §5, BR-MKT-04). While isNoindex() is true (staging, previews, every non-production APP_ENV) it
 * disallows everything and has no `Sitemap:` line; the sitemap is still generated so it can be tested. In production
 * it allows the public site, disallows the private workspaces and points at the sitemap index on the site URL.
 */
export default function robots(): MetadataRoute.Robots {
  if (isNoindex()) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: PRIVATE_PATH_PREFIXES.filter((p) => !p.startsWith("/%")).map((p) => `${p}/`),
    },
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
