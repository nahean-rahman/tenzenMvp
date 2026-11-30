// Feature-flag gate for endpoints of proposed / D-10 screens (BR-GEN-19, CLAUDE.md "behind a named feature flag that
// is off"): while the flag is off the endpoint does not exist, so every caller gets 404 NOT_FOUND before any session,
// validation or ownership work runs (an unauthenticated caller learns nothing either).
import type { FlagKey } from "@tenzen/shared";
import { isEnabled } from "../flags";
import { ApiError } from "./errors";
import { jsonError, requestIdFrom, type NextRouteContext } from "./route";

type Handler = (req: Request, ctx?: NextRouteContext) => Promise<Response>;

export function flagGate(key: FlagKey, handler: Handler): Handler {
  return async (req, ctx) => {
    if (!(await isEnabled(key))) return jsonError(new ApiError("NOT_FOUND", "Resource not found."), requestIdFrom(req));
    return handler(req, ctx);
  };
}
