"use client";
// NTF-01…04 for the notification centres (`/buyer/notifications`, `/supplier/notifications`; M5 scope §9 D10, WF-055,
// WF-114 page). NTF-01 takes the 05 §13 `type` filter (M5), `workspace`, `unread` and a cursor.
import type { NotificationCategory } from "@tenzen/shared";
import type { AppNotification, NotificationPage, WorkspaceKind } from "@/components/shell/types";
import { query, request } from "./http";

export type { AppNotification, NotificationPage };

export interface NotificationQuery {
  workspace: WorkspaceKind;
  type?: NotificationCategory | null;
  unread?: boolean;
  cursor?: string | null;
  limit?: number;
}

/** NTF-01 */
export const listNotifications = (q: NotificationQuery) =>
  request<NotificationPage>(
    `/api/v1/notifications${query({
      workspace: q.workspace,
      type: q.type ?? null,
      unread: q.unread ? "true" : null,
      cursor: q.cursor ?? null,
      limit: q.limit ?? 20,
    })}`,
  );

/** NTF-03 */
export const markNotificationRead = (id: string) =>
  request<AppNotification>(`/api/v1/notifications/${encodeURIComponent(id)}/read`, { method: "POST" });

/** NTF-04 (one workspace; optionally one type). */
export const markAllNotificationsRead = (workspace: WorkspaceKind, category?: NotificationCategory | null) =>
  request<{ updated: number }>("/api/v1/notifications/read-all", {
    method: "POST",
    body: { workspace, ...(category ? { category } : {}) },
  });
