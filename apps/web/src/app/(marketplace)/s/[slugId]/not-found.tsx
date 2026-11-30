import { Search as SearchIcon } from "lucide-react";
import Link from "next/link";
import { Button, FormField, Input } from "@tenzen/ui";
import { SystemMessage } from "@/components/shell/system-pages";

/**
 * BR-SUP-02: a suspended, removed or unknown supplier profile is a 404 with a supplier search (WF-122 layout). The page
 * never says why the profile is unavailable, so a suspension is not revealed.
 */
export default function SupplierNotFound() {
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
