import type { Metadata } from "next";
import { RfqFeedPage } from "@/components/supplier/rfqs/feed-page";
import { privateMetadata } from "@/server/seo/metadata";

export const metadata: Metadata = privateMetadata("Saved RFQs");
export const dynamic = "force-dynamic";

/**
 * Spec-only `/supplier/rfqs/saved` (F-RFQ-06; SRFQ-01 `saved=true`, per user, any status the company may still see).
 * Guard and gating: components/supplier/rfqs/feed-page.tsx (`supplier.rfqs.view`; ADR-007 §8).
 */
export default function Page() {
  return <RfqFeedPage mode="saved" />;
}
