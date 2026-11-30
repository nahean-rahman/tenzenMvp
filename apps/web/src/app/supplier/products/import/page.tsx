import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  SupplierPageDenied,
  guardSupplierPage,
  supplierWorkspaceKey,
} from "@/components/supplier/page-guard";
import { ProductImport } from "@/components/supplier/products/product-import";
import { isEnabled } from "@/server/flags";

export const metadata: Metadata = { title: "Bulk Product Upload | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * WF-042 `/supplier/products/import` (D-10: FF_PRODUCT_CSV_IMPORT; off → 404 like the API). Guard:
 * supplier.products.manage (Owner, Manager; spec 12).
 */
export default async function ProductImportPage() {
  if (!(await isEnabled("FF_PRODUCT_CSV_IMPORT"))) notFound();
  const r = await guardSupplierPage("supplier.products.manage");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="bulk product upload" />;
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <ProductImport workspaceKey={supplierWorkspaceKey(r.ctx)} />
    </div>
  );
}
