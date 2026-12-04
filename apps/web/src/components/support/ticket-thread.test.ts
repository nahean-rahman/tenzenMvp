import { describe, expect, it } from "vitest";
import type { SupportTicketMessage, TicketEvent } from "@tenzen/shared";
import { appendToDraft, kbLinkText, lookupHref, newestFirst, requesterParty, toCaseEvent, toCaseMessage } from "./ticket-thread";

const msg = (over: Partial<SupportTicketMessage>): SupportTicketMessage => ({
  id: "00000000-0000-4000-8000-000000000001",
  body: "Hello",
  author: { kind: "requester", name: "Emma Schneider", userId: "00000000-0000-4000-8000-0000000000aa" },
  internal: false,
  attachments: [],
  sourceTicketId: null,
  createdAt: "2026-11-24T10:00:00Z",
  ...over,
});

describe("WF-079 ticket thread mapping", () => {
  it("maps requesters to their party and agents to staff", () => {
    expect(requesterParty("supplier")).toBe("supplier");
    expect(requesterParty("buyer")).toBe("buyer");
    expect(requesterParty("staff")).toBe("staff");
    const me = "00000000-0000-4000-8000-0000000000bb";
    const r = toCaseMessage(msg({}), "buyer", me);
    expect(r).toMatchObject({ party: "buyer", isInternal: false, isMine: false });
    const a = toCaseMessage(msg({ author: { kind: "agent", name: "Sadia", userId: me }, internal: true }), "buyer", me);
    expect(a).toMatchObject({ party: "staff", isInternal: true, isMine: true, sender: { name: "Sadia", role: "Tenzen Support" } });
    expect(toCaseMessage(msg({ sourceTicketId: "TKT-8820" }), "buyer", me).sender?.role).toBe("from merged TKT-8820");
    expect(toCaseMessage(msg({ author: { kind: "system", name: "Tenzen.shop", userId: null } }), "supplier", me).party).toBe("system");
  });

  it("maps timeline actors and sorts newest first", () => {
    const base: TicketEvent = {
      id: "00000000-0000-4000-8000-000000000010",
      kind: "status_changed",
      fromStatus: null,
      toStatus: "open",
      actor: { name: "Emma", kind: "user", role: "buyer" },
      visibility: "parties",
      occurredAt: "2026-11-24T10:00:00Z",
    };
    expect(toCaseEvent(base, "buyer").actor).toEqual({ kind: "buyer", name: "Emma" });
    expect(toCaseEvent({ ...base, actor: { name: "Sadia", kind: "staff" } }, "buyer").actor.kind).toBe("staff");
    expect(toCaseEvent({ ...base, actor: { name: "Tenzen.shop", kind: "system" } }, "buyer").actor.kind).toBe("system");
    expect(toCaseEvent({ ...base, actor: { name: "Rafi", kind: "user" } }, "supplier").actor.kind).toBe("supplier");
    const later = { ...base, id: "00000000-0000-4000-8000-000000000011", occurredAt: "2026-11-25T10:00:00Z" };
    expect(newestFirst([base, later]).map((e) => e.id)).toEqual([later.id, base.id]);
  });

  it("builds composer text and lookup links", () => {
    expect(appendToDraft("", "Hi")).toBe("Hi");
    expect(appendToDraft("Thanks \n", "Link")).toBe("Thanks\n\nLink");
    expect(kbLinkText("Confirm delivery", "/help/confirm-delivery", "https://staging.example/")).toBe(
      "Confirm delivery: https://staging.example/help/confirm-delivery",
    );
    expect(lookupHref("order", "ORD-24018")).toBe("/support/search?type=order&id=ORD-24018");
  });
});
