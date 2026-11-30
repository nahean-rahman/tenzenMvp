import type { Metadata } from "next";
import { SupplierNotFoundView } from "@/components/discovery/not-found-views";
import { notFoundMetadata } from "@/server/seo/metadata";

// SEO-11: the 404 title names what was not found (the boundary's metadata is what Next renders, not the page's).
export const metadata: Metadata = notFoundMetadata("Supplier not found");

/** BR-SUP-02: client navigations to an unavailable profile (document requests are rewritten by the proxy, SEO-02). */
export default function SupplierNotFound() {
  return <SupplierNotFoundView />;
}
