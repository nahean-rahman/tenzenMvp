import { assertStyleguideEnabled } from "../guard";
import { PageTitle } from "../section";
import { RecordsDemo } from "./records-demo";

export default function RecordsPage() {
  assertStyleguideEnabled();
  return (
    <>
      <PageTitle
        wf="T1-06 · T1-07"
        title="Records, Review and Editors"
        subtitle="Shared M1 components: status timeline, conflict banner, document checklist, field diff, rich text editor, media gallery editor and category tree editor. Each demo can switch to its loading, empty, error and disabled states."
      />
      <RecordsDemo />
    </>
  );
}
