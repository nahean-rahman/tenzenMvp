import type { Metadata } from "next";
import { headers } from "next/headers";
import { ProductNotFoundView, SupplierNotFoundView } from "@/components/discovery/not-found-views";
import { Suspense } from "react";
import { UnavailableAlternatives } from "@/components/product/unavailable-alternatives";
import { MarketplaceShell } from "@/components/shell/shells";
import { NotFoundContent } from "@/components/shell/system-pages";
import { notFoundMetadata } from "@/server/seo/metadata";
import { NOT_FOUND_HEADER, parseNotFoundKind } from "@/server/seo/not-found-target";

const TITLES = {
  product: "Product not found",
  supplier: "Supplier not found",
  page: "Page not found",
} as const;

/** SEO-11: "… not found | Tenzen.shop", naming the product or supplier when the proxy says which (SEO-02). */
export async function generateMetadata(): Promise<Metadata> {
  const kind = parseNotFoundKind((await headers()).get(NOT_FOUND_HEADER));
  return notFoundMetadata(TITLES[kind]);
}

/**
 * WF-122: every unknown URL (and every notFound()) renders this with the marketplace header and footer. The proxy
 * rewrites document requests for unavailable products, suppliers, categories, help articles, collections and legal
 * pages here (SEO-02), so they are server-rendered; `x-tz-not-found` picks the product or supplier body
 * (BR-DISC-04, BR-SUP-02).
 */
export default async function NotFound() {
  const kind = parseNotFoundKind((await headers()).get(NOT_FOUND_HEADER));
  return (
    <MarketplaceShell>
      {kind === "product" ? (
        <ProductNotFoundView
          alternatives={
            <Suspense fallback={null}>
              <UnavailableAlternatives />
            </Suspense>
          }
        />
      ) : kind === "supplier" ? (
        <SupplierNotFoundView />
      ) : (
        <NotFoundContent />
      )}
    </MarketplaceShell>
  );
}
