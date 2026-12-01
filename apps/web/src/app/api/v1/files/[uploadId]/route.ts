// Public asset route (ADR-004, UPL-09): streams a file only when its visibility is `public` (product, company and
// category images, catalogs) and an entity has attached it (review M0 S5 / security L-1). Private, pending, ready-
// but-unattached and deleted files are 404 here; private files go through UPL-05. The Blob store itself is private,
// so raw storage URLs are never exposed. Short cache (no `immutable`): a file can be detached or deleted.
import { ApiError, notFound } from "@/server/http/errors";
import { uuidParam } from "@/server/http/params";
import { clientIp, jsonError, requestIdFrom, type NextRouteContext } from "@/server/http/route";
import { consumeRate } from "@/server/http/rate-limit";
import { downloadFileName, findPublicFile, refOf } from "@/server/services/uploads";
import { FILE_CSP, contentDisposition, driverByName } from "@/server/storage";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx?: NextRouteContext) {
  const requestId = requestIdFrom(req);
  try {
    const params = ctx ? await ctx.params : {};
    const id = uuidParam(typeof params.uploadId === "string" ? params.uploadId : undefined, "File");
    // D-28: its own per-IP class (600/min), separate from the catalogue's `public-read` (120/min).
    const rate = await consumeRate("public-file", `ip:${clientIp(req) ?? "unknown"}`);
    if (rate && !rate.allowed) {
      throw new ApiError("RATE_LIMITED", "Too many requests.", { retryAfterSeconds: rate.resetSeconds }, {
        "Retry-After": String(rate.resetSeconds),
      });
    }
    const f = await findPublicFile(id);
    if (!f) throw notFound("File");
    const bytes = await driverByName(f.driver).read(refOf(f));
    if (!bytes) throw notFound("File");
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": f.mime,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": contentDisposition(f.mime, downloadFileName(f)),
        "X-Content-Type-Options": "nosniff",
        // Security L-2: a served file can never run script or be treated as a page of this origin.
        "Content-Security-Policy": FILE_CSP,
        "Cache-Control": "public, max-age=300, s-maxage=3600",
        ...(f.sha256 ? { ETag: `"${f.sha256}"` } : {}),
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
