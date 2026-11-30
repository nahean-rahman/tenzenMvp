import { assertStyleguideEnabled } from "../guard";
import { PageTitle } from "../section";
import { TablesDemo } from "./tables-demo";

export default function TablesPage() {
  assertStyleguideEnabled();
  return (
    <>
      <PageTitle
        wf="WF-127"
        title="Table Examples and Column Toggles"
        subtitle="Data tables share one pattern: teal-tint header, mono IDs, right-aligned numbers, sortable headers and a card list below 768px."
      />
      <TablesDemo />
    </>
  );
}
