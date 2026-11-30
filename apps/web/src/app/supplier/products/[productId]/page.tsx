import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { productIdSchema } from "@tenzen/shared";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";
import { ProductDetail } from "@/components/supplier/products/product-detail";
import { isEnabled } from "@/server/flags";

export const metadata: Metadata = { title: "Product | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-039 `/supplier/products/:id` (PRD-03, PRD-10, PRD-05..09). Guard: supplier.products.view. Another company's
 * product is a 404 from the API (ownership: product.supplier = caller's company), shown as "not found".
 */
export default async function ProductDetailPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  if (!productIdSchema.safeParse(productId).success) notFound();
  const r = await guardSupplierPage("supplier.products.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="products" />;
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <ProductDetail productId={productId} appealsEnabled={await isEnabled("FF_MODERATION_APPEALS")} />
    </div>
  );
}
