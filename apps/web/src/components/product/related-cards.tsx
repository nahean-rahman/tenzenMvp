"use client";
import Link from "@/components/link";
import {
  ProductCard,
  SupplierCard,
  type ProductCardProps,
  type SupplierCardProps,
} from "@tenzen/ui";
import {
  PRODUCT_CARD_INQUIRY_LABEL,
  useInquiryAction,
  type InquiryTarget,
} from "@/components/inquiry";

type ProductCardData = Omit<
  ProductCardProps,
  "variant" | "saveSlot" | "primaryAction" | "secondaryAction" | "linkComponent"
>;
type SupplierCardData = Omit<
  SupplierCardProps,
  "saveSlot" | "primaryAction" | "secondaryAction" | "linkComponent"
>;

/** Related product card (WF-006 "Similar Products") with "Contact Supplier" opening the shared inquiry modal. */
export function InquiryProductCard({
  card,
  target,
}: {
  card: ProductCardData;
  target: InquiryTarget;
}) {
  const action = useInquiryAction(target, { label: PRODUCT_CARD_INQUIRY_LABEL });
  return <ProductCard {...card} primaryAction={action} linkComponent={Link} />;
}

/** Similar supplier card: "Send Inquiry" (shared modal) and "View Profile". */
export function InquirySupplierCard({
  card,
  target,
}: {
  card: SupplierCardData;
  target: InquiryTarget;
}) {
  const action = useInquiryAction(target);
  return (
    <SupplierCard
      {...card}
      primaryAction={action}
      secondaryAction={{ label: "View Profile", href: card.href }}
      linkComponent={Link}
    />
  );
}
