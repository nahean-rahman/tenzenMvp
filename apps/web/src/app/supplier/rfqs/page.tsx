import type { Metadata } from "next";
import { RfqFeedPage } from "@/components/supplier/rfqs/feed-page";
import { privateMetadata } from "@/server/seo/metadata";

export const metadata: Metadata = privateMetadata("RFQ Opportunities");
export const dynamic = "force-dynamic";

/**
 * WF-046 `/supplier/rfqs` (SRFQ-01 feed, SRFQ-03…06 save / not interested; spec 05 §8). Guard and gating:
 * components/supplier/rfqs/feed-page.tsx (`supplier.rfqs.view`; reachable directly while FF_RELEASE_M3_QUOTING is
 * off, ADR-007 §8).
 */
export default function Page() {
  return <RfqFeedPage mode="feed" />;
}
