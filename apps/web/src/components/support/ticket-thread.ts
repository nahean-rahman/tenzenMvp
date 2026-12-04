// Pure mapping helpers for WF-079 Ticket Detail (no React, no network; unit-tested in ticket-thread.test.ts): contract
// messages and events onto the shared CaseThread / CaseTimeline shapes, and the composer's KB link / canned text.
import type { SupportTicket, SupportTicketMessage, TicketEvent } from "@tenzen/shared";
import type { CaseEvent, CaseMessage } from "@tenzen/ui";

type RequesterKind = SupportTicket["requesterDetail"]["kind"];

/** The thread party of the requester: buyer / supplier by workspace; a staff requester (internal channel) is staff. */
export function requesterParty(kind: RequesterKind): CaseMessage["party"] {
  if (kind === "supplier") return "supplier";
  if (kind === "staff") return "staff";
  return "buyer";
}

/** TKT-08 message → CaseThread message. Agents speak as Tenzen staff; the caller's own messages are "mine". */
export function toCaseMessage(
  m: SupportTicketMessage,
  requesterKind: RequesterKind,
  myUserId: string,
): CaseMessage {
  const party: CaseMessage["party"] =
    m.author.kind === "system" ? "system" : m.author.kind === "agent" ? "staff" : requesterParty(requesterKind);
  return {
    id: m.id,
    body: m.body,
    party,
    sender: {
      name: m.author.name,
      role:
        [m.author.kind === "agent" ? "Tenzen Support" : null, m.sourceTicketId ? `from merged ${m.sourceTicketId}` : null]
          .filter(Boolean)
          .join(" · ") || null,
    },
    isInternal: m.internal,
    isMine: !!m.author.userId && m.author.userId === myUserId,
    attachments: m.attachments.map((a) => ({
      uploadId: a.uploadId,
      fileName: a.fileName,
      sizeBytes: a.sizeBytes ?? null,
      contentUrl: a.contentUrl,
    })),
    createdAt: m.createdAt,
  };
}

/** `ticket_events` row → CaseTimeline event (newest first is the caller's job). */
export function toCaseEvent(e: TicketEvent, requesterKind: RequesterKind): CaseEvent {
  const role = e.actor.role ?? null;
  const kind: CaseEvent["actor"]["kind"] =
    e.actor.kind === "system"
      ? "system"
      : e.actor.kind === "staff" || role === "staff"
        ? "staff"
        : role === "supplier" || role === "buyer"
          ? role
          : requesterParty(requesterKind) === "supplier"
            ? "supplier"
            : "buyer";
  return {
    id: e.id,
    kind: e.kind,
    fromStatus: e.fromStatus ?? null,
    toStatus: e.toStatus ?? null,
    metadata: e.metadata ?? null,
    actor: { kind, name: e.actor.name },
    note: e.note ?? null,
    visibility: e.visibility,
    occurredAt: e.occurredAt,
  };
}

/** Newest first, stable by id for equal times. */
export function newestFirst<T extends { occurredAt: string; id: string }>(events: readonly T[]): T[] {
  return [...events].sort((a, b) =>
    a.occurredAt === b.occurredAt ? b.id.localeCompare(a.id) : b.occurredAt.localeCompare(a.occurredAt),
  );
}

/** Appends `addition` to a draft with a blank line between, trimming trailing whitespace of the draft. */
export function appendToDraft(draft: string, addition: string): string {
  const base = draft.replace(/\s+$/, "");
  return base ? `${base}\n\n${addition}` : addition;
}

/** "Insert Link" text for a published Help Center article (07 "KB panel"). */
export function kbLinkText(title: string, path: string, origin: string): string {
  return `${title}: ${origin.replace(/\/$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}

/** Lookup quick-view link for a record the ticket refers to. */
export function lookupHref(type: string, id: string): string {
  return `/support/search?type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`;
}
