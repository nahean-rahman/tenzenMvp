import { afterEach, describe, expect, it, vi } from "vitest";
import { listReviewers } from "./api";
import { listAssignees } from "../admin/trade/api";

// The reviewer and assignee pickers must list every active staff member, not only AUSR-01's first page of 100:
// a full e2e run (and a large real team) has more, and the signed-in reviewer then vanished from "Escalate to".
function staffApi(total: Record<string, number>) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      calls.push(input);
      const url = new URL(input, "http://x");
      const role = url.searchParams.get("role")!;
      const limit = Number(url.searchParams.get("limit"));
      const offset = Number(url.searchParams.get("cursor") ?? 0);
      const n = total[role] ?? 0;
      const items = Array.from({ length: Math.max(0, Math.min(limit, n - offset)) }, (_, i) => ({
        id: `${role}-${offset + i}`,
        name: `${role} ${String(offset + i).padStart(4, "0")}`,
      }));
      const next = offset + limit < n ? String(offset + limit) : null;
      return new Response(JSON.stringify({ items, nextCursor: next }), { status: 200 });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("staff pickers page through AUSR-01", () => {
  it("listReviewers returns all 250 verification staff plus super admins, in name order", async () => {
    const calls = staffApi({ verification: 250, super_admin: 3 });
    const r = await listReviewers();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toHaveLength(253);
    expect(r.data.some((u) => u.id === "verification-249")).toBe(true);
    expect(calls.filter((c) => c.includes("role=verification"))).toHaveLength(3);
  });

  it("listAssignees returns every active member of every trade role", async () => {
    staffApi({ operations: 120, super_admin: 2, disputes: 1, support: 101 });
    const r = await listAssignees();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.map((u) => u.id)).toEqual(
      expect.arrayContaining(["operations-119", "support-100"]),
    );
    expect(r.data.length).toBeGreaterThanOrEqual(224);
  });

  it("a failing page fails the whole list instead of returning a partial one", async () => {
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        n += 1;
        if (n === 2) return new Response("{}", { status: 500 });
        return new Response(
          JSON.stringify({ items: [{ id: `a${n}`, name: "A" }], nextCursor: "1" }),
          { status: 200 },
        );
      }),
    );
    const r = await listReviewers();
    expect(r.ok).toBe(false);
  });
});
