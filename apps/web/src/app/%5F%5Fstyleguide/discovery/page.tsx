import { Suspense } from "react";
import { assertStyleguideEnabled } from "../guard";
import { PageTitle } from "../section";
import { DiscoveryDemo } from "./discovery-demo";

export default function DiscoveryPage() {
  assertStyleguideEnabled();
  return (
    <>
      <PageTitle
        wf="T2-07 · T2-08"
        title="Public Discovery Components"
        subtitle="Shared M2 marketplace components: product and supplier cards, filters, sort, view toggle, crawlable pagination, active filter chips, no-results state, search with suggestions, hero, section headers, category tiles, image gallery, tiered prices, mobile sticky action bar and the trust panel."
      />
      <Suspense>
        <DiscoveryDemo />
      </Suspense>
    </>
  );
}
