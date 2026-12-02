import { assertStyleguideEnabled } from "../guard";
import { PageTitle } from "../section";
import { FulfilmentDemo } from "./fulfilment-demo";

export default function FulfilmentPage() {
  assertStyleguideEnabled();
  return (
    <>
      <PageTitle
        wf="T4-14"
        title="Shipment & Document Components"
        subtitle="Shared M4 components for shipping and delivery: the shipment tracker with carrier link, ETA and exception flags, shipment event and delay fields, the document list with versions and zip download, the delivery confirmation dialog, confirm dialogs for every order intervention, exception chips and KPI tiles."
      />
      <FulfilmentDemo />
    </>
  );
}
