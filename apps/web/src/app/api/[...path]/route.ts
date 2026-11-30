// Fallback for /api paths that match no route. Without it, Vercel answers POST/PUT/PATCH/DELETE on an unknown API
// path with the HTML not-found page and status 200 (seen on the PR #5 preview, 30 Nov 2026); GET already returned 404.
// Every method gets the standard JSON 404 from the error model. Specific routes (including /api/auth/[...all])
// always take precedence over this catch-all.
import { ApiError } from "@/server/http/errors";
import { jsonError, requestIdFrom } from "@/server/http/route";

export const dynamic = "force-dynamic";

function notFound(req: Request): Response {
  return jsonError(new ApiError("NOT_FOUND", "This API endpoint does not exist."), requestIdFrom(req));
}

export const GET = notFound;
export const HEAD = notFound;
export const POST = notFound;
export const PUT = notFound;
export const PATCH = notFound;
export const DELETE = notFound;
export const OPTIONS = notFound;
