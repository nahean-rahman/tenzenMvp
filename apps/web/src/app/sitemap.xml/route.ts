// `/sitemap.xml` (ADR-007 §7, BR-MKT-06): the sitemap index over the segments in server/seo/sitemap.ts. Cached at the
// edge for 1 h; generated on staging too (proxy.ts adds `X-Robots-Tag: noindex, nofollow`, BR-MKT-04).
import { SITEMAP_CACHE_CONTROL, sitemapIndex, sitemapIndexXml } from "@/server/seo/sitemap";
import { sitemapError, xmlResponse } from "../sitemaps/respond";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return xmlResponse(sitemapIndexXml(await sitemapIndex()), SITEMAP_CACHE_CONTROL);
  } catch (e) {
    return sitemapError("index", e);
  }
}
