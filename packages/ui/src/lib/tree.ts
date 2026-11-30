/** Pure helpers for TreeEditor (category taxonomy). Immutable: every edit returns a new tree. No React, no DOM. */

export interface TreeNode {
  id: string;
  label: string;
  children?: readonly TreeNode[];
  /** Archived nodes stay visible (with an "Archived" badge) but cannot get new children or be archived again. */
  archived?: boolean;
  /** Short secondary text, e.g. "HS 6305" or "24 products". */
  meta?: string;
}

export interface VisibleTreeNode {
  node: TreeNode;
  level: number;
  parentId: string | null;
  posInSet: number;
  setSize: number;
  hasChildren: boolean;
  expanded: boolean;
}

/** Rows a user can currently see (children of collapsed nodes are skipped), in display order. */
export function flattenVisible(
  nodes: readonly TreeNode[],
  expanded: ReadonlySet<string>,
  level = 1,
  parentId: string | null = null,
): VisibleTreeNode[] {
  const out: VisibleTreeNode[] = [];
  nodes.forEach((node, i) => {
    const hasChildren = (node.children?.length ?? 0) > 0;
    const isOpen = hasChildren && expanded.has(node.id);
    out.push({
      node,
      level,
      parentId,
      posInSet: i + 1,
      setSize: nodes.length,
      hasChildren,
      expanded: isOpen,
    });
    if (isOpen) out.push(...flattenVisible(node.children ?? [], expanded, level + 1, node.id));
  });
  return out;
}

export function findNode(nodes: readonly TreeNode[], id: string): TreeNode | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    const hit = findNode(n.children ?? [], id);
    if (hit) return hit;
  }
  return null;
}

/** Ancestor ids from the root down to (not including) `id`; null if `id` is not in the tree. */
export function ancestorsOf(
  nodes: readonly TreeNode[],
  id: string,
  trail: string[] = [],
): string[] | null {
  for (const n of nodes) {
    if (n.id === id) return trail;
    const hit = ancestorsOf(n.children ?? [], id, [...trail, n.id]);
    if (hit) return hit;
  }
  return null;
}

function mapTree(nodes: readonly TreeNode[], fn: (n: TreeNode) => TreeNode): TreeNode[] {
  return nodes.map((n) => {
    const mapped = fn(n);
    return mapped.children ? { ...mapped, children: mapTree(mapped.children, fn) } : mapped;
  });
}

export function renameNode(nodes: readonly TreeNode[], id: string, label: string): TreeNode[] {
  return mapTree(nodes, (n) => (n.id === id ? { ...n, label } : n));
}

export function archiveNode(nodes: readonly TreeNode[], id: string): TreeNode[] {
  return mapTree(nodes, (n) => (n.id === id ? { ...n, archived: true } : n));
}

/** Appends `child` under `parentId` (or at the root when null). */
export function addChild(
  nodes: readonly TreeNode[],
  parentId: string | null,
  child: TreeNode,
): TreeNode[] {
  if (parentId === null) return [...nodes, child];
  return mapTree(nodes, (n) =>
    n.id === parentId ? { ...n, children: [...(n.children ?? []), child] } : n,
  );
}

export type MoveDirection = "up" | "down";

/** Siblings list that contains `id`, and its index there. */
function siblingsOf(
  nodes: readonly TreeNode[],
  id: string,
): { list: readonly TreeNode[]; index: number } | null {
  const index = nodes.findIndex((n) => n.id === id);
  if (index >= 0) return { list: nodes, index };
  for (const n of nodes) {
    const hit = siblingsOf(n.children ?? [], id);
    if (hit) return hit;
  }
  return null;
}

export function canMove(nodes: readonly TreeNode[], id: string, dir: MoveDirection): boolean {
  const s = siblingsOf(nodes, id);
  if (!s) return false;
  return dir === "up" ? s.index > 0 : s.index < s.list.length - 1;
}

/** Swaps `id` with its previous/next sibling. Moves stay within the same parent. */
export function moveSibling(
  nodes: readonly TreeNode[],
  id: string,
  dir: MoveDirection,
): TreeNode[] {
  const swap = (list: readonly TreeNode[]): TreeNode[] => {
    const i = list.findIndex((n) => n.id === id);
    if (i < 0) return list.map((n) => (n.children ? { ...n, children: swap(n.children) } : n));
    const j = dir === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= list.length) return [...list];
    const next = [...list];
    [next[i], next[j]] = [next[j] as TreeNode, next[i] as TreeNode];
    return next;
  };
  return swap(nodes);
}

export type TreeKeyResult =
  | { type: "focus"; id: string }
  | { type: "expand"; id: string }
  | { type: "collapse"; id: string }
  | { type: "expandSiblings"; ids: string[] }
  | null;

/**
 * WAI-ARIA APG tree keyboard model: Up/Down move, Right expands or enters the first child, Left collapses or goes to
 * the parent, Home/End jump, `*` expands all siblings. Returns what the component should do (or null).
 */
export function treeKeyAction(
  visible: readonly VisibleTreeNode[],
  focusedId: string,
  key: string,
): TreeKeyResult {
  const i = visible.findIndex((v) => v.node.id === focusedId);
  if (i < 0) return visible[0] ? { type: "focus", id: visible[0].node.id } : null;
  const cur = visible[i] as VisibleTreeNode;
  switch (key) {
    case "ArrowDown":
      return visible[i + 1] ? { type: "focus", id: visible[i + 1]!.node.id } : null;
    case "ArrowUp":
      return i > 0 ? { type: "focus", id: visible[i - 1]!.node.id } : null;
    case "Home":
      return { type: "focus", id: visible[0]!.node.id };
    case "End":
      return { type: "focus", id: visible[visible.length - 1]!.node.id };
    case "ArrowRight":
      if (!cur.hasChildren) return null;
      if (!cur.expanded) return { type: "expand", id: cur.node.id };
      return visible[i + 1] ? { type: "focus", id: visible[i + 1]!.node.id } : null;
    case "ArrowLeft":
      if (cur.hasChildren && cur.expanded) return { type: "collapse", id: cur.node.id };
      return cur.parentId ? { type: "focus", id: cur.parentId } : null;
    case "*":
      return {
        type: "expandSiblings",
        ids: visible
          .filter((v) => v.parentId === cur.parentId && v.hasChildren)
          .map((v) => v.node.id),
      };
    default:
      return null;
  }
}

/** Type-ahead: next visible node (after the focused one, wrapping) whose label starts with `char`. */
export function typeAheadTarget(
  visible: readonly VisibleTreeNode[],
  focusedId: string,
  char: string,
): string | null {
  if (char.length !== 1 || !/\S/.test(char)) return null;
  const c = char.toLowerCase();
  const start = visible.findIndex((v) => v.node.id === focusedId);
  for (let step = 1; step <= visible.length; step += 1) {
    const v = visible[(start + step) % visible.length];
    if (v && v.node.label.toLowerCase().startsWith(c)) return v.node.id;
  }
  return null;
}
