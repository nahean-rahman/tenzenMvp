"use client";
// Admin settings clients (03 §E, 06 §14; M5 scope §9 D12): SET-01/02 sections (WF-075 system and the security,
// marketplace, fees, orders sections), ROLE-01…04 custom roles, NTPL-01/02 notification templates. Types are the shared
// Zod schemas' inferred types, which m5.test.ts keeps equal to docs/api/openapi.yaml.
import type {
  CustomRole,
  CustomRoleCreateInput,
  CustomRoleUpdateInput,
  NotificationTemplate,
  NotificationTemplateChannel,
  NotificationTemplateList,
  NotificationTemplateUpdateInput,
  RoleMatrix,
  SettingValue,
  SettingsSection,
  SettingsSectionView,
} from "@tenzen/shared";
import { query, request } from "@/components/notifications/http";

export type {
  CustomRole,
  NotificationTemplate,
  NotificationTemplateChannel,
  RoleMatrix,
  SettingValue,
  SettingsSection,
  SettingsSectionView,
};

/** SET-01 */
export const getSettingsSection = (section: SettingsSection) =>
  request<SettingsSectionView>(`/api/v1/admin/settings/${section}`);

/** SET-02 (only editable keys; fixed values answer 422 `read_only`). */
export const updateSettingsSection = (section: SettingsSection, values: { key: string; value: unknown }[]) =>
  request<SettingsSectionView>(`/api/v1/admin/settings/${section}`, { method: "PUT", body: { values } });

/** ROLE-01 */
export const getRoleMatrix = () => request<RoleMatrix>("/api/v1/admin/settings/roles");
/** ROLE-02 */
export const createCustomRole = (body: CustomRoleCreateInput) =>
  request<CustomRole>("/api/v1/admin/settings/roles", { method: "POST", body });
/** ROLE-03 */
export const updateCustomRole = (id: string, body: CustomRoleUpdateInput) =>
  request<CustomRole>(`/api/v1/admin/settings/roles/${encodeURIComponent(id)}`, { method: "PATCH", body });
/** ROLE-04 */
export const deleteCustomRole = (id: string) =>
  request<null>(`/api/v1/admin/settings/roles/${encodeURIComponent(id)}`, { method: "DELETE" });

export interface TemplateQuery {
  eventKey?: string | null;
  channel?: NotificationTemplateChannel | null;
  q?: string | null;
}
/** NTPL-01 */
export const listNotificationTemplates = (q: TemplateQuery) =>
  request<NotificationTemplateList>(
    `/api/v1/admin/settings/notification-templates${query({ eventKey: q.eventKey ?? null, channel: q.channel ?? null, q: q.q ?? null })}`,
  );
/** NTPL-02 */
export const updateNotificationTemplate = (id: string, body: NotificationTemplateUpdateInput) =>
  request<NotificationTemplate>(`/api/v1/admin/settings/notification-templates/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body,
  });
