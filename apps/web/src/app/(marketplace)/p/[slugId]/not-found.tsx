import type { Metadata } from "next";
import { Suspense } from "react";
import { ProductNotFoundView } from "@/components/discovery/not-found-views";
import { UnavailableAlternatives } from "@/components/product/unavailable-alternatives";
import { notFoundMetadata } from "@/server/seo/metadata";

// SEO-11: the 404 title names what was not found (the boundary's metadata is what Next renders, not the page's).
export const metadata: Metadata = notFoundMetadata("Product not found");

/** BR-DISC-04: client navigations to a non-public product (document requests are rewritten by the proxy, SEO-02). */
export default function ProductNotFound() {
  return (
    <ProductNotFoundView
      alternatives={
        <Suspense fallback={null}>
          <UnavailableAlternatives />
        </Suspense>
      }
    />
  );
}
