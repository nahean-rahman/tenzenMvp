// Review R-1: "You might also like" on the unavailable-product 404 (WF-006 unavailable state, ADR-007 §4). Server
// component: loads the featured public products and renders the shared product cards (save heart + Contact Supplier).
// The response stays HTTP 404 + noindex; a failed read renders nothing rather than breaking the 404 page.
import { ActionProductGrid } from "@/components/discovery/product-card-actions";
import { SavedItemsProvider } from "@/components/discovery/save-actions";
import { loadDiscoveryViewers } from "@/components/discovery/supplier-data";
import { InquiryProvider } from "@/components/inquiry";
import { loadUnavailableAlternatives } from "./product-data";

export async function UnavailableAlternatives() {
  const [items, viewers] = await Promise.all([
    loadUnavailableAlternatives(),
    loadDiscoveryViewers(),
  ]);
  if (items.length === 0) return null;
  return (
    <SavedItemsProvider viewer={viewers.save}>
      <InquiryProvider viewer={viewers.inquiry}>
        <section
          aria-labelledby="pdp-404-alternatives"
          className="flex w-full flex-col gap-4 text-left"
          data-testid="pdp-not-found-alternatives"
        >
          <h2 id="pdp-404-alternatives" className="t-h2 text-ink">
            You might also like
          </h2>
          <ActionProductGrid items={items} label="Products you might also like" />
        </section>
      </InquiryProvider>
    </SavedItemsProvider>
  );
}
