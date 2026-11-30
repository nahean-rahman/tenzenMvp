// `/sitemaps/<segment>.xml` (ADR-007 §7, BR-MKT-06): one <urlset> per segment — static, categories, products-<n>,
// suppliers-<n>, help, collections (FF_COLLECTIONS). Unknown files, chunks past the end and a flagged-off segment are
// 404. Every catalogue URL passes the BR-DISC-05 predicate (via sitemapEntries / CATL-10 / HELP-01).
import {
  SITEMAP_CACHE_CONTROL,
  parseSegmentFile,
  segmentUrls,
  urlsetXml,
} from "@/server/seo/sitemap";
import { sitemapError, xmlResponse } from "../respond";

export const dynamic = "force-dynamic";

const notFound = () =>
  new Response("Not found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const segment = parseSegmentFile((await params).file);
  if (!segment) return notFound();
  try {
    const urls = await segmentUrls(segment);
    return urls ? xmlResponse(urlsetXml(urls), SITEMAP_CACHE_CONTROL) : notFound();
  } catch (e) {
    return sitemapError(segment.kind, e);
  }
}
