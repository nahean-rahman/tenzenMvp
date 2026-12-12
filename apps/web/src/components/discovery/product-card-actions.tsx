"use client";
import { useDisplayUnits } from "@/components/units/display-units";
import Link from "@/components/link";
import { useMemo } from "react";
import { CardGrid, ProductCard } from "@tenzen/ui";
import {
  PRODUCT_CARD_INQUIRY_LABEL,
  useInquiryAction,
  type InquiryTarget,
} from "@/components/inquiry";
import { productCardProps, supplierHref, type ProductCardDto } from "./catalog-view";
import { SaveButton } from "./save-actions";
import { PRIORITY_CARDS } from "./priority";

// Product cards (WF-005) for the homepage (WF-001), category (WF-002) and collection (WF-010) pages: the save heart
// (SAVE-01..03 through SavedItemsProvider) and "Contact Supplier" (UX-10, the product-card label) to the product's
// supplier (INQ-01 through InquiryProvider). Server rules decide who may act.

function ActionProductCard({ p, priority }: { p: ProductCardDto; priority: boolean }) {
  const units = useDisplayUnits();
  const target = useMemo<InquiryTarget>(
    () => ({
      supplier: { id: p.supplier.id, name: p.supplier.name, href: supplierHref(p.supplier) },
      product: { id: p.id, name: p.name, imageUrl: p.thumbnailUrl, unit: p.unit, moq: p.moq },
    }),
    [p],
  );
  const inquiry = useInquiryAction(target, { label: PRODUCT_CARD_INQUIRY_LABEL });
  return (
    <ProductCard
      {...productCardProps(p, units)}
      priority={priority}
      linkComponent={Link}
      saveSlot={<SaveButton type="product" id={p.id} name={p.name} />}
      primaryAction={inquiry}
    />
  );
}

export function ActionProductGrid({
  items,
  label,
  priority = false,
}: {
  items: readonly ProductCardDto[];
  label: string;
  /** The grid is near the top of the page: its first row loads eagerly (PERF B1). */
  priority?: boolean;
}) {
  return (
    <CardGrid kind="products" label={label}>
      {items.map((p, i) => (
        <ActionProductCard key={p.id} p={p} priority={priority && i < PRIORITY_CARDS} />
      ))}
    </CardGrid>
  );
}
