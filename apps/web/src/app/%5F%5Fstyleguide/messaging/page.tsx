import { assertStyleguideEnabled } from "../guard";
import { PageTitle } from "../section";
import { MessagingDemo } from "./messaging-demo";

export default function MessagingPage() {
  assertStyleguideEnabled();
  return (
    <>
      <PageTitle
        wf="T3-21"
        title="Messaging & Trade Components"
        subtitle="Shared M3 components for inquiries, RFQs and quotations: message thread and composer with internal notes, the split-pane inbox row with the 24 h reply indicator, the supplier RFQ opportunity card with the verified-to-quote lock, reason dialogs for every quoting action and the trade status badges."
      />
      <MessagingDemo />
    </>
  );
}
