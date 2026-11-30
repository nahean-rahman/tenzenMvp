import type { Metadata } from "next";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { ProductForm } from "@/components/supplier/products/product-form";
import { countryOptions } from "@/lib/countries";

export const metadata: Metadata = { title: "Add Product | Tenzen.shop" };
export const dynamic = "force-dynamic";

/** WF-040 `/supplier/products/new` (PRD-02, PRD-04, PRD-05). Guard: supplier.products.write (Owner, Manager, Sales). */
export default async function NewProductPage() {
  const r = await guardSupplierPage("supplier.products.write");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="adding products" />;
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <ProductForm productId={null} workspaceKey={supplierWorkspaceKey(r.ctx)} countries={countryOptions()} />
    </div>
  );
}
