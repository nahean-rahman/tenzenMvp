import { describe, expect, it } from "vitest";
import { onboardedBuyerWorkspace } from "./onboarding";

describe("onboardedBuyerWorkspace (review M0 N1)", () => {
  it("is the workspace ME-01 lists for a buyer Owner (shared workspacesFor)", () => {
    expect(onboardedBuyerWorkspace({ publicId: "BUY-2001", name: "Nordhaus Living GmbH (fictional)" })).toEqual({
      key: "buyer:BUY-2001",
      kind: "buyer",
      label: "Nordhaus Living GmbH (fictional)",
      roleLabel: "Buyer workspace - Owner",
      homePath: "/buyer",
      companyId: "BUY-2001",
    });
  });
});
