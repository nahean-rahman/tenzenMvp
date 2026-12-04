"use client";
import { Check, ChevronDown, CircleHelp, LogOut } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  Avatar,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Spinner,
  useToast,
} from "@tenzen/ui";
import { isSessionProblem, setActiveWorkspace, signOut } from "./client-api";
import { accountLinks, kindOfPath, type MarketplaceGates } from "./nav-config";
import { setSlashPref, useSlashPref } from "./shortcuts";
import type { Me, Workspace } from "./types";

/** The workspace the visitor is looking at: the portal in the URL, else the session's active workspace. */
export function currentWorkspace(me: Me, pathname: string): Workspace | null {
  const kind = kindOfPath(pathname);
  const ofKind = kind ? me.workspaces.filter((w) => w.kind === kind) : me.workspaces;
  return (
    ofKind.find((w) => w.key === me.activeWorkspace) ??
    (kind ? (ofKind[0] ?? null) : (me.workspaces.find((w) => w.key === me.activeWorkspace) ?? null))
  );
}

const initial = (label: string) => label.trim().charAt(0).toUpperCase() || "?";

/**
 * WF-115 account menu with the role-aware workspace switcher (D-13): it lists ONLY the workspaces ME-01 returns
 * for this user. Choosing one calls ME-02 and then opens that workspace's home.
 */
export function AccountMenu({
  me,
  signInHref,
  gates,
}: {
  me: Me;
  signInHref: string;
  /** Release switches (M5 `money`: the support knowledge base link and the supplier Settings link). */
  gates?: Partial<MarketplaceGates>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const slash = useSlashPref();
  const current = currentWorkspace(me, pathname);
  const linkKind = current?.kind ?? me.workspaces[0]?.kind ?? "buyer";
  // T1-00: a staff console's dashboard link becomes its role-specific home when the role can't see the dashboard.
  const home = me.workspaces.find((w) => w.kind === linkKind)?.homePath;
  const links = accountLinks(linkKind, gates).map((l) =>
    (linkKind === "admin" || linkKind === "support") &&
    l.href === `/${linkKind}` &&
    home &&
    home !== l.href
      ? { label: `${linkKind === "admin" ? "Admin" : "Support"} console home`, href: home }
      : l,
  );

  const switchTo = async (w: Workspace) => {
    if (w.key === current?.key) {
      router.push(w.homePath);
      return;
    }
    setBusy(w.key);
    const r = await setActiveWorkspace(w.key);
    setBusy(null);
    if (r.ok) {
      router.push(w.homePath);
      router.refresh();
      return;
    }
    if (isSessionProblem(r)) {
      router.push(signInHref);
      return;
    }
    toast.toast({
      tone: "error",
      title: `Couldn't switch to ${w.label}`,
      description:
        r.status === 403
          ? "You no longer have access to that workspace."
          : "Try again in a moment.",
    });
  };

  const doSignOut = async () => {
    setBusy("signout");
    const r = await signOut();
    setBusy(null);
    if (!r.ok && !isSessionProblem(r)) {
      toast.toast({ tone: "error", title: "Couldn't sign out", description: "Try again." });
      return;
    }
    router.push("/");
    router.refresh();
  };

  return (
    // Non-modal: a modal menu aria-hides the page while its links stay focusable (axe aria-hidden-focus).
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        data-testid="account-menu-trigger"
        className="inline-flex h-10 shrink-0 items-center gap-1 rounded-pill pr-1 pl-0.5 hover:bg-neutral-100 focus-visible:shadow-focus focus-visible:outline-2 focus-visible:outline-transparent max-md:h-11 max-md:min-w-11"
      >
        <Avatar name={me.user.name} src={me.user.avatarUrl ?? null} size={32} />
        <span className="sr-only">account menu</span>
        <ChevronDown aria-hidden="true" size={16} className="text-ink-muted max-md:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-[min(320px,calc(100vw-16px))]" data-testid="account-menu">
        {/* A label, not a plain div: a menu may only contain items, groups, labels and separators. */}
        <DropdownMenuLabel className="flex items-center gap-3 px-3 py-2 font-normal tracking-normal normal-case">
          <span aria-hidden="true" className="inline-flex">
            <Avatar name={me.user.name} src={me.user.avatarUrl ?? null} size={40} />
          </span>
          <span className="min-w-0">
            <span className="t-body-strong block truncate text-ink">{me.user.name}</span>
            <span className="t-small block truncate text-ink-muted">{me.user.email}</span>
          </span>
        </DropdownMenuLabel>
        {me.workspaces.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="uppercase">Switch workspace</DropdownMenuLabel>
            <>
              {me.workspaces.map((w) => {
                const isCurrent = w.key === current?.key;
                return (
                  <DropdownMenuItem
                    key={w.key}
                    data-testid="workspace-option"
                    data-workspace={w.key}
                    aria-current={isCurrent ? "true" : undefined}
                    disabled={busy !== null}
                    onSelect={(e) => {
                      e.preventDefault();
                      void switchTo(w);
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-slate-teal-100 t-body-strong text-ink"
                    >
                      {initial(w.label)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="t-body-strong block truncate">{w.label}</span>
                      <span className="t-small block truncate text-ink-muted">{w.roleLabel}</span>
                    </span>
                    {busy === w.key ? (
                      <Spinner size={16} />
                    ) : isCurrent ? (
                      <>
                        <Check aria-hidden="true" size={16} className="text-brand-orange-ink" />
                        <span className="sr-only">(current)</span>
                      </>
                    ) : null}
                  </DropdownMenuItem>
                );
              })}
            </>
          </>
        ) : null}
        <DropdownMenuSeparator />
        {links.map((l) => (
          <DropdownMenuItem key={l.href} onSelect={() => router.push(l.href)}>
            {l.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem
          onSelect={() =>
            router.push(
              // The support knowledge base is M5 (FF_RELEASE_M5_MONEY_SUPPORT, ADR-007 §8 amendment).
              current?.kind === "support" && gates?.money === true ? "/support/kb" : "/help",
            )
          }
        >
          <CircleHelp aria-hidden="true" size={16} />
          Help Center
        </DropdownMenuItem>
        {/* WCAG 2.1.4: the single-key search shortcut can be turned off (A11Y-05). Ctrl/Cmd+K always works. */}
        <DropdownMenuCheckboxItem
          checked={slash}
          onCheckedChange={(v) => setSlashPref(v === true)}
          onSelect={(e) => e.preventDefault()}
          data-testid="slash-shortcut-toggle"
        >
          Use / to open search
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          data-testid="sign-out"
          disabled={busy !== null}
          onSelect={(e) => {
            e.preventDefault();
            void doSignOut();
          }}
        >
          {busy === "signout" ? <Spinner size={16} /> : <LogOut aria-hidden="true" size={16} />}
          Sign Out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
