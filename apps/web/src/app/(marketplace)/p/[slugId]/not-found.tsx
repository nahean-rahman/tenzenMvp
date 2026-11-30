import { PackageX, Search as SearchIcon } from "lucide-react";
import Link from "next/link";
import { Button } from "@tenzen/ui";

/**
 * BR-DISC-04 / ADR-007 §4: an unknown product, or one that is not public (archived, removed, never approved, hidden
 * category, unverified supplier while FF_UNVERIFIED_PRODUCT_PAGE is off), answers 404 with a search box. The same body
 * for every case, so existence is not revealed.
 */
export default function ProductNotFound() {
  return (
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
          className="t-body min-h-11 min-w-0 flex-1 rounded-md border border-line-strong bg-field px-3 text-ink focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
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
  );
}
