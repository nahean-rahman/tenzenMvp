import { CircleHelp, Eye } from "lucide-react";
import Link from "@/components/link";
import type { ReactNode } from "react";
import { Logo, PermissionDenied, ToastProvider } from "@tenzen/ui";
import { AccountMenu } from "./account-menu";
import { BottomNav } from "./bottom-nav";
import { SiteFooter } from "./footer";
import { MaintenanceBanner } from "./maintenance";
import { MarketplaceHeader } from "./marketplace-header";
import {
  APP_LABEL,
  PORTAL_SEARCH,
  SIDEBARS,
  portalSearchOn,
  marketplaceGates,
  navFor,
  type NavGroup,
} from "./nav-config";
import { NotificationsButton } from "./notifications";
import { RegionMenu } from "./region-menu";
import { SearchProvider } from "./search";
import {
  currentPath,
  getCategories,
  getCollectionLinks,
  getOptionalMe,
  getMarketplaceViewer,
  getPublicConfig,
  signInPath,
  type WorkspaceAccess,
} from "./session";
import { PortalNavDrawer, PortalSearch, Sidebar } from "./sidebar";
import { StaffIdleTimeout } from "./staff-idle-timeout";
import { ImpersonationExit } from "@/components/admin/users/impersonation-exit";
import { DisplayUnitsProvider } from "@/components/units/display-units";
import { loadDisplayUnits } from "@/components/units/load-display-units";
import { getEnv } from "@/env";
import type { Me, PublicConfig, WorkspaceKind } from "./types";

export function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[200] focus:rounded-md focus:bg-surface-raised focus:px-4 focus:py-2 focus:text-ink focus:shadow-focus"
    >
      Skip to content
    </a>
  );
}

function ImpersonationBanner({ me }: { me: Me }) {
  if (!me.impersonation?.active) return null;
  return (
    <div role="status" className="bg-info-tint text-ink" data-testid="impersonation-banner">
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-2 px-4 py-2 md:px-8">
        <p className="t-body flex min-w-0 items-start gap-2">
          <Eye aria-hidden="true" size={16} className="mt-1 shrink-0 text-info" />
          <span>
            <strong>Read-only view.</strong> You are viewing as {me.user.name}; changes are disabled
            and this session is audit-logged.
          </span>
        </p>
        {/* BR-IMP-03: End Session for the whole view-as session (WF-060). */}
        <ImpersonationExit targetUserId={me.impersonation.targetUserId} />
      </div>
    </div>
  );
}

/**
 * Marketplace chrome (WF-110..116): header with mega menu, search overlay, footer, buyer bottom nav (mobile).
 * Loads ME-01, CAT-01 and CFG-01 on the server; each piece renders its own error state if its call fails.
 */
export async function MarketplaceShell({ children }: { children: ReactNode }) {
  const [me, cats, cfg, path, viewer, units] = await Promise.all([
    getOptionalMe(),
    getCategories(),
    getPublicConfig(),
    currentPath("/"),
    getMarketplaceViewer(),
    loadDisplayUnits(),
  ]);
  const config = cfg.ok ? cfg.data : null;
  // D-10 flags from CFG-01: off when the config read failed.
  const gates = marketplaceGates(config?.features);
  const collections = await getCollectionLinks(config?.features.FF_COLLECTIONS === true);
  return (
    <ToastProvider>
      <DisplayUnitsProvider units={units}>
        <SearchProvider saveSearch={config?.features.FF_SAVED_SEARCHES === true}>
          <SkipLink />
          <MaintenanceBanner config={config} />
          {me ? <ImpersonationBanner me={me} /> : null}
          <MarketplaceHeader
            me={me}
            categories={cats.ok ? cats.data : null}
            currencies={config?.currencies ?? ["USD", "BDT"]}
            defaultCurrency={config?.defaultCurrency ?? "USD"}
            signInHref={signInPath("buyer", path)}
            gates={gates}
            viewer={viewer}
            collections={collections}
          />
          <main id="main" tabIndex={-1} className="min-h-[60vh] outline-none">
            {children}
          </main>
          <SiteFooter gates={gates} viewer={viewer} />
          {/* Room for the fixed bottom nav on phones (taller under the PDP sticky action bar). Height: theme.css, A11Y-02. */}
          <div aria-hidden="true" data-bottom-spacer className="bg-night-deep md:hidden" />
          <BottomNav viewer={viewer} />
        </SearchProvider>
      </DisplayUnitsProvider>
    </ToastProvider>
  );
}

/** Help link per app: the support console opens its knowledge base (WF-082). */
const HELP: Record<WorkspaceKind, string> = {
  buyer: "/help",
  supplier: "/help",
  admin: "/help",
  support: "/support/kb",
};

function PortalTopBar({
  kind,
  me,
  config,
  signInHref,
  nav,
  searchOn,
}: {
  kind: WorkspaceKind;
  me: Me;
  config: PublicConfig | null;
  signInHref: string;
  /** `portalSearchOn` for this caller: its results page is open to the caller's role. */
  searchOn: boolean;
  /**
   * The caller's sidebar groups, or null when the guard denied the whole workspace: then the bar is minimal (logo,
   * help, account menu to switch or sign out) with no app chip, search or menu, so nothing of the area shows.
   */
  nav: NavGroup[] | null;
}) {
  const s = PORTAL_SEARCH[kind];
  const ws = me.workspaces.find((w) => w.kind === kind);
  const staff = kind === "admin" || kind === "support";
  return (
    <header
      className="sticky top-0 z-40 border-b border-line bg-surface-raised"
      data-testid="portal-topbar"
    >
      <div className="flex h-16 items-center gap-2 px-2 md:gap-4 md:px-6">
        {nav ? <PortalNavDrawer groups={nav} appLabel={APP_LABEL[kind]} /> : null}
        <Link
          href={nav ? (ws?.homePath ?? `/${kind}`) : "/"}
          aria-label={nav ? `Tenzen ${APP_LABEL[kind]} home` : "Tenzen home"}
          className="inline-flex shrink-0 items-center justify-center rounded-md max-md:min-h-11 max-md:min-w-11 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent"
        >
          <span className="max-md:hidden">
            <Logo />
          </span>
          <span className="md:hidden">
            <Logo markOnly size={28} />
          </span>
        </Link>
        {nav ? (
          <>
            <span
              className="t-label-caps inline-flex h-7 shrink-0 items-center rounded-pill bg-ink px-3 text-on-night uppercase"
              data-testid="app-chip"
            >
              {APP_LABEL[kind]}
            </span>
            <div className="flex min-w-0 flex-1 justify-end md:justify-start">
              {searchOn ? <PortalSearch {...s} slashFocus={kind !== "buyer"} /> : null}
            </div>
          </>
        ) : (
          <div className="flex-1" />
        )}
        <div className="flex shrink-0 items-center gap-1 md:gap-2">
          {!staff && nav ? (
            <span className="max-lg:hidden">
              <RegionMenu
                currency={me.user.currency}
                currencies={config?.currencies ?? ["USD", "BDT"]}
                signedIn
              />
            </span>
          ) : null}
          {nav ? <NotificationsButton workspace={kind} signInHref={signInHref} /> : null}
          <Link
            href={HELP[kind]}
            aria-label="Help"
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-md text-ink hover:bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:hidden"
          >
            <CircleHelp aria-hidden="true" size={20} />
          </Link>
          <AccountMenu me={me} signInHref={signInHref} />
        </div>
      </div>
    </header>
  );
}

/**
 * Portal / console shell for /buyer, /supplier, /admin and /support (spec 03): top bar + charcoal sidebar +
 * mobile drawer. When the page guard denied access, the sidebar is omitted and PermissionDenied is shown.
 */
export async function PortalShell({
  kind,
  access,
  children,
}: {
  kind: WorkspaceKind;
  access: WorkspaceAccess;
  children: ReactNode;
}) {
  const [cfg, path, viewer, units] = await Promise.all([
    getPublicConfig(),
    currentPath(`/${kind}`),
    getMarketplaceViewer(),
    loadDisplayUnits(),
  ]);
  const config = cfg.ok ? cfg.data : null;
  const me = access.me;
  const allowed = access.status === "ok";
  const signInHref = signInPath(kind, path);
  // Spec 12: staff see only the console areas their role holds (shared can(), the same rule the server enforces).
  // Links into the other staff console show only when the caller holds it (BR-ACC-12/13: guard = switcher, M3 D4).
  const nav = allowed
    ? navFor(SIDEBARS[kind], access.principal, { kind, held: me.workspaces.map((w) => w.kind) })
    : null;
  return (
    <ToastProvider>
      <DisplayUnitsProvider units={units}>
        <SearchProvider>
          <SkipLink />
          <MaintenanceBanner config={config} />
          <ImpersonationBanner me={me} />
          <PortalTopBar
            kind={kind}
            me={me}
            config={config}
            signInHref={signInHref}
            nav={nav}
            searchOn={portalSearchOn(kind, access.principal)}
          />
          <div className="flex min-h-[calc(100dvh-64px)]">
            {nav ? <Sidebar groups={nav} appLabel={APP_LABEL[kind]} /> : null}
            <main
              id="main"
              tabIndex={-1}
              className="@container min-w-0 flex-1 px-4 py-6 outline-none md:px-8 md:py-8"
              data-testid="portal-main"
            >
              {allowed ? (
                children
              ) : (
                <div
                  className="mx-auto max-w-(--layout-content-max)"
                  data-testid="permission-denied"
                >
                  <PermissionDenied
                    headingLevel={1}
                    resource={`the ${APP_LABEL[kind]} ${kind === "admin" || kind === "support" ? "console" : "workspace"}`}
                    hint={
                      kind === "admin" || kind === "support"
                        ? "Staff consoles are for Tenzen staff with an assigned role. Ask a Super Admin if you need access."
                        : access.status === "denied" && access.reason === "onboarding_required"
                          ? `Set up a ${APP_LABEL[kind].toLowerCase()} account to use this workspace, or ask a company owner to invite you.`
                          : "Ask the account owner of that company to invite you, or switch to a workspace you belong to."
                    }
                    exit={
                      access.status === "denied"
                        ? access.home
                        : { href: "/", label: "Go to Homepage" }
                    }
                  />
                </div>
              )}
            </main>
          </div>
          {(kind === "admin" || kind === "support") && access.idle ? (
            <StaffIdleTimeout
              console={kind}
              remainingSeconds={access.idle.remainingSeconds}
              testHooks={getEnv().APP_ENV === "test"}
            />
          ) : null}
          {kind === "buyer" && allowed ? (
            <>
              <div aria-hidden="true" className="h-16 md:hidden" />
              <BottomNav viewer={viewer} />
            </>
          ) : null}
        </SearchProvider>
      </DisplayUnitsProvider>
    </ToastProvider>
  );
}
