// Public asset route (ADR-004, UPL-09): streams a file only when its visibility is `public` (product, company and
// category images, catalogs) and an entity has attached it (review M0 S5 / security L-1). Private, pending, ready-
// but-unattached and deleted files are 404 here; private files go through UPL-05. The Blob store itself is private,
// so raw storage URLs are never exposed. Short cache (no `immutable`): a file can be detached or deleted.
// T4-F7: `?w=320|640|1200` serves the WebP rendition of a public image when it exists, else the original; the
// visibility decision is the same `findPublicFile` call, so `w` never reaches a file that is 404 without it.
import { publicFileQuerySchema } from "@tenzen/shared";
import { hasRenditions, readRendition, RENDITION_MIME } from "@/server/images/renditions";
import { ApiError, notFound, validationFailed, zodIssues } from "@/server/http/errors";
import { uuidParam } from "@/server/http/params";
import { clientIp, jsonError, requestIdFrom, searchParamsObject, type NextRouteContext } from "@/server/http/route";
import { consumeRate } from "@/server/http/rate-limit";
import { downloadFileName, findPublicFile, refOf } from "@/server/services/uploads";
import { FILE_CSP, contentDisposition, driverByName } from "@/server/storage";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx?: NextRouteContext) {
  const requestId = requestIdFrom(req);
  try {
    const params = ctx ? await ctx.params : {};
    const id = uuidParam(typeof params.uploadId === "string" ? params.uploadId : undefined, "File");
    const query = publicFileQuerySchema.safeParse(searchParamsObject(new URL(req.url).searchParams));
    if (!query.success) throw validationFailed(zodIssues(query.error));
    const width = query.data.w;
    // D-28: its own per-IP class (600/min), separate from the catalogue's `public-read` (120/min).
    const rate = await consumeRate("public-file", `ip:${clientIp(req) ?? "unknown"}`);
    if (rate && !rate.allowed) {
      throw new ApiError("RATE_LIMITED", "Too many requests.", { retryAfterSeconds: rate.resetSeconds }, {
        "Retry-After": String(rate.resetSeconds),
      });
    }
    const f = await findPublicFile(id);
    if (!f) throw notFound("File");
    const storage = driverByName(f.driver);
    const rendition = width && hasRenditions(f) ? await readRendition(storage, refOf(f), width) : null;
    const bytes = rendition ?? (await storage.read(refOf(f)));
    if (!bytes) throw notFound("File");
    const mime = rendition ? RENDITION_MIME : f.mime;
    const name = rendition ? downloadFileName(f).replace(/(\.[A-Za-z0-9]+)?$/, `-${width}w.webp`) : downloadFileName(f);
    const etag = f.sha256 ? (rendition ? `"${f.sha256}-w${width}"` : `"${f.sha256}"`) : null;
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": contentDisposition(mime, name),
        "X-Content-Type-Options": "nosniff",
        // Security L-2: a served file can never run script or be treated as a page of this origin.
        "Content-Security-Policy": FILE_CSP,
        "Cache-Control": "public, max-age=300, s-maxage=3600",
        ...(etag ? { ETag: etag } : {}),
        // Perf N5: the bytes vary only by encoding. Next 16 still adds its own router `Vary` line for every app route
        // (base-server setVaryHeader, before the handler runs) and a handler cannot remove it: KNOWN_ISSUES.
        Vary: "Accept-Encoding",
        "X-Request-Id": requestId,
      },
    });
  } catch (e) {
    return jsonError(e instanceof ApiError ? e : new ApiError("INTERNAL_ERROR", "File unavailable."), requestId);
  }
}
