// `/sitemaps/<segment>.xml` (ADR-007 §7, BR-MKT-06): one <urlset> per segment — static, categories, products-<n>,
// suppliers-<n>, help, collections (FF_COLLECTIONS). Unknown files, chunks past the end and a flagged-off segment are
// 404. Every catalogue URL passes the BR-DISC-05 predicate (via sitemapEntries / CATL-10 / HELP-01).
import {
  SITEMAP_CACHE_CONTROL,
  parseSegmentFile,
  segmentUrls,
  urlsetXml,
} from "@/server/seo/sitemap";
import { sitemapError, sitemapNotFound, sitemapPreflight, xmlResponse } from "../respond";

export const dynamic = "force-dynamic";

// Security review M2 M-3: query strings redirect to the bare path, each request spends one `public-read` unit, a chunk
// past the end is a 404 before any row is read (count(*) under the statement timeout), and 404s are cached for 5 min.
export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  const segment = parseSegmentFile((await params).file);
  if (!segment) return sitemapNotFound();
  try {
    const early = await sitemapPreflight(req);
    if (early) return early;
    const urls = await segmentUrls(segment);
    return urls ? xmlResponse(urlsetXml(urls), SITEMAP_CACHE_CONTROL) : sitemapNotFound();
  } catch (e) {
    return sitemapError(segment.kind, e);
  }
}
