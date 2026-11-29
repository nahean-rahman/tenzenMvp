import { describe, expect, it } from "vitest";
import { parseWorkspaceKey, resolveActiveWorkspace, workspacesFor } from "./workspaces";

const buyer = { companyKind: "buyer" as const, companyPublicId: "BUY-2001", companyName: "Nordlicht Home GmbH", role: "owner" as const };
const supplier = { companyKind: "supplier" as const, companyPublicId: "SUP-1001", companyName: "Rupsha Jute Mills", role: "sales" as const };

describe("role-aware workspace switcher (D-13)", () => {
  it.each([
    ["no roles", [], [], []],
    ["buyer only", [buyer], [], ["buyer:BUY-2001"]],
    ["buyer + supplier", [buyer, supplier], [], ["buyer:BUY-2001", "supplier:SUP-1001"]],
    ["super admin", [], ["super_admin"], ["admin", "support"]],
    ["support only", [], ["support"], ["support"]],
    ["finance", [], ["finance"], ["admin"]],
    ["finance + support", [], ["finance", "support"], ["admin", "support"]],
  ] as const)("%s", (_l, memberships, staffRoles, keys) => {
    expect(workspacesFor({ memberships, staffRoles }).map((w) => w.key)).toEqual(keys);
  });

  it("labels and home paths", () => {
    const [ws] = workspacesFor({ memberships: [supplier], staffRoles: [] });
    expect(ws).toEqual({
      key: "supplier:SUP-1001",
      kind: "supplier",
      label: "Rupsha Jute Mills",
      roleLabel: "Supplier workspace - Sales",
      homePath: "/supplier",
      companyId: "SUP-1001",
    });
  });

  it("parses keys and rejects mismatched prefixes", () => {
    expect(parseWorkspaceKey("buyer:BUY-2001")).toEqual({ kind: "buyer", companyPublicId: "BUY-2001" });
    expect(parseWorkspaceKey("admin")).toEqual({ kind: "admin", companyPublicId: null });
    expect(parseWorkspaceKey("buyer:SUP-1001")).toBeNull();
    expect(parseWorkspaceKey("root")).toBeNull();
  });

  it("falls back to the first workspace when the stored key is no longer valid", () => {
    const ws = workspacesFor({ memberships: [buyer, supplier], staffRoles: [] });
    expect(resolveActiveWorkspace("supplier:SUP-1001", ws)?.key).toBe("supplier:SUP-1001");
    expect(resolveActiveWorkspace("supplier:SUP-9999", ws)?.key).toBe("buyer:BUY-2001");
    expect(resolveActiveWorkspace(null, [])).toBeNull();
  });
});
