// 404 bodies for the product and supplier pages (BR-DISC-04, BR-SUP-02, WF-122). Rendered by the segments'
// not-found.tsx (client navigations) and by app/not-found.tsx when the proxy rewrites a document request (SEO-02).
import { PackageX, Search as SearchIcon } from "lucide-react";
import Link from "@/components/link";
import type { ReactNode } from "react";
import { Button, FormField, Input } from "@tenzen/ui";
import { SystemMessage } from "@/components/shell/system-pages";

/**
 * BR-DISC-04 / ADR-007 §4: an unknown product, or one that is not public (archived, removed, never approved, hidden
 * category, unverified supplier while FF_UNVERIFIED_PRODUCT_PAGE is off), answers 404 with a search box. The same body
 * for every case, so existence is not revealed.
 */
export function ProductNotFoundView({
  alternatives,
}: {
  /** Review R-1: suggested products under the search (a server component from the caller). */
  alternatives?: ReactNode;
} = {}) {
  return (
    <>
      <div
        className="mx-auto flex w-full max-w-2xl flex-col items-center gap-6 px-4 py-12 text-center md:py-20"
        data-testid="pdp-not-found"
      >
        <span
          aria-hidden="true"
          className="flex size-14 items-center justify-center rounded-pill bg-slate-teal-100 text-slate-teal-700"
        >
          <PackageX size={28} />
        </span>
        <div className="flex flex-col gap-2">
          <p className="t-label-caps text-ink-muted">404</p>
          <h1 className="t-h1 text-ink">This product isn&apos;t available</h1>
          <p className="t-body text-ink-muted">
            The link may be old, or the product is no longer listed. Search for it or browse similar
            products.
          </p>
        </div>
        <form
          action="/search"
          method="get"
          role="search"
          aria-label="Search products"
          className="flex w-full max-w-lg gap-2"
        >
          <input type="hidden" name="type" value="products" />
          <label htmlFor="pdp-404-q" className="sr-only">
            Search products
          </label>
          <input
            id="pdp-404-q"
            name="q"
            maxLength={100}
            placeholder="Search products"
            className="t-body min-h-11 min-w-0 flex-1 rounded-md border border-line-strong bg-field px-3 max-md:text-[16px] max-md:leading-6 text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
          />
          <Button type="submit" variant="primary">
            <SearchIcon aria-hidden="true" size={16} />
            Search
          </Button>
        </form>
        <div className="flex flex-wrap justify-center gap-3">
          <Button asChild variant="outline">
            <Link href="/#categories">Browse Categories</Link>
          </Button>
          <Button asChild variant="ghost">
            <Link href="/help">Contact Support</Link>
          </Button>
        </div>
      </div>
      {alternatives ? (
        <div className="mx-auto w-full max-w-[1280px] px-4 pb-12 md:px-8">{alternatives}</div>
      ) : null}
    </>
  );
}

/**
 * BR-SUP-02: a suspended, removed or unknown supplier profile is a 404 with a supplier search (WF-122 layout). The page
 * never says why the profile is unavailable, so a suspension is not revealed.
 */
export function SupplierNotFoundView() {
  return (
    <SystemMessage
      code="404"
      title="This supplier profile isn't available"
      testId="not-found"
      actions={
        <div className="flex w-full flex-col gap-4 md:w-[480px]">
          <form
            role="search"
            aria-label="Search suppliers"
            action="/search"
            method="get"
            className="flex flex-col gap-2 text-left md:flex-row md:items-end"
            data-testid="supplier-not-found-search"
          >
            <input type="hidden" name="type" value="suppliers" />
            <div className="min-w-0 flex-1">
              <FormField label="Search suppliers">
                <Input name="q" type="search" required maxLength={100} autoComplete="off" />
              </FormField>
            </div>
            <Button type="submit" variant="primary">
              <SearchIcon aria-hidden="true" size={16} />
              Search
            </Button>
          </form>
          <div className="flex flex-col justify-center gap-3 md:flex-row">
            <Button asChild variant="outline">
              <Link href="/suppliers">Browse Verified Suppliers</Link>
            </Button>
            <Button asChild variant="ghost">
              <Link href="/help">Contact Support</Link>
            </Button>
          </div>
        </div>
      }
    >
      <p>
        The link may be out of date, or the company is no longer listed on Tenzen. Search for
        another supplier or browse the directory.
      </p>
    </SystemMessage>
  );
}
