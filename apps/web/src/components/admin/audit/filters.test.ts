import { describe, expect, it } from "vitest";
import { entityRefText, rangeBounds, withMaskMarkers } from "./filters";

describe("WF-074 audit filters", () => {
  const at = new Date(2026, 10, 24, 15, 30);
  it("presets end now and start at local midnight", () => {
    const today = rangeBounds({ range: "today", from: null, to: null }, at);
    expect(today.from).toBe(new Date(2026, 10, 24).toISOString());
    expect(today.to).toBe(at.toISOString());
    expect(rangeBounds({ range: "7d", from: null, to: null }, at).from).toBe(new Date(2026, 10, 18).toISOString());
    expect(rangeBounds({ range: "30d", from: null, to: null }, at).from).toBe(new Date(2026, 9, 26).toISOString());
  });
  it("all time has no bounds (export then asks for a range)", () => {
    expect(rangeBounds({ range: "all", from: null, to: null }, at)).toEqual({ from: null, to: null });
  });
  it("custom covers whole local days", () => {
    const b = rangeBounds({ range: "custom", from: "2026-11-01", to: "2026-11-02" }, at);
    expect(b.from).toBe(new Date(2026, 10, 1).toISOString());
    expect(b.to).toBe(new Date(2026, 10, 2, 23, 59, 59, 999).toISOString());
  });
  it("marks masked paths so JsonDiff shows Hidden (BR-FIN-11)", () => {
    const after = { amountMinor: null, items: [{ totalMinor: null, sku: "A" }], status: "paid" };
    const out = withMaskMarkers(after, "after", ["after.amountMinor", "after.items.0.totalMinor", "before.x"]);
    expect(out).toEqual({ amountMinor: { masked: true }, items: [{ totalMinor: { masked: true }, sku: "A" }], status: "paid" });
    expect(after.amountMinor).toBeNull();
    expect(withMaskMarkers(null, "after", ["after.a"])).toBeNull();
  });
});

describe("WF-074 object reference (UX-7)", () => {
  it("prefers the public ID, shortens an internal UUID and keeps other IDs", () => {
    expect(entityRefText({ entityPublicId: "ORD-24009", entityId: "3f9a2c1b-0000-4000-8000-000000000001" })).toBe("ORD-24009");
    expect(entityRefText({ entityPublicId: null, entityId: "3f9a2c1b-0000-4000-8000-000000000001" })).toBe("#3f9a2c1b");
    expect(entityRefText({ entityPublicId: null, entityId: "fx.usd_bdt" })).toBe("fx.usd_bdt");
    expect(entityRefText({ entityPublicId: null, entityId: null })).toBe("—");
  });
});
