import { InlineAlert } from "@tenzen/ui";

/**
 * BR-SUP-06 (B-25, FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS): shown across the Supplier Portal while the company is
 * suspended. The server enforces the limits; this only explains them.
 */
export function SuspendedSupplierBanner() {
  return (
    <div className="mb-6" data-testid="supplier-suspended-banner">
      <InlineAlert tone="warning" title="Your company is suspended">
        You can still work on active orders, shipments, disputes, finance and support tickets. Products, quotations,
        inquiry replies, the company profile, the team and verification documents are read-only until Tenzen
        reinstates your company.
      </InlineAlert>
    </div>
  );
}
