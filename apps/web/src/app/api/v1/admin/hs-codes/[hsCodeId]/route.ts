// HS-03 update, HS-04 delete an HS code (D-10 FF_HS_CODE_MAPPING).
import { hsCodeUpdateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { deleteHsCode, updateHsCode } from "@/server/services/hs-codes";

export const dynamic = "force-dynamic";

export const PATCH = flagGate(
  "FF_HS_CODE_MAPPING",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      body: await updateHsCode(session, uuidParam(params.hsCodeId, "HS code"), body, { ip, userAgent }),
    }),
    { auth: "staff", permission: "admin.categories.manage", body: hsCodeUpdateSchema, rateLimit: "write" },
  ),
);

export const DELETE = flagGate(
  "FF_HS_CODE_MAPPING",
  route(
    async ({ session, params, ip, userAgent }) => {
      await deleteHsCode(session, uuidParam(params.hsCodeId, "HS code"), { ip, userAgent });
      return { status: 204 };
    },
    { auth: "staff", permission: "admin.categories.manage", rateLimit: "write" },
  ),
);
