import { assertStyleguideEnabled } from "../guard";
import { PageTitle } from "../section";
import { MoneyTrustDemo } from "./money-trust-demo";

export default function MoneyTrustPage() {
  assertStyleguideEnabled();
  return (
    <>
      <PageTitle
        wf="T5-14"
        title="Money, Trust & Support Components"
        subtitle="Shared M5 components: masked amounts, clearance eligibility and the two-person settlement approval; dispute, ticket and SLA badges; KPI tiles and charts; the audit JSON diff; the notification type filter; evidence, case thread and case timeline; the support queue board and knowledge-base cards."
      />
      <MoneyTrustDemo />
    </>
  );
}
