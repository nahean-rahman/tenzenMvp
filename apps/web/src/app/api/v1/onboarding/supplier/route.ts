// SONB-01 start supplier registration, SONB-02 saved progress, SONB-03 save a step (WF-031..033).
import { supplierCompanyBasicsSchema, supplierOnboardingStepSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import {
  getSupplierOnboarding,
  saveSupplierOnboardingStep,
  startSupplierOnboarding,
} from "@/server/services/supplier-company";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({
    status: 201,
    body: await startSupplierOnboarding(session, body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "account.profile.manage",
    body: supplierCompanyBasicsSchema,
    rateLimit: "write",
    operationId: "startSupplierOnboarding",
    idempotency: "optional",
  },
);

export const GET = route(async ({ session }) => ({ body: await getSupplierOnboarding(session) }), {
  auth: "user",
  permission: "supplier.company.legal.manage",
  rateLimit: "read",
});

export const PATCH = route(
  async ({ session, body, ip, userAgent }) => ({
    body: await saveSupplierOnboardingStep(session, body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.company.legal.manage",
    body: supplierOnboardingStepSchema,
    rateLimit: "write",
  },
);
