import type { Metadata } from "next";
import { adminPageAccess, param } from "@/components/admin/common/access";
import { DeniedPage } from "@/components/admin/common/ui";
import { AuditScreen } from "@/components/admin/audit/audit-screen";
import { AUDIT_RANGES, type AuditRange } from "@/components/admin/audit/filters";

export const metadata: Metadata = { title: "Audit Logs | Admin Console | Tenzen.shop" };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * WF-074 Audit Logs `/admin/audit` (06 §13; F-ADM-31; AUD-01…03). Server guard `admin.audit.view` (Super Admin,
 * Operations, Finance, Disputes; Verification and Moderator for their own area); Support is denied (spec 12). Export
 * needs `admin.audit.export` (Super Admin). The API enforces the same keys, the own-area rule and amount masking.
 */
export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await adminPageAccess("admin.audit.view", ["admin.audit.export"] as const);
  if (!access.ok) {
    return (
      <DeniedPage
        resource="Audit Logs"
        hint="Super Admins, Operations, Finance and Dispute Managers read the audit log; Verification and Moderators see their own area. Ask a Super Admin if you need access."
      />
    );
  }
  const sp = await searchParams;
  const actor = param(sp.actor);
  const rawRange = param(sp.range);
  const range: AuditRange = (AUDIT_RANGES as readonly string[]).includes(rawRange ?? "") ? (rawRange as AuditRange) : "30d";
  const from = param(sp.from);
  const to = param(sp.to);
  const clip = (v: string | undefined, max: number) => (v ? v.slice(0, max) : null);
  return (
    <AuditScreen
      canExport={access.caps["admin.audit.export"]}
      initial={{
        actorId: actor && UUID.test(actor) ? actor : null,
        actorName: actor && UUID.test(actor) ? clip(param(sp.actorName), 120) : null,
        action: clip(param(sp.action), 80),
        entityType: clip(param(sp.type), 60),
        entityId: clip(param(sp.entity), 60),
        range,
        from: range === "custom" && from && ISO_DATE.test(from) ? from : null,
        to: range === "custom" && to && ISO_DATE.test(to) ? to : null,
      }}
    />
  );
}
