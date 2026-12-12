"use client";
// BR-DISC-19 (approved D-31, B-63, FF_GUEST_RECENTLY_VIEWED) browser side:
// - <GuestViewRecorder>: WF-006 product page, guests only: remembers the product in this browser (≤ 10, newest first).
// - <GuestRecentlyViewed>: WF-003 / WF-004 "Recently viewed" strip for guests, cards from CATL-12 (public products only;
//   stale ids drop out). Renders nothing while loading, when empty or on failure (the strip is optional, as for buyers).
// - <GuestRecentMerge>: after sign-in, a buyer with `account.saved.manage` merges the list into RecentView (RECV-02
//   `{ items }`) once, then the browser copy is cleared. A 4xx (nothing mergeable) also clears it; a network or server
//   failure keeps it for the next page.
import { useEffect, useRef, useState } from "react";
import { guestRecentCards, mergeGuestViews } from "@/components/inquiry/inquiry-api";
import type { ProductCardDto } from "./catalog-view";
import { clearGuestViews, readGuestViews, recordGuestView } from "./guest-recent";
import { RecentlyViewedStrip } from "./search-results";

export function GuestViewRecorder({ productId }: { productId: string }) {
  useEffect(() => {
    recordGuestView(productId);
  }, [productId]);
  return null;
}

export function GuestRecentlyViewed({ currency }: { currency?: string }) {
  const [items, setItems] = useState<ProductCardDto[] | null>(null);
  useEffect(() => {
    const ids = readGuestViews().map((v) => v.productId);
    if (!ids.length) return;
    let live = true;
    void guestRecentCards<ProductCardDto>(ids, currency).then((r) => {
      if (live && r.ok) setItems(r.data?.items ?? []);
    });
    return () => {
      live = false;
    };
  }, [currency]);
  if (!items?.length) return null;
  return <RecentlyViewedStrip items={items} />;
}

export function GuestRecentMerge() {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const now = Date.now();
    // The server refuses future view times; a browser clock running ahead is clamped to now.
    const items = readGuestViews().map((v) => ({
      productId: v.productId,
      viewedAt: new Date(Math.min(Date.parse(v.viewedAt), now)).toISOString(),
    }));
    if (!items.length) return;
    void mergeGuestViews(items).then((r) => {
      if (r.ok || (r.status >= 400 && r.status < 500 && r.status !== 401 && r.status !== 429)) clearGuestViews();
    });
  }, []);
  return null;
}
