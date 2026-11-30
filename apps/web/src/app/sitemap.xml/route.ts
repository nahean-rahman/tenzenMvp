// `/sitemap.xml` (ADR-007 §7, BR-MKT-06): the sitemap index over the segments in server/seo/sitemap.ts. Cached at the
// edge for 1 h; generated on staging too (proxy.ts adds `X-Robots-Tag: noindex, nofollow`, BR-MKT-04).
import { SITEMAP_CACHE_CONTROL, sitemapIndex, sitemapIndexXml } from "@/server/seo/sitemap";
import { sitemapError, sitemapPreflight, xmlResponse } from "../sitemaps/respond";

export const dynamic = "force-dynamic";

// Security review M2 M-3: the index counts products and suppliers with one timed count(*) each (memoised briefly),
// never by walking the tables; query strings redirect to the bare path; each request spends one `public-read` unit.
export async function GET(req: Request) {
  try {
    const early = await sitemapPreflight(req);
    if (early) return early;
    return xmlResponse(sitemapIndexXml(await sitemapIndex()), SITEMAP_CACHE_CONTROL);
  } catch (e) {
    return sitemapError("index", e);
  }
}
