import { describe, expect, it } from "vitest";
import {
  addChild,
  ancestorsOf,
  archiveNode,
  canMove,
  findNode,
  flattenVisible,
  moveSibling,
  renameNode,
  treeKeyAction,
  typeAheadTarget,
  type TreeNode,
} from "./tree";

const tree: TreeNode[] = [
  {
    id: "jute",
    label: "Jute",
    children: [
      { id: "bags", label: "Bags", children: [{ id: "totes", label: "Totes" }] },
      { id: "rugs", label: "Rugs" },
    ],
  },
  { id: "apparel", label: "Apparel", children: [{ id: "knit", label: "Knitwear" }] },
  { id: "leather", label: "Leather" },
];

describe("flattenVisible", () => {
  it("skips children of collapsed nodes and reports level/position", () => {
    const v = flattenVisible(tree, new Set(["jute"]));
    expect(v.map((x) => x.node.id)).toEqual(["jute", "bags", "rugs", "apparel", "leather"]);
    const bags = v[1]!;
    expect([
      bags.level,
      bags.posInSet,
      bags.setSize,
      bags.parentId,
      bags.hasChildren,
      bags.expanded,
    ]).toEqual([2, 1, 2, "jute", true, false]);
    expect(flattenVisible(tree, new Set(["bags"])).map((x) => x.node.id)).toEqual([
      "jute",
      "apparel",
      "leather",
    ]);
  });
});

describe("edits are immutable", () => {
  it("renames, archives and adds children", () => {
    const r = renameNode(tree, "totes", "Tote bags");
    expect(findNode(r, "totes")?.label).toBe("Tote bags");
    expect(findNode(tree, "totes")?.label).toBe("Totes");
    expect(findNode(archiveNode(tree, "rugs"), "rugs")?.archived).toBe(true);
    const a = addChild(tree, "leather", { id: "wallets", label: "Wallets" });
    expect(findNode(a, "leather")?.children?.map((c) => c.id)).toEqual(["wallets"]);
    expect(addChild(tree, null, { id: "x", label: "X" }).at(-1)?.id).toBe("x");
  });
  it("moves within siblings only and respects edges", () => {
    expect(moveSibling(tree, "rugs", "up")[0]?.children?.map((c) => c.id)).toEqual([
      "rugs",
      "bags",
    ]);
    expect(moveSibling(tree, "leather", "up").map((n) => n.id)).toEqual([
      "jute",
      "leather",
      "apparel",
    ]);
    expect(moveSibling(tree, "jute", "up").map((n) => n.id)).toEqual([
      "jute",
      "apparel",
      "leather",
    ]);
    expect(canMove(tree, "jute", "up")).toBe(false);
    expect(canMove(tree, "jute", "down")).toBe(true);
    expect(canMove(tree, "totes", "down")).toBe(false);
    expect(canMove(tree, "missing", "down")).toBe(false);
  });
  it("finds ancestors", () => {
    expect(ancestorsOf(tree, "totes")).toEqual(["jute", "bags"]);
    expect(ancestorsOf(tree, "jute")).toEqual([]);
    expect(ancestorsOf(tree, "nope")).toBeNull();
  });
});

describe("treeKeyAction (WAI-ARIA tree)", () => {
  const v = flattenVisible(tree, new Set(["jute"]));
  it("moves with Up/Down/Home/End", () => {
    expect(treeKeyAction(v, "jute", "ArrowDown")).toEqual({ type: "focus", id: "bags" });
    expect(treeKeyAction(v, "bags", "ArrowUp")).toEqual({ type: "focus", id: "jute" });
    expect(treeKeyAction(v, "jute", "ArrowUp")).toBeNull();
    expect(treeKeyAction(v, "rugs", "Home")).toEqual({ type: "focus", id: "jute" });
    expect(treeKeyAction(v, "jute", "End")).toEqual({ type: "focus", id: "leather" });
  });
  it("Right expands a closed node, then enters its first child", () => {
    expect(treeKeyAction(v, "bags", "ArrowRight")).toEqual({ type: "expand", id: "bags" });
    expect(treeKeyAction(v, "jute", "ArrowRight")).toEqual({ type: "focus", id: "bags" });
    expect(treeKeyAction(v, "leather", "ArrowRight")).toBeNull();
  });
  it("Left collapses an open node, otherwise goes to the parent", () => {
    expect(treeKeyAction(v, "jute", "ArrowLeft")).toEqual({ type: "collapse", id: "jute" });
    expect(treeKeyAction(v, "rugs", "ArrowLeft")).toEqual({ type: "focus", id: "jute" });
    expect(treeKeyAction(v, "leather", "ArrowLeft")).toBeNull();
  });
  it("* expands every sibling with children", () =>
    expect(treeKeyAction(v, "leather", "*")).toEqual({
      type: "expandSiblings",
      ids: ["jute", "apparel"],
    }));
  it("type-ahead finds the next match and wraps", () => {
    expect(typeAheadTarget(v, "jute", "r")).toBe("rugs");
    expect(typeAheadTarget(v, "leather", "j")).toBe("jute");
    expect(typeAheadTarget(v, "jute", "z")).toBeNull();
    expect(typeAheadTarget(v, "jute", "Enter")).toBeNull();
  });
});
