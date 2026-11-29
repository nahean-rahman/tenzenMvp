import { assertStyleguideEnabled } from "../guard";
import { PageTitle } from "../section";
import { ComponentsDemo } from "./components-demo";

export default function ComponentsPage() {
  assertStyleguideEnabled();
  return (
    <>
      <PageTitle
        wf="WF-126"
        title="Component Showcase"
        subtitle="Live design-system components: buttons, inputs, selects, date pickers, navigation, status badges, and the feedback and overlay patterns (WF-117 to WF-121)."
      />
      <ComponentsDemo />
    </>
  );
}
