import type { Metadata } from "next";
import { LOOKUP_TYPE_VALUES, type LookupType } from "@tenzen/shared";
import { SupportDenied } from "@/components/support/common";
import { param, supportPageAccess } from "@/components/support/access";
import { parseLookupTarget } from "@/components/support/labels";
import { SearchScreen } from "@/components/support/search-screen";

export const metadata: Metadata = { title: "Customer Lookup | Support Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

/**
 * `/support/search` customer and record lookup (spec 07; F-SUPP-11; TKT-14). Needs `support.lookup` (Super Admin,
 * Support). `?q=` runs the search, `?types=` narrows it, `?type=&id=` opens the quick view (the lookup `link`).
 */
export default async function SupportSearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await supportPageAccess("support.lookup", ["support.tickets.manage"] as const);
  if (!access.ok) return access.layout ? null : <SupportDenied resource="customer lookup" />;
  const sp = await searchParams;
  const raw = Array.isArray(sp.types) ? sp.types : sp.types ? [sp.types] : [];
  const types = raw.filter((t): t is LookupType => (LOOKUP_TYPE_VALUES as readonly string[]).includes(t));
  const q = param(sp.q)?.trim() ?? "";
  return (
    <SearchScreen
      initialQ={q.length <= 100 ? q : ""}
      initialTypes={types}
      target={parseLookupTarget(param(sp.type), param(sp.id))}
      canCreateTicket={access.caps["support.tickets.manage"]}
    />
  );
}
