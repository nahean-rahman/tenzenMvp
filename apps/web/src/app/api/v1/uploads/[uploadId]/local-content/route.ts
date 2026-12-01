// Local storage driver only (development and test without BLOB_READ_WRITE_TOKEN; 404 on staging and production, N4).
// PUT: the browser uploads the bytes with the HMAC client token from UPL-01 (stand-in for the Vercel Blob
//      client PUT). GET: the short-lived signed URL UPL-05 redirects to.
// Both are token-authorised (no cookie), single-file, and refuse when the record is not on the local driver.
import { db } from "@/server/db";
import { ApiError, notFound, unauthenticated, validationFailed } from "@/server/http/errors";
import { uuidParam } from "@/server/http/params";
import { jsonError, jsonResponse, requestIdFrom, type NextRouteContext } from "@/server/http/route";
import { downloadFileName } from "@/server/services/uploads";
import { FILE_CSP, contentDisposition, localDriver, localDriverAllowed, verifyLocalToken } from "@/server/storage";

export const dynamic = "force-dynamic";

async function load(ctx: NextRouteContext | undefined) {
  if (!localDriverAllowed()) throw notFound("Upload");
  const params = ctx ? await ctx.params : {};
  const id = uuidParam(typeof params.uploadId === "string" ? params.uploadId : undefined, "Upload");
  const f = await db().fileObject.findUnique({ where: { id } });
  if (!f || f.deletedAt || f.driver !== "local") throw notFound("Upload");
  return f;
}

async function readCapped(req: Request, max: number): Promise<Uint8Array> {
  const declared = Number(req.headers.get("content-length") ?? "NaN");
  const tooBig = () =>
    validationFailed([{ path: "sizeBytes", code: "too_big", message: `Upload at most ${max} bytes.` }], "The file is larger than declared.");
  if (Number.isFinite(declared) && declared > max) throw tooBig();
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw tooBig();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export async function PUT(req: Request, ctx?: NextRouteContext) {
  const requestId = requestIdFrom(req);
  try {
    const f = await load(ctx);
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token || !verifyLocalToken("put", f.id, f.storageKey, token)) throw unauthenticated("invalid_upload_token", "The upload link is invalid or expired.");
    if (f.status !== "pending") {
      throw new ApiError("CONFLICT", "This upload is already complete.", { reason: "invalid_state_transition", currentStatus: f.status });
    }
    const type = (req.headers.get("content-type") ?? "").split(";")[0]!.trim();
    if (type && type !== f.mime) {
      throw validationFailed([{ path: "contentType", code: "content_type_mismatch", message: `Expected ${f.mime}.` }]);
    }
    const bytes = await readCapped(req, f.sizeBytes);
    await localDriver.write({ id: f.id, storageKey: f.storageKey, access: f.visibility }, bytes);
    return jsonResponse({ pathname: f.storageKey, size: bytes.byteLength }, 200, requestId);
  } catch (e) {
    return jsonError(e instanceof ApiError ? e : new ApiError("INTERNAL_ERROR", "Upload failed."), requestId);
  }
}

export async function GET(req: Request, ctx?: NextRouteContext) {
  const requestId = requestIdFrom(req);
  try {
    const f = await load(ctx);
    const token = new URL(req.url).searchParams.get("token") ?? "";
    if (!verifyLocalToken("get", f.id, f.storageKey, token)) throw notFound("Upload");
    const bytes = await localDriver.read({ id: f.id, storageKey: f.storageKey, access: f.visibility });
    if (!bytes) throw notFound("Upload");
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": f.mime,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": contentDisposition(f.mime, downloadFileName(f)),
        "X-Content-Type-Options": "nosniff",
        // Security L-2: a served file can never run script or be treated as a page of this origin.
        "Content-Security-Policy": FILE_CSP,
        "Cache-Control": "private, no-store",
        "X-Request-Id": requestId,
      },
    });
  } catch (e) {
    return jsonError(e instanceof ApiError ? e : new ApiError("INTERNAL_ERROR", "Download failed."), requestId);
  }
}
