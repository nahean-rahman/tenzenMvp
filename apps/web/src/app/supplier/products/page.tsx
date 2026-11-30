import type { Metadata } from "next";
import { can, PRODUCT_STATUSES } from "@tenzen/shared";
import { SupplierPageDenied, guardSupplierPage } from "@/components/supplier/page-guard";
import { ProductList } from "@/components/supplier/products/product-list";
import type { ProductStatus } from "@/components/supplier/api";
import { isEnabled } from "@/server/flags";

export const metadata: Metadata = { title: "Products | Tenzen.shop" };
export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * WF-038 `/supplier/products` (PRD-01, PRD-05..11). Guard: supplier.products.view (every supplier role). Add / edit /
 * duplicate need supplier.products.write (Owner, Manager, Sales); archive, delete, bulk and CSV import need
 * supplier.products.manage (Owner, Manager). The API enforces the same keys and the company on every call.
 */
export default async function SupplierProductsPage({ searchParams }: { searchParams: Search }) {
  const r = await guardSupplierPage("supplier.products.view");
  if (r.status === "layout") return null;
  if (r.status === "denied") return <SupplierPageDenied resource="products" />;
  const sp = await searchParams;
  const raw = typeof sp.status === "string" ? sp.status : null;
  const initialStatus = raw && (PRODUCT_STATUSES as readonly string[]).includes(raw) ? (raw as ProductStatus) : null;
  return (
    <div className="mx-auto w-full max-w-(--layout-content-max)">
      <ProductList
        canWrite={can(r.ctx.principal, "supplier.products.write")}
        canManage={can(r.ctx.principal, "supplier.products.manage")}
        importEnabled={await isEnabled("FF_PRODUCT_CSV_IMPORT")}
        initialStatus={initialStatus}
      />
    </div>
  );
}
