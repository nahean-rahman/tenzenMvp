import { assertStyleguideEnabled } from "../guard";
import { PageTitle } from "../section";
import { QuotingDemo } from "./quoting-demo";

export default function QuotingPage() {
  assertStyleguideEnabled();
  return (
    <>
      <PageTitle
        wf="T3-20"
        title="Quoting Components"
        subtitle="Shared M3 components for RFQs and quotations: side-by-side quotation comparison, money field and price lines with an automatic total, version diff, validity and deadline countdowns, the summary rail and the 4-step stepper with preview."
      />
      <QuotingDemo />
    </>
  );
}
