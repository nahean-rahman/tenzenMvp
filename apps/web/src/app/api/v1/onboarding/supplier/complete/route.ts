// SONB-04: accept the supplier terms and finish registration (WF-033).
import { supplierOnboardingCompleteSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { completeSupplierOnboarding } from "@/server/services/supplier-company";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, ip, userAgent }) => ({ body: await completeSupplierOnboarding(session, { ip, userAgent }) }),
  {
    auth: "user",
    permission: "supplier.company.legal.manage",
    body: supplierOnboardingCompleteSchema,
    rateLimit: "write",
  },
);
