import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { productIdSchema } from "@tenzen/shared";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { ProductAppeal } from "@/components/supplier/products/product-appeal";
import { isEnabled } from "@/server/flags";

export const metadata: Metadata = { title: "Moderation & Appeal | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-043 `/supplier/products/:id/appeal` (D-10: FF_MODERATION_APPEALS; off → 404 like PRD-16). Guard:
 * supplier.products.view to read the decision; appealing needs supplier.products.write (the API decides).
 */
export default async function ProductAppealPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  if (!productIdSchema.safeParse(productId).success) notFound();
  if (!(await isEnabled("FF_MODERATION_APPEALS"))) notFound();
  const r = await guardSupplierPage("supplier.products.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="moderation appeals" />;
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <ProductAppeal productId={productId} workspaceKey={supplierWorkspaceKey(r.ctx)} />
    </div>
  );
}
