// NTF-01 … NTF-04: the caller's own notifications only (notification.user_id = caller). Another user's
// notification is 404. Category from data.category or the type prefix (e.g. `order.accepted` → orders).
// Workspace (review M0 N2), one rule for the DTO and the filters: data.workspace wins; else the deep link's app prefix
// on a path boundary (/supplier, /supplier/…, /supplier?…; never /supplierx); else the first workspace the user
// holds (the same default as the active workspace, D-13), or buyer (the Marketplace app) when they hold none.
// NTF-03/04 change read state and are audit-logged (BR-GEN-07; proposed exception BR-GEN-21, B-47).
import { Prisma, writeAudit } from "@tenzen/db";
import { WORKSPACE_KINDS, workspacesFor, type NotificationCategory, type WorkspaceKind } from "@tenzen/shared";
import { now } from "../clock";
import { db } from "../db";
import { getFlags } from "../flags";
import { notFound } from "../http/errors";
import { assertWriteAllowed, type WriteGateCaller } from "../http/write-gate";
import { decodeCursor, encodeCursor } from "./uploads";

interface Meta {
  ip: string | null;
  userAgent: string | null;
}

type Row = Prisma.NotificationGetPayload<object>;

const TYPE_CATEGORY: Record<string, NotificationCategory> = {
  account: "account",
  auth: "account",
  user: "account",
  verification: "verification",
  document: "verification",
  product: "products",
  moderation: "products",
  inquiry: "inquiries",
  rfq: "rfqs",
  quotation: "quotations",
  order: "orders",
  delivery: "orders",
  shipment: "shipments",
  payment: "payments",
  settlement: "payments",
  invoice: "payments",
  clearance: "payments",
  dispute: "disputes",
  ticket: "tickets",
};

const CATEGORY_PREFIXES: Record<NotificationCategory, string[]> = Object.entries(TYPE_CATEGORY).reduce(
  (acc, [prefix, cat]) => {
    (acc[cat] ??= []).push(prefix);
    return acc;
  },
  {} as Record<NotificationCategory, string[]>,
);

function dataOf(n: Row): Record<string, unknown> {
  return n.data && typeof n.data === "object" && !Array.isArray(n.data) ? (n.data as Record<string, unknown>) : {};
}

export function categoryOf(n: Pick<Row, "type" | "data">): NotificationCategory {
  const d = dataOf(n as Row);
  if (typeof d.category === "string") return d.category as NotificationCategory;
  return TYPE_CATEGORY[n.type.split(".")[0] ?? ""] ?? "system";
}

const isWorkspaceKind = (v: unknown): v is WorkspaceKind =>
  typeof v === "string" && (WORKSPACE_KINDS as readonly string[]).includes(v);

/** The app a deep link belongs to, on a path boundary (`/supplier`, `/supplier/…`, `/supplier?…`, `/supplier#…`). */
export function linkWorkspace(link: string | null | undefined): WorkspaceKind | null {
  const m = /^\/(buyer|supplier|admin|support)(?:[/?#]|$)/.exec(link ?? "");
  return (m?.[1] as WorkspaceKind | undefined) ?? null;
}

export function workspaceOf(n: Pick<Row, "link" | "data">, fallback: WorkspaceKind = "buyer"): WorkspaceKind {
  const d = dataOf(n as Row);
  if (isWorkspaceKind(d.workspace)) return d.workspace;
  return linkWorkspace(n.link) ?? fallback;
}

/** The user's first workspace (workspacesFor order, D-13): the fallback for notifications without a hint. */
export async function defaultWorkspaceFor(userId: string): Promise<WorkspaceKind> {
  const [memberships, staff, flags] = await Promise.all([
    db().membership.findMany({ where: { userId }, select: { companyKind: true, role: true } }),
    db().staffRoleAssignment.findMany({ where: { userId }, select: { role: true } }),
    getFlags(),
  ]);
  const ws = workspacesFor(
    {
      memberships: memberships.map((m) => ({ companyKind: m.companyKind, role: m.role, companyPublicId: "", companyName: "" })),
      staffRoles: staff.map((r) => r.role),
    },
    { supportNoAdminConsole: flags.FF_SUPPORT_NO_ADMIN_CONSOLE },
  );
  return ws[0]?.kind ?? "buyer";
}

/** Prisma filter selecting exactly the notifications that workspaceOf(n, fallback) assigns to `ws`. */
function workspaceWhere(ws: WorkspaceKind, fallback: WorkspaceKind): Prisma.NotificationWhereInput {
  const hinted = (k: WorkspaceKind): Prisma.NotificationWhereInput => ({ data: { path: ["workspace"], equals: k } });
  // No valid data.workspace. `equals: AnyNull` matches rows without the key (a plain NOT would drop them: SQL NULL).
  const noHint: Prisma.NotificationWhereInput = {
    OR: [{ data: { path: ["workspace"], equals: Prisma.AnyNull } }, { NOT: { OR: WORKSPACE_KINDS.map(hinted) } }],
  };
  const linkIs = (k: WorkspaceKind): Prisma.NotificationWhereInput => ({
    OR: [
      { link: `/${k}` },
      { link: { startsWith: `/${k}/` } },
      { link: { startsWith: `/${k}?` } },
      { link: { startsWith: `/${k}#` } },
    ],
  });
  const branches: Prisma.NotificationWhereInput[] = [hinted(ws), { AND: [noHint, linkIs(ws)] }];
  if (ws === fallback) {
    branches.push({ AND: [noHint, { OR: [{ link: null }, { NOT: { OR: WORKSPACE_KINDS.map(linkIs) } }] }] });
  }
  return { OR: branches };
}

export function notificationDto(n: Row, fallback: WorkspaceKind = "buyer") {
  const d = dataOf(n);
  const entity =
    d.entity && typeof d.entity === "object" && "type" in d.entity && "id" in d.entity
      ? { type: String((d.entity as { type: unknown }).type), id: String((d.entity as { id: unknown }).id) }
      : null;
  return {
    id: n.id,
    type: n.type,
    category: categoryOf(n),
    workspace: workspaceOf(n, fallback),
    title: n.title,
    body: n.body,
    link: n.link ?? "/",
    entity,
    readAt: n.readAt ? n.readAt.toISOString() : null,
    createdAt: n.createdAt.toISOString(),
  };
}

function filters(
  userId: string,
  fallback: WorkspaceKind,
  workspace?: WorkspaceKind,
  category?: NotificationCategory,
): Prisma.NotificationWhereInput {
  const and: Prisma.NotificationWhereInput[] = [{ userId, channel: "in_app" }];
  if (workspace) and.push(workspaceWhere(workspace, fallback));
  if (category) {
    and.push({
      OR: [
        { data: { path: ["category"], equals: category } },
        ...(CATEGORY_PREFIXES[category] ?? []).map((p) => ({ type: { startsWith: `${p}.` } })),
      ],
    });
  }
  return { AND: and };
}

/**
 * NTF-01. `type` is the M5 name of the 05 §13 type filter (WF-055, `/buyer/notifications`; CTO D10); `category` is its
 * deprecated M0 alias (the query schema refuses both with different values).
 */
export async function listNotifications(
  userId: string,
  q: {
    workspace?: WorkspaceKind;
    type?: NotificationCategory;
    category?: NotificationCategory;
    unread?: boolean;
    cursor?: string;
    limit: number;
  },
) {
  const fallback = await defaultWorkspaceFor(userId);
  const where = filters(userId, fallback, q.workspace, q.type ?? q.category);
  const and = where.AND as Prisma.NotificationWhereInput[];
  if (q.unread) and.push({ readAt: null });
  const cursor = decodeCursor(q.cursor);
  if (cursor) {
    and.push({
      OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }],
    });
  }
  const [rows, unreadCount] = await Promise.all([
    db().notification.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: q.limit + 1 }),
    unreadCountFor(userId, q.workspace, fallback),
  ]);
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    items: page.map((n) => notificationDto(n, fallback)),
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
    unreadCount,
  };
}

export async function unreadCountFor(
  userId: string,
  workspace?: WorkspaceKind,
  fallback?: WorkspaceKind,
): Promise<number> {
  const where = filters(userId, fallback ?? (await defaultWorkspaceFor(userId)), workspace);
  (where.AND as Prisma.NotificationWhereInput[]).push({ readAt: null });
  return db().notification.count({ where });
}

/**
 * NTF-03: idempotent; someone else's notification is 404. A change of read state is audit-logged (BR-GEN-07).
 * `ctx` is the caller's session: a "view as" overlay is refused first (ADR-011 item 10 layer 3, T5-28 security S4).
 */
export async function markRead(ctx: WriteGateCaller & { user: { id: string } }, id: string, meta: Meta = { ip: null, userAgent: null }) {
  assertWriteAllowed(ctx);
  const userId = ctx.user.id;
  const n = await db().notification.findFirst({ where: { id, userId } });
  if (!n) throw notFound("Notification");
  const fallback = await defaultWorkspaceFor(userId);
  if (n.readAt) return notificationDto(n, fallback);
  const updated = await db().$transaction(async (tx) => {
    const at = now();
    const r = await tx.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: at } });
    if (r.count === 1) {
      await writeAudit(tx, {
        actor: { id: userId, role: "self" },
        action: "notification.read",
        entityType: "Notification",
        entityId: id,
        before: { readAt: null },
        after: { readAt: at.toISOString() },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    }
    return tx.notification.findUniqueOrThrow({ where: { id } });
  });
  return notificationDto(updated, fallback);
}

/** NTF-04: marks the filtered unread notifications read; one audit row with the count when anything changed. */
export async function markAllRead(
  ctx: WriteGateCaller & { user: { id: string } },
  workspace?: WorkspaceKind,
  category?: NotificationCategory,
  meta: Meta = { ip: null, userAgent: null },
) {
  assertWriteAllowed(ctx);
  const userId = ctx.user.id;
  const where = filters(userId, await defaultWorkspaceFor(userId), workspace, category);
  (where.AND as Prisma.NotificationWhereInput[]).push({ readAt: null });
  return db().$transaction(async (tx) => {
    const r = await tx.notification.updateMany({ where, data: { readAt: now() } });
    if (r.count > 0) {
      await writeAudit(tx, {
        actor: { id: userId, role: "self" },
        action: "notification.read_all",
        entityType: "Notification",
        after: { updated: r.count, workspace: workspace ?? null, category: category ?? null },
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    }
    return { updated: r.count };
  });
}
