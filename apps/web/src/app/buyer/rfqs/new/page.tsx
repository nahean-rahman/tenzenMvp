import type { Metadata } from "next";
import { rfqIdSchema, supplierIdSchema, type Currency } from "@tenzen/shared";
import { BuyerPageDenied, buyerWorkspaceKey, guardBuyerPage } from "@/components/buyer/page-guard";
import { RfqCreateScreen } from "@/components/rfq/rfq-create-screen";
import { prefillCountry, prefillQuantity } from "@/components/rfq/rfq-model";
import { countryOptions } from "@/lib/countries";
import { privateMetadata } from "@/server/seo/metadata";

export const metadata: Metadata = privateMetadata("Create RFQ");
export const dynamic = "force-dynamic";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

/**
 * WF-014 / WF-015 `/buyer/rfqs/new` (spec 04 §9 four steps + Preview, CTO D1). Server guard: the buyer layout
 * (sign-in redirect with `?next=`, so a guest resumes here after signing in, BR-AUTH-16 / BR-RFQ-17; supplier-only
 * and staff users see its denial), then `buyer.rfqs.write` (Owner, Manager; a Viewer sees this page's denial).
 * RFQ-01/02/03 enforce the same on the server. Query: `draft=RFQ-…` (reopen a draft, incl. the INQ-08 prefill),
 * `step=1..5`, `supplier=SUP-…` (invite pre-selection), `category=<slug>`, `q=` (the M2 "Post RFQ" context),
 * `quantity=` / `destination=` (the home RFQ band; carried only when valid for the Quantity / Destination country fields).
 * Reachable directly while FF_RELEASE_M3_QUOTING is off: the switch only hides entry points (ADR-007 §8).
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const r = await guardBuyerPage("buyer.rfqs.write");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <BuyerPageDenied resource="creating RFQs" />;
  const sp = await searchParams;
  // A malformed draft id is still looked up, so the page shows "We couldn't find that draft" instead of a blank form.
  const rawDraft = one(sp.draft)?.slice(0, 40) || null;
  const draft = rfqIdSchema.safeParse(rawDraft);
  const supplier = supplierIdSchema.safeParse(one(sp.supplier));
  const category = one(sp.category);
  const q = one(sp.q)?.trim() ?? "";
  const countries = countryOptions();
  const step = Number(one(sp.step) ?? "1");
  const currency: Currency = r.ctx.user.currency === "BDT" ? "BDT" : "USD";
  return (
    <RfqCreateScreen
      draftId={draft.success ? draft.data : rawDraft}
      prefill={{
        supplierId: supplier.success ? supplier.data : null,
        categorySlug: category && /^[a-z0-9-]{1,120}$/.test(category) ? category : null,
        title: q.length >= 1 && q.length <= 200 ? q : null,
        quantity: prefillQuantity(one(sp.quantity)),
        destinationCountry: prefillCountry(one(sp.destination), countries),
      }}
      defaultCurrency={currency}
      workspaceKey={buyerWorkspaceKey(r.ctx)}
      initialStep={Number.isInteger(step) && step >= 1 && step <= 5 ? step - 1 : 0}
      readOnly={!!r.ctx.impersonation}
      countries={countries}
    />
  );
}
