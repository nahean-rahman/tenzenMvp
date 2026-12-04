// WF-010 / WF-011 flag-off behaviour (D-10, B-62): with FF_COLLECTIONS / FF_FEATURED_SUPPLIERS_HUB off the pages are
// a 404 like the CATL-08 / CATL-09 routes, and nothing is read from the catalogue. Flags are mocked; the services are
// spies that must not be called.
import { beforeEach, describe, expect, it, vi } from "vitest";

const flags = vi.hoisted(() => ({ value: {} as Record<string, boolean>, fail: false }));
const services = vi.hoisted(() => ({ getCollection: vi.fn(), featuredSuppliersHub: vi.fn() }));

vi.mock("@/server/flags", () => ({
  getFlags: async () => {
    if (flags.fail) throw new Error("db down");
    return flags.value;
  },
}));
vi.mock("@/server/services/discovery-hub", () => services);
vi.mock("./category-data", () => ({
  loadCatalogContext: async () => {
    throw new Error("catalog context must not be loaded while the flag is off");
  },
}));

const { loadCollection, loadHub, loadHubFlags } = await import("./hub-data");

describe("D-10 screens with their flag off", () => {
  beforeEach(() => {
    flags.value = { FF_COLLECTIONS: false, FF_FEATURED_SUPPLIERS_HUB: false };
    flags.fail = false;
    services.getCollection.mockReset();
    services.featuredSuppliersHub.mockReset();
  });

  it("WF-010 collection is not found and CATL-08 is not called", async () => {
    expect(await loadCollection("eco-jute-essentials", undefined, undefined)).toEqual({
      kind: "not_found",
    });
    expect(services.getCollection).not.toHaveBeenCalled();
  });

  it("WF-011 hub is not found and CATL-09 is not called", async () => {
    expect(await loadHub(undefined)).toEqual({ kind: "not_found" });
    expect(services.featuredSuppliersHub).not.toHaveBeenCalled();
  });

  it("treats a failed flag read as off (the M3 release switch is no longer read, T5-00)", async () => {
    flags.fail = true;
    expect(await loadHubFlags()).toEqual({
      collections: false,
      featuredHub: false,
      quoteRequest: false,
    });
    expect(await loadCollection("eco-jute-essentials", undefined, undefined)).toEqual({
      kind: "not_found",
    });
  });
});
