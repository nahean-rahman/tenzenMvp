"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { ViewToggle, type ResultsView } from "@tenzen/ui";

/**
 * Grid / List switch for the supplier directory (WF-008). The view lives in the URL (`view=list`; grid is the bare
 * default), so it is shareable and the server renders the chosen layout. Filters, sort and page are kept.
 */
export function SupplierViewToggle({ view }: { view: ResultsView }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [, startTransition] = useTransition();
  return (
    <ViewToggle
      value={view}
      onValueChange={(v) => {
        const sp = new URLSearchParams(searchParams.toString());
        if (v === "list") sp.set("view", "list");
        else sp.delete("view");
        const qs = sp.toString();
        startTransition(() =>
          router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }),
        );
      }}
    />
  );
}
