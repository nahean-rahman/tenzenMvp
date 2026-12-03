// Backend package B (T5-10): shared pieces of the dispute endpoints (DSP-01…10, ADSP-01…13, CRON-08). Who may read or
// write a dispute is decided only by dispute-access (`disputeReadVia`, `disputeWriteSide`); status writes go only through
// dispute-state (`createDispute`, `moveDispute`, `resolveDispute`, `closeDispute`, `appealDispute`, `escalateDispute`);
// payment holds and `orders.has_open_dispute` only through order-state (`applyDisputeOpened` / `applyDisputeEnded`, called
// by dispute-state). This file holds the path parsing, the dispute lookup with its 404 / 403 rules, the evidence upload
// checks and the non-status 409 helper.
import type { DbOrTx } from "@tenzen/db";
import { disputeIdSchema, type DisputeStatus } from "@tenzen/shared";
import { conflict, forbidden, notFound, validationFailed } from "../../http/errors";
import type { SessionContext } from "../../session";
import { disputeAccessSelect, disputeReadVia, disputeWriteSide, type DisputeReadVia } from "../dispute-access";

export type DisputeParty = "buyer" | "supplier";
export type DisputeSideKind = DisputeParty | "staff";

/** A dispute id (DSP-1001) in a path; anything else is 404 like an unknown dispute. */
export function disputeParam(value: string | undefined): string {
  if (!value || !disputeIdSchema.safeParse(value).success) throw notFound("Dispute");
  return value;
}

export type DisputeAccess = { id: string; publicId: string; status: DisputeStatus; orderId: string; order: { id: string; publicId: string; buyerCompanyId: string; supplierId: string; deletedAt: Date | null } };

/**
 * The dispute as `reader` reads it (dispute-access), else 404. Party routes need the reader's own side (a buyer route
 * never serves a dispute the caller reads only as supplier, and the reverse); staff routes need `admin.disputes.view`,
 * which the route checked, plus a live order.
 */
export async function readableDispute(
  client: DbOrTx,
  ctx: SessionContext,
  publicId: string,
  reader: DisputeReadVia,
): Promise<DisputeAccess & { via: DisputeReadVia }> {
  const row = await client.dispute.findUnique({ where: { publicId }, select: disputeAccessSelect });
  if (!row) throw notFound("Dispute");
  const via = disputeReadVia(ctx, row);
  if (via === null || via !== reader) throw notFound("Dispute");
  return { ...(row as DisputeAccess), via };
}

/**
 * A party write (DSP-05…10): the caller must read the dispute from `side` (else 404) and hold that side's write key on
 * this order (buyer `buyer.disputes.manage`, supplier `supplier.disputes.respond`; else 403: a reader without the key).
 */
export async function writableDispute(client: DbOrTx, ctx: SessionContext, publicId: string, side: DisputeParty) {
  const row = await readableDispute(client, ctx, publicId, side);
  if (disputeWriteSide(ctx, row, "respond") !== side) throw forbidden("missing_permission");
  return row;
}

/** 409 `invalid_state_transition` for a non-status action the dispute's status refuses (BR-GEN-01). */
export function disputeActionRefused(status: DisputeStatus, attemptedAction: string, message?: string) {
  return conflict("invalid_state_transition", message ?? `This dispute can't take that action while ${status.replace(/_/g, " ")}.`, {
    entity: "dispute",
    currentStatus: status,
    attemptedAction,
  });
}

// ---- Evidence uploads (ADR-009 item 4 attach-time rules; ADR-009 item 3 M5 amendment) ---------------------------------
// The caller's OWN `dispute_evidence` upload, live and `ready` (else 422 `invalid_upload` on that field), not attached
// elsewhere (else 409 `upload_in_use`). Type and size limits (images ≤ 10 MB, PDF ≤ 20 MB, D-25 J5) are enforced at
// UPL-01 / UPL-02 for the purpose (PURPOSE_RULES). Attached as `Dispute` (evidence rows: UPL-05 then requires an evidence
// row of that dispute with the file) or `Message` (thread attachments: the message must list the file).
const PURPOSE = "dispute_evidence";
const HINT = "Upload the evidence again (JPG, PNG, WEBP up to 10 MB or PDF up to 20 MB) and use the new upload.";

export const uploadInUse = () => conflict("upload_in_use", "A file is already attached elsewhere.");

export async function assertDisputeUploads(client: DbOrTx, ownerId: string, ids: readonly string[], field: string): Promise<void> {
  if (!ids.length) return;
  const files = await client.fileObject.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, ownerId: true, purpose: true, status: true, deletedAt: true, attachedId: true },
  });
  const byId = new Map(files.map((f) => [f.id, f]));
  const invalid = (i: number) => validationFailed([{ path: `${field}.${i}`, code: "invalid_upload", message: HINT }]);
  ids.forEach((id, i) => {
    const f = byId.get(id);
    if (!f || f.deletedAt || f.ownerId !== ownerId || f.purpose !== PURPOSE) throw invalid(i);
  });
  ids.forEach((id) => {
    const f = byId.get(id)!;
    if (f.status === "attached" || f.attachedId) throw uploadInUse();
  });
  ids.forEach((id, i) => {
    if (byId.get(id)!.status !== "ready") throw invalid(i);
  });
}

/** Inside the write transaction: a conditional attach; a file attached meanwhile is 409 and nothing commits. */
export async function attachDisputeUploads(
  tx: DbOrTx,
  ownerId: string,
  ids: readonly string[],
  attachedType: "Dispute" | "Message",
  entityId: string,
): Promise<void> {
  if (!ids.length) return;
  const r = await tx.fileObject.updateMany({
    where: { id: { in: [...ids] }, ownerId, purpose: PURPOSE, status: "ready", attachedId: null, deletedAt: null },
    data: { status: "attached", attachedType, attachedId: entityId },
  });
  if (r.count !== ids.length) throw uploadInUse();
}
