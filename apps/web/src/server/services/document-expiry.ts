// CRON-01 document expiry job (BR-VER-10, BR-VER-11; BR-VER-12 behind FF_AUTO_DOWNGRADE). Pure function of the
// clock it is given (`at`), so tests drive it with any date; the route passes now() (or the `now` query parameter in
// development/test only). Idempotent: each run only moves documents that are not yet in the target status, and every
// move goes through the document machine with an audit row (actor kind system, x-audit-event).
//   approved, expiry within 30 days        → expiring   (supplier banner + e-mail, Expiring docs queue)
//   approved | expiring, expiry date passed → expired    (supplier notified)
//   FF_AUTO_DOWNGRADE on: a required document expired for more than 30 days → level lowered to the highest level
//   still satisfied (BR-VER-04), with an audit row and a supplier notification.
import type { Prisma } from "@tenzen/db";
import { DOCUMENT_KIND_LABELS, VERIFICATION_EXPIRY_WARNING_DAYS, requiredDocumentKinds, type VerificationLevelValue } from "@tenzen/shared";
import { SYSTEM_ACTOR, transition } from "../audit";
import { db } from "../db";
import { getFlags } from "../flags";
import { dayStart, highestSatisfiedLevel, isoDay, levelRank, verificationDocs } from "./verification";
import { setCompanyLevel } from "./verification-review";
import { notifyStaff, notifySupplierMembers, sendQueuedEmails, type QueuedEmail } from "./verification-notify";

const DAY = 86_400_000;
/** BR-VER-12 grace period (proposed default, B-21). */
export const AUTO_DOWNGRADE_GRACE_DAYS = 30;
export const DOCUMENT_EXPIRY_JOB = "documents-expiry";

export interface CronResult {
  job: string;
  ranAt: string;
  processed: number;
  affected: number;
  affectedIds: string[];
}

type Doc = Prisma.DocumentGetPayload<object>;

export async function runDocumentExpiry(at: Date): Promise<CronResult> {
  const today = dayStart(at);
  const warnUntil = new Date(today.getTime() + VERIFICATION_EXPIRY_WARNING_DAYS * DAY);
  const flags = await getFlags();
  const affected: string[] = [];
  const emails: QueuedEmail[] = [];

  const candidates = await db().document.findMany({
    where: {
      ownerType: "supplier_company",
      deletedAt: null,
      expiresAt: { not: null },
      OR: [
        { status: "approved", expiresAt: { lt: warnUntil } },
        { status: "expiring", expiresAt: { lt: today } },
      ],
    },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
  });

  for (const d of candidates) {
    const to = d.expiresAt! < today ? "expired" : "expiring";
    if (d.status === to) continue;
    const moved = await db().$transaction(async (tx) => {
      const r = await tx.document.updateMany({ where: { id: d.id, status: d.status }, data: { status: to } });
      if (r.count !== 1) return false; // another run moved it meanwhile
      await transition(tx, {
        entity: "document",
        entityId: d.id,
        from: d.status as Doc["status"],
        to,
        action: to === "expired" ? "expire" : "expiry_near",
        actor: SYSTEM_ACTOR,
        after: { expiresAt: isoDay(d.expiresAt) },
        metadata: { job: DOCUMENT_EXPIRY_JOB, kind: d.kind, caseId: d.verificationCaseId },
      });
      const label = DOCUMENT_KIND_LABELS[d.kind] ?? d.kind;
      emails.push(
        ...(await notifySupplierMembers(tx, d.ownerId, {
          type: to === "expired" ? "document.expired" : "document.expiring",
          title: to === "expired" ? `${label} has expired` : `${label} expires on ${isoDay(d.expiresAt)}`,
          body:
            to === "expired"
              ? "Upload a current document to keep your verification level."
              : "Upload the renewed document before it expires to keep your verification level.",
          link: "/supplier/verification",
          data: { documentId: d.id, kind: d.kind },
        })),
      );
      return true;
    });
    if (moved) affected.push(d.id);
  }

  // BR-VER-12 (proposed, B-21): off by default.
  if (flags.FF_AUTO_DOWNGRADE) {
    const graceCut = new Date(today.getTime() - AUTO_DOWNGRADE_GRACE_DAYS * DAY);
    const owners = await db().document.findMany({
      where: { ownerType: "supplier_company", deletedAt: null, status: "expired", expiresAt: { lt: graceCut } },
      select: { ownerId: true, kind: true },
      distinct: ["ownerId", "kind"],
    });
    for (const sid of [...new Set(owners.map((o) => o.ownerId))]) {
      const changed = await db().$transaction(async (tx) => {
        const company = await tx.supplierCompany.findFirst({ where: { id: sid, deletedAt: null } });
        if (!company || company.verificationLevel === "unverified") return false;
        const current = company.verificationLevel as VerificationLevelValue;
        const expiredKinds = new Set(owners.filter((o) => o.ownerId === sid).map((o) => o.kind as string));
        if (!requiredDocumentKinds(current).some((k) => expiredKinds.has(k))) return false;
        // Inside the grace period an expired document still counts; past it, it no longer does.
        const docs = (await verificationDocs(tx, sid)).filter((x) => !(x.status === "expired" && x.expiresAt! < graceCut));
        const graceDocs = docs.map((x) => (x.status === "expired" ? { ...x, status: "approved" as const, expiresAt: null } : x));
        const level = highestSatisfiedLevel(graceDocs, at);
        if (levelRank(level) >= levelRank(current)) return false;
        await setCompanyLevel(tx, company, level, SYSTEM_ACTOR, { reason: "Required document expired (auto-downgrade)" });
        emails.push(
          ...(await notifySupplierMembers(tx, sid, {
            type: "verification.level_changed",
            title: "Your verification level was lowered",
            body: "A required document expired more than 30 days ago. Upload a current document to regain the level.",
            link: "/supplier/verification",
            data: { level, auto: true },
          })),
        );
        return true;
      });
      if (changed) affected.push(sid);
    }
  }

  // BR-NOT-10 / BR-NOT-14: one summary for Verification and Super Admin when something changed.
  if (affected.length) {
    await db().$transaction((tx) =>
      notifyStaff(tx, { roles: ["verification", "super_admin"] }, {
        type: "verification.documents_expiry",
        title: `${affected.length} verification document change${affected.length === 1 ? "" : "s"} from the expiry job`,
        link: "/admin/verification",
        data: { job: DOCUMENT_EXPIRY_JOB },
      }),
    );
  }
  await sendQueuedEmails(emails);
  return {
    job: DOCUMENT_EXPIRY_JOB,
    ranAt: at.toISOString(),
    processed: candidates.length,
    affected: affected.length,
    affectedIds: affected.slice(0, 500),
  };
}
