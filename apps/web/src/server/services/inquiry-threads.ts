// Inquiry thread helpers shared by the buyer (INQ-01, INQ-03…06) and supplier (SINQ-02…05) endpoints: attachment
// checks and attach (BR-FILE-03, ADR-009 item 4), D-09 `message` rules with the FF_TRADE_HOLD hold (CTO D3, ADR-008 §8,
// B-70) and the InquiryMessage / TradeAttachment DTOs. Who may see which message is decided only by
// `trade-access/inquiry.ts`; these helpers take rows already filtered by it.
import type { DbOrTx } from "@tenzen/db";
import { conflict, validationFailed } from "../http/errors";
import { definitionOf, evaluate, type RecordedHit } from "./flag-rules";
import type { InquiryParty, MessageSide } from "./trade-access";
import { uploadContentPath } from "./uploads";

/** `files.attached_type` of inquiry message attachments (M2 INQ-01). */
export const INQUIRY_ATTACH_TYPE = "Message";

const invalidUpload = (index: number) =>
  validationFailed([
    { path: `attachmentUploadIds.${index}`, code: "invalid_upload", message: "Attach your own completed PDF, JPG or XLSX file." },
  ]);
const uploadInUse = () => conflict("upload_in_use", "A file is already attached elsewhere.");

/**
 * BR-FILE-03 / ADR-009 item 4 (before the write transaction): every id is the caller's own `inquiry_attachment` upload,
 * not deleted, in status `ready` (else 422 `invalid_upload` on that index) and not attached elsewhere (else 409
 * `upload_in_use`).
 */
export async function assertInquiryUploads(tx: DbOrTx, ownerId: string, uploadIds: readonly string[]): Promise<void> {
  if (!uploadIds.length) return;
  const files = await tx.fileObject.findMany({
    where: { id: { in: [...uploadIds] } },
    select: { id: true, ownerId: true, purpose: true, status: true, deletedAt: true, attachedId: true },
  });
  const byId = new Map(files.map((f) => [f.id, f]));
  uploadIds.forEach((id, i) => {
    const f = byId.get(id);
    if (!f || f.deletedAt || f.ownerId !== ownerId || f.purpose !== "inquiry_attachment") throw invalidUpload(i);
  });
  uploadIds.forEach((id) => {
    const f = byId.get(id)!;
    if (f.status === "attached" || f.attachedId) throw uploadInUse();
  });
  uploadIds.forEach((id, i) => {
    if (byId.get(id)!.status !== "ready") throw invalidUpload(i);
  });
}

/** Attaches the uploads to the message inside the write transaction (conditional update; a lost race is 409). */
export async function attachInquiryUploads(
  tx: DbOrTx,
  ownerId: string,
  uploadIds: readonly string[],
  messageId: string,
): Promise<void> {
  if (!uploadIds.length) return;
  const attached = await tx.fileObject.updateMany({
    where: { id: { in: [...uploadIds] }, ownerId, purpose: "inquiry_attachment", status: "ready", attachedId: null, deletedAt: null },
    data: { attachedType: INQUIRY_ATTACH_TYPE, attachedId: messageId, status: "attached" },
  });
  if (attached.count !== uploadIds.length) throw uploadInUse();
}

/**
 * D-09 rules with target `message` on a new inquiry message (INQ-05, SINQ-04). A message rule tests the same fields as
 * an inquiry rule (`INQUIRY_RULE_FIELDS`): `message` is the message text and `attachments` its file count; fields the
 * message lacks (product, quantity, unit) are empty. One open FlagHit per matching rule (target_type `message`, target_id
 * the message). Rules only flag for review (BR-PRD-12): a match never blocks the message. `hold` (CTO D3, ADR-008 §8):
 * while FF_TRADE_HOLD is off a rule stored with hold is recorded as `flag` and the message is delivered; with it on the
 * hit is recorded as `hold` and the message is held (`held_at`, `hold_flag_hit_id`) until staff release it (B-70).
 * Returns the hits and the hold hit (null when the message is delivered).
 */
export async function recordMessageHits(
  tx: DbOrTx,
  m: { id: string; inquiryPublicId: string; body: string; attachments: number; at: Date },
  opts: { tradeHold: boolean },
): Promise<{ hits: RecordedHit[]; holdHitId: string | null }> {
  const rules = await tx.flagRule.findMany({ where: { target: "message", enabled: true }, orderBy: { createdAt: "asc" } });
  const facts = { message: m.body, unit: null, productId: null, quantity: null, attachments: m.attachments };
  const hits: RecordedHit[] = [];
  let holdHitId: string | null = null;
  for (const r of rules) {
    const def = definitionOf(r);
    const matched = evaluate(def, facts, "inquiry", false);
    if (matched === null) continue;
    const action = r.action === "hold" && !opts.tradeHold ? "flag" : r.action;
    const hit = await tx.flagHit.create({
      data: {
        ruleId: r.id,
        targetType: "message",
        targetId: m.id,
        action,
        severity: r.severity,
        reason: r.name,
        matched,
        details: { matchType: def.matchType, inquiryId: m.inquiryPublicId, messageId: m.id },
      },
      select: { id: true },
    });
    hits.push({ id: hit.id, ruleId: r.id, action });
    if (action === "hold" && !holdHitId) holdHitId = hit.id;
  }
  if (holdHitId) await tx.message.update({ where: { id: m.id }, data: { heldAt: m.at, holdFlagHitId: holdHitId } });
  return { hits, holdHitId };
}

// ---- DTOs ---------------------------------------------------------------------------------------------------------

export interface TradeAttachmentDto {
  uploadId: string;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  contentUrl: string;
}

/**
 * components/schemas/TradeAttachment for file ids, in the given order (unknown or deleted ids are skipped). The URL is
 * always the authorised UPL-05 path, never a storage URL (ADR-009 item 5, H1).
 */
export async function tradeAttachments(tx: DbOrTx, ids: readonly string[]): Promise<Map<string, TradeAttachmentDto>> {
  const out = new Map<string, TradeAttachmentDto>();
  const unique = [...new Set(ids)];
  if (!unique.length) return out;
  const rows = await tx.fileObject.findMany({
    where: { id: { in: unique }, deletedAt: null },
    select: { id: true, originalName: true, mime: true, sizeBytes: true },
  });
  for (const f of rows) {
    out.set(f.id, {
      uploadId: f.id,
      fileName: f.originalName ?? "file",
      contentType: f.mime,
      sizeBytes: f.sizeBytes,
      contentUrl: uploadContentPath(f.id),
    });
  }
  return out;
}

/** A message row as the thread queries return it (already filtered by trade-access for the reader). */
export interface ThreadMessageRow {
  id: string;
  body: string;
  side: MessageSide;
  senderId: string | null;
  senderName: string | null;
  isInternal: boolean;
  attachmentFileIds: string[];
  readAt: Date | null;
  createdAt: Date;
}

/** The side shown to `reader`: `unknown` (a sender who left) is shown as the other party. */
export function shownSide(side: MessageSide, reader: InquiryParty): "buyer" | "supplier" | "system" {
  if (side === "unknown") return reader === "buyer" ? "supplier" : "buyer";
  return side;
}

/**
 * components/schemas/InquiryMessage for `reader`. `sender.id` is given only for the reader's own side (TradeUserRef is
 * "a member of the caller's own company"); the other side gets the display name only. `otherSenderName` overrides the
 * other side's name (the supplier sees the buyer company name unless shareBusinessCard, SINQ-03).
 */
export function inquiryMessageDto(
  m: ThreadMessageRow,
  reader: InquiryParty,
  callerId: string,
  files: ReadonlyMap<string, TradeAttachmentDto>,
  otherSenderName?: string | null,
) {
  const side = shownSide(m.side, reader);
  const own = side === reader;
  return {
    id: m.id,
    body: m.body,
    side,
    sender:
      side === "system" || !m.senderId
        ? null
        : own
          ? { id: m.senderId, name: m.senderName ?? "Team member" }
          : { id: null, name: otherSenderName ?? m.senderName ?? "Team member" },
    isInternal: reader === "supplier" ? m.isInternal : false,
    isMine: m.senderId !== null && m.senderId === callerId,
    attachments: m.attachmentFileIds.flatMap((id) => {
      const f = files.get(id);
      return f ? [f] : [];
    }),
    readAt: m.isInternal ? null : (m.readAt?.toISOString() ?? null),
    createdAt: m.createdAt.toISOString(),
  };
}

/** Plain-text preview of a message body for list rows (InquiryLastMessage.preview, ≤ 140 chars). */
export function messagePreview(body: string): string {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length <= 140 ? flat : `${flat.slice(0, 139)}…`;
}
