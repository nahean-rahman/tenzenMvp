import { MessageSquare } from "lucide-react";
import Link from "@/components/link";
import { Button, Logo } from "@tenzen/ui";
import { AccountMenu } from "./account-menu";
import { CollectionsMenu, type CollectionLink } from "./collections-menu";
import { MarketplaceMenu } from "./marketplace-menu";
import { CategoryStrip, MegaMenu } from "./mega-menu";
import { NotificationsButton } from "./notifications";
import { RegionMenu } from "./region-menu";
import { HeaderSearchForm, SearchIconButton } from "./search";
import { GUEST_VIEWER, type MarketplaceGates, type MarketplaceViewer } from "./nav-config";
import type { CategoryNode, CurrencyCode, Me } from "./types";

const iconLink =
  "inline-flex size-10 shrink-0 items-center justify-center rounded-md text-ink hover:bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:size-11";

/**
 * WF-110 (desktop) + WF-111 (mobile) marketplace header. Pure view: data comes from the marketplace layout
 * (ME-01 for the signed-in variant, CAT-01 for the mega menu, CFG-01 for currencies and flags, CATL-10 for the
 * Collections menu). "Post RFQ" only shows while FF_RELEASE_M3_QUOTING is on (D2) and the caller may post one
 * (visitors, buyers with buyer.rfqs.write; M3 D4), "Messages" only for buyers with buyer.inquiries.view; "Collections" only when
 * FF_COLLECTIONS is on and at least one collection is live (the layout passes an empty list otherwise).
 */
export function MarketplaceHeader({
  me,
  categories,
  currencies,
  defaultCurrency,
  signInHref,
  gates,
  viewer = GUEST_VIEWER,
  collections = [],
}: {
  me: Me | null;
  categories: CategoryNode[] | null;
  currencies: CurrencyCode[];
  defaultCurrency: CurrencyCode;
  signInHref: string;
  gates: MarketplaceGates;
  /** Caller-specific entries (M3 D4): Post RFQ and Messages only when the caller's buyer role opens them. */
  viewer?: MarketplaceViewer;
  collections?: CollectionLink[];
}) {
  const currency = me?.user.currency ?? defaultCurrency;
  return (
    <header
      className="sticky top-0 z-40 border-b border-line bg-surface-raised"
      data-testid="marketplace-header"
    >
      <div className="mx-auto flex h-16 max-w-[1280px] items-center gap-2 px-2 md:gap-4 md:px-8">
        <span className="md:hidden">
          <MarketplaceMenu
            categories={categories}
            signedIn={me !== null}
            gates={gates}
            postRfq={viewer.postRfq}
            collections={collections}
          />
        </span>
        <Link
          href="/"
          aria-label="Tenzen home"
          className="inline-flex shrink-0 items-center rounded-md max-md:min-h-11 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
        >
          <Logo />
        </Link>
        <div className="max-md:hidden">
          <MegaMenu categories={categories} />
        </div>
        <div className="flex min-w-0 flex-1 max-md:hidden">
          <HeaderSearchForm />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1 md:ml-0 md:gap-2">
          <span className="md:hidden">
            <SearchIconButton />
          </span>
          {collections.length ? (
            <span className="max-lg:hidden">
              <CollectionsMenu collections={collections} />
            </span>
          ) : null}
          {gates.rfq && viewer.postRfq ? (
            <Link
              href="/rfq/new"
              data-testid="header-post-rfq"
              className="t-body-strong inline-flex h-10 items-center rounded-md px-3 whitespace-nowrap text-ink hover:bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-lg:hidden"
            >
              Post RFQ
            </Link>
          ) : null}
          <span className="max-lg:hidden">
            <RegionMenu currency={currency} currencies={currencies} signedIn={me !== null} />
          </span>
          {me ? (
            <>
              <NotificationsButton signInHref={signInHref} gates={gates} />
              {/* D2: the buyer inquiry inbox ships with M3 (FF_RELEASE_M3_QUOTING); no link to it before then. */}
              {gates.rfq && viewer.messages ? (
                <Link
                  href="/buyer/inquiries"
                  aria-label="Messages"
                  className={`${iconLink} max-md:hidden`}
                >
                  <MessageSquare aria-hidden="true" size={20} />
                </Link>
              ) : null}
              <AccountMenu me={me} signInHref={signInHref} gates={gates} />
            </>
          ) : (
            <>
              <Button asChild variant="ghost" className="max-md:hidden">
                <Link href="/auth/sign-in" data-testid="header-sign-in">
                  Sign In
                </Link>
              </Button>
              <Button asChild variant="primary" className="max-md:hidden">
                <Link href="/auth/sign-up" data-testid="header-join">
                  Join Free
                </Link>
              </Button>
            </>
          )}
        </div>
      </div>
      {categories && categories.length > 0 ? <CategoryStrip categories={categories} /> : null}
    </header>
  );
}
