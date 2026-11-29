// NTF-01 … NTF-04: the caller's own notifications only (notification.user_id = caller). Another user's
// notification is 404. Workspace comes from the deep link prefix (/buyer, /supplier, /admin, /support) or
// data.workspace; category from data.category or the type prefix (e.g. `order.accepted` → orders).
import type { Prisma } from "@tenzen/db";
import type { NotificationCategory, WorkspaceKind } from "@tenzen/shared";
import { now } from "../clock";
import { db } from "../db";
import { notFound } from "../http/errors";
import { decodeCursor, encodeCursor } from "./uploads";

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

export function workspaceOf(n: Pick<Row, "link" | "data">): WorkspaceKind {
  const d = dataOf(n as Row);
  if (d.workspace === "buyer" || d.workspace === "supplier" || d.workspace === "admin" || d.workspace === "support") {
    return d.workspace;
  }
  const m = /^\/(buyer|supplier|admin|support)(\/|$)/.exec(n.link ?? "");
  return (m?.[1] as WorkspaceKind | undefined) ?? "buyer";
}

export function notificationDto(n: Row) {
  const d = dataOf(n);
  const entity =
    d.entity && typeof d.entity === "object" && "type" in d.entity && "id" in d.entity
      ? { type: String((d.entity as { type: unknown }).type), id: String((d.entity as { id: unknown }).id) }
      : null;
  return {
    id: n.id,
    type: n.type,
    category: categoryOf(n),
    workspace: workspaceOf(n),
    title: n.title,
    body: n.body,
    link: n.link ?? "/",
    entity,
    readAt: n.readAt ? n.readAt.toISOString() : null,
    createdAt: n.createdAt.toISOString(),
  };
}

function filters(userId: string, workspace?: WorkspaceKind, category?: NotificationCategory): Prisma.NotificationWhereInput {
  const and: Prisma.NotificationWhereInput[] = [{ userId, channel: "in_app" }];
  if (workspace) {
    and.push({
      OR: [
        { data: { path: ["workspace"], equals: workspace } },
        { link: { startsWith: `/${workspace}` } },
      ],
    });
  }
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

export async function listNotifications(
  userId: string,
  q: { workspace?: WorkspaceKind; category?: NotificationCategory; unread?: boolean; cursor?: string; limit: number },
) {
  const where = filters(userId, q.workspace, q.category);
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
    unreadCountFor(userId, q.workspace),
  ]);
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    items: page.map(notificationDto),
    nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null,
    unreadCount,
  };
}

export async function unreadCountFor(userId: string, workspace?: WorkspaceKind): Promise<number> {
  const where = filters(userId, workspace);
  (where.AND as Prisma.NotificationWhereInput[]).push({ readAt: null });
  return db().notification.count({ where });
}

/** NTF-03: idempotent; someone else's notification is 404. */
export async function markRead(userId: string, id: string) {
  const n = await db().notification.findFirst({ where: { id, userId } });
  if (!n) throw notFound("Notification");
  if (n.readAt) return notificationDto(n);
  return notificationDto(await db().notification.update({ where: { id }, data: { readAt: now() } }));
}

export async function markAllRead(userId: string, workspace?: WorkspaceKind, category?: NotificationCategory) {
  const where = filters(userId, workspace, category);
  (where.AND as Prisma.NotificationWhereInput[]).push({ readAt: null });
  const r = await db().notification.updateMany({ where, data: { readAt: now() } });
  return { updated: r.count };
}
