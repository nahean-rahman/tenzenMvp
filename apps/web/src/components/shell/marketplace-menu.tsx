"use client";
import { ChevronDown, Menu } from "lucide-react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useState, type MouseEvent } from "react";
import { Button, Drawer, IconButton } from "@tenzen/ui";
import type { CollectionLink } from "./collections-menu";
import { categoryHref } from "./mega-menu";
import type { MarketplaceGates } from "./nav-config";
import type { CategoryNode } from "./types";

const linkClass =
  "t-body flex min-h-11 items-center rounded-md px-2 text-ink hover:bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent";

/**
 * WF-111 marketplace hamburger drawer (below 768px): categories from CAT-01, live collections (CATL-10, FF_COLLECTIONS)
 * and the main marketplace links. "Post an RFQ" only while FF_RELEASE_M3_QUOTING is on (D2) and the caller may post
 * one (`postRfq`: visitors and buyers with buyer.rfqs.write, M3 D4); "Featured suppliers" only while
 * FF_FEATURED_SUPPLIERS_HUB is on.
 */
export function MarketplaceMenu({
  categories,
  signedIn,
  gates,
  postRfq = !signedIn,
  collections = [],
}: {
  categories: CategoryNode[] | null;
  signedIn: boolean;
  gates: MarketplaceGates;
  postRfq?: boolean;
  collections?: CollectionLink[];
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  // Close once a link inside the drawer is followed.
  const closeOnLink = (e: MouseEvent) => {
    if ((e.target as Element).closest("a")) setOpen(false);
  };

  return (
    <>
      <IconButton
        label="Open menu"
        icon={<Menu size={22} />}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        data-testid="marketplace-menu-open"
      />
      <Drawer open={open} onOpenChange={setOpen} title="Menu">
        <div
          className="flex flex-col gap-6"
          data-testid="marketplace-menu"
          onClickCapture={closeOnLink}
        >
          {!signedIn ? (
            <div className="flex gap-2">
              <Button asChild variant="outline" fullWidth>
                <Link href="/auth/sign-in">Sign In</Link>
              </Button>
              <Button asChild variant="primary" fullWidth>
                <Link href="/auth/sign-up">Join Free</Link>
              </Button>
            </div>
          ) : null}
          <section aria-labelledby="tz-mm-cats">
            <h2 id="tz-mm-cats" className="t-label-caps mb-2 text-ink-muted uppercase">
              Categories
            </h2>
            {categories === null ? (
              <div role="alert" className="flex flex-col items-start gap-2">
                <p className="t-body text-ink">We couldn&apos;t load categories.</p>
                <Button variant="outline" size="sm" onClick={() => router.refresh()}>
                  Try Again
                </Button>
              </div>
            ) : categories.length === 0 ? (
              <p className="t-body text-ink-muted">No categories are published yet.</p>
            ) : (
              <ul className="flex flex-col">
                {categories.map((c) => (
                  <li key={c.id}>
                    {c.children.length === 0 ? (
                      <Link href={categoryHref(c)} className={linkClass}>
                        {c.name}
                      </Link>
                    ) : (
                      <details className="group">
                        <summary
                          className={`${linkClass} cursor-pointer list-none justify-between`}
                        >
                          {c.name}
                          <ChevronDown
                            aria-hidden="true"
                            size={16}
                            className="text-ink-muted transition-transform group-open:rotate-180"
                          />
                        </summary>
                        <ul className="mb-2 ml-3 border-l border-line pl-2">
                          <li>
                            <Link href={categoryHref(c)} className={`${linkClass} font-semibold`}>
                              All {c.name}
                            </Link>
                          </li>
                          {c.children.map((s) => (
                            <li key={s.id}>
                              <Link href={categoryHref(c, s)} className={linkClass}>
                                {s.name}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {collections.length ? (
            <nav aria-labelledby="tz-mm-collections" data-testid="marketplace-menu-collections">
              <h2 id="tz-mm-collections" className="t-label-caps mb-2 text-ink-muted uppercase">
                Collections
              </h2>
              <ul className="flex flex-col">
                {collections.map((c) => (
                  <li key={c.slug}>
                    <Link href={`/collections/${c.slug}`} className={linkClass}>
                      {c.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
          <nav aria-label="Marketplace">
            <ul className="flex flex-col border-t border-line pt-4">
              {[
                ...(gates.rfq && postRfq ? [{ href: "/rfq/new", label: "Post an RFQ" }] : []),
                { href: "/suppliers", label: "Supplier directory" },
                ...(gates.featuredHub
                  ? [{ href: "/suppliers/featured", label: "Featured suppliers" }]
                  : []),
                { href: "/auth/sign-up?type=supplier", label: "Sell on Tenzen" },
                { href: "/help", label: "Help center" },
              ].map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className={linkClass}>
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </Drawer>
    </>
  );
}
