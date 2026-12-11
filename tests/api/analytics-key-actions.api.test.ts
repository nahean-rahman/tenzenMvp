// BR-MKT-05: the route wrapper records a key-action event for the acting user after a successful write, and never for a
// failed one. The analytics module itself (BR-MKT-03 gating, payload, no-op) is unit-tested in server/analytics.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as AnalyticsModule from "../../apps/web/src/server/analytics";

const track = vi.fn();
vi.mock("../../apps/web/src/server/analytics", async (orig) => ({
  ...(await orig<typeof AnalyticsModule>()),
  track: (...args: unknown[]) => track(...args),
}));

const { POST: onboard } = await import("../../apps/web/src/app/api/v1/onboarding/buyer/route");
const { call, createUser, db, signIn, uniqueEmail } = await import("./_helpers");

afterAll(async () => db.$disconnect());
beforeEach(() => track.mockReset());

const body = {
  company: { name: "Analytics Test Co (fictional)", businessType: "importer", size: "11-50" },
  location: { country: "DE", city: "Hamburg" },
  contact: {
    contactName: "Ana Test",
    jobTitle: "Buyer",
    phone: "+4940123456",
    email: "ana.test@example.test",
  },
  sourcing: { annualVolumeRange: "50k-250k", targetMarkets: ["DE"] },
};

describe("key-action analytics in the route wrapper (BR-MKT-05)", () => {
  it("fires buyer_onboarded once for the acting user after ONB-01 succeeds, and not when it fails", async () => {
    const u = await createUser({ email: uniqueEmail("analytics") });
    const { jar } = await signIn(u.email);
    const ok = await call(onboard, "/api/v1/onboarding/buyer", { jar, body });
    expect(ok.status).toBe(201);
    expect(track).toHaveBeenCalledTimes(1);
    expect(track.mock.calls[0]![0]).toBe("buyer_onboarded");
    expect(track.mock.calls[0]![1]).toMatchObject({ distinctId: u.id });
    expect(JSON.stringify(track.mock.calls[0]![1])).not.toContain("example.test");

    track.mockReset();
    const again = await call(onboard, "/api/v1/onboarding/buyer", { jar, body }); // 409: already onboarded
    expect(again.status).toBe(409);
    expect(track).not.toHaveBeenCalled();

    const anon = await call(onboard, "/api/v1/onboarding/buyer", { body });
    expect(anon.status).toBe(401);
    expect(track).not.toHaveBeenCalled();
  });
});
