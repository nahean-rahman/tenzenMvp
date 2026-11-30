import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { productIdSchema } from "@tenzen/shared";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { ProductForm } from "@/components/supplier/products/product-form";
import { countryOptions } from "@/lib/countries";

export const metadata: Metadata = { title: "Edit Product | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-041 `/supplier/products/:id/edit` (PRD-03, PRD-04, PRD-05). Guard: supplier.products.write. Editing a live
 * product edits its working revision; the live version stays until moderation approves (BR-PRD-03).
 */
export default async function EditProductPage({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  if (!productIdSchema.safeParse(productId).success) notFound();
  const r = await guardSupplierPage("supplier.products.write");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="editing products" />;
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <ProductForm productId={productId} workspaceKey={supplierWorkspaceKey(r.ctx)} countries={countryOptions()} />
    </div>
  );
}
