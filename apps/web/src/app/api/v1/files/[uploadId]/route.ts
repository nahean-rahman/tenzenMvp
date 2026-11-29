// Public asset route (ADR-004): streams a file only when its visibility is `public` (product, company and
// category images, catalogs) and it is ready or attached. Private files are 404 here; they go through UPL-05.
// The Blob store itself is private, so raw storage URLs are never exposed.
import { ApiError, notFound } from "@/server/http/errors";
import { uuidParam } from "@/server/http/params";
import { clientIp, jsonError, requestIdFrom, type NextRouteContext } from "@/server/http/route";
import { consumeRate } from "@/server/http/rate-limit";
import { findPublicFile, refOf } from "@/server/services/uploads";
import { driverByName } from "@/server/storage";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx?: NextRouteContext) {
  const requestId = requestIdFrom(req);
  try {
    const params = ctx ? await ctx.params : {};
    const id = uuidParam(typeof params.uploadId === "string" ? params.uploadId : undefined, "File");
    const rate = await consumeRate("public-read", `ip:${clientIp(req) ?? "unknown"}`);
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
        "Content-Disposition": f.mime.startsWith("image/") ? "inline" : `attachment; filename="file.pdf"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=3600, s-maxage=86400, immutable",
        ...(f.sha256 ? { ETag: `"${f.sha256}"` } : {}),
        "X-Request-Id": requestId,
      },
    });
  } catch (e) {
    return jsonError(e instanceof ApiError ? e : new ApiError("INTERNAL_ERROR", "File unavailable."), requestId);
  }
}
