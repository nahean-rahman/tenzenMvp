// BR-DISC-19 (approved D-31, B-63): the guest's browser-only recently viewed list (≤ 10 product ids, newest first).
import { describe, expect, it } from "vitest";
import { GUEST_RECENT_MAX as SHARED_MAX } from "@tenzen/shared";
import { addGuestViewTo, GUEST_RECENT_MAX, parseGuestViews } from "./guest-recent";

const at = (m: number) => new Date(Date.UTC(2026, 11, 12, 10, m));

describe("guest recently viewed list", () => {
  it("keeps at most 10 ids, newest first; a repeat view moves to the front without a duplicate", () => {
    expect(GUEST_RECENT_MAX).toBe(10);
    expect(GUEST_RECENT_MAX).toBe(SHARED_MAX); // the client copy matches the RECV-02 / CATL-12 schema limit
    let list = parseGuestViews(null);
    for (let i = 0; i < 12; i++) list = addGuestViewTo(list, `PRD-${9000 + i}`, at(i));
    expect(list).toHaveLength(10);
    expect(list[0]!.productId).toBe("PRD-9011");
    expect(list.at(-1)!.productId).toBe("PRD-9002");
    list = addGuestViewTo(list, "PRD-9005", at(30));
    expect(list).toHaveLength(10);
    expect(list.map((v) => v.productId).filter((id) => id === "PRD-9005")).toHaveLength(1);
    expect(list[0]!.productId).toBe("PRD-9005");
  });

  it("orders, caps and de-duplicates", () => {
    let list = addGuestViewTo([], "PRD-1001", at(1));
    list = addGuestViewTo(list, "PRD-1002", at(2));
    list = addGuestViewTo(list, "PRD-1001", at(3));
    expect(list.map((v) => v.productId)).toEqual(["PRD-1001", "PRD-1002"]);
    expect(list[0]!.viewedAt).toBe(at(3).toISOString());
    let many = list;
    for (let i = 0; i < 15; i++) many = addGuestViewTo(many, `PRD-${2000 + i}`, at(10 + i));
    expect(many).toHaveLength(GUEST_RECENT_MAX);
    expect(many[0]!.productId).toBe("PRD-2014");
    expect(many.at(-1)!.productId).toBe("PRD-2005");
  });

  it("ignores ids that are not PRD- product ids", () => {
    expect(addGuestViewTo([], "SUP-1001", at(1))).toEqual([]);
    expect(addGuestViewTo([], "<script>", at(1))).toEqual([]);
  });

  it("reads only valid stored values (damaged JSON, wrong shapes, bad ids or dates, duplicates, > 10)", () => {
    expect(parseGuestViews("not json")).toEqual([]);
    expect(parseGuestViews(JSON.stringify({ productId: "PRD-1001" }))).toEqual([]);
    const stored = [
      { productId: "PRD-1001", viewedAt: at(1).toISOString() },
      { productId: "PRD-1001", viewedAt: at(5).toISOString() },
      { productId: "bad", viewedAt: at(2).toISOString() },
      { productId: "PRD-1002", viewedAt: "yesterday-ish" },
      { productId: "PRD-1003", viewedAt: at(3).toISOString() },
      null,
      ...Array.from({ length: 12 }, (_, i) => ({ productId: `PRD-${3000 + i}`, viewedAt: at(20 + i).toISOString() })),
    ];
    const list = parseGuestViews(JSON.stringify(stored));
    expect(list).toHaveLength(10);
    expect(list[0]!.productId).toBe("PRD-3011");
    expect(new Set(list.map((v) => v.productId)).size).toBe(10);
    expect(list.every((v) => /^PRD-\d{4,8}$/.test(v.productId))).toBe(true);
  });
});
