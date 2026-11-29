/**
 * Types for the API payloads the shell reads. Hand-written from docs/api/openapi.yaml (no generated client exists yet);
 * only the fields the shell uses are listed. Replace with the generated client types when it lands.
 */

export type WorkspaceKind = "buyer" | "supplier" | "admin" | "support";
export type CurrencyCode = "USD" | "BDT";

/** ME-01 `Workspace`. */
export interface Workspace {
  key: string;
  kind: WorkspaceKind;
  label: string;
  roleLabel: string;
  homePath: string;
  companyId?: string | null;
}

/** ME-01 `Me` (subset). */
export interface Me {
  user: {
    id: string;
    email: string;
    name: string;
    avatarUrl?: string | null;
    currency: CurrencyCode;
    emailVerified: boolean;
  };
  workspaces: Workspace[];
  activeWorkspace: string | null;
  impersonation?: { active: boolean; targetUserId: string; readOnly: true } | null;
}

/** CAT-01 `CategoryNode`. */
export interface CategoryNode {
  id: string;
  slug: string;
  name: string;
  icon?: string | null;
  imageUrl?: string | null;
  productCount: number;
  children: CategoryNode[];
}

/** CFG-01 `PublicConfig` (subset). */
export interface PublicConfig {
  maintenance: { enabled: boolean; message?: string | null; until?: string | null };
  languages: string[];
  currencies: CurrencyCode[];
  defaultCurrency: CurrencyCode;
  features: Record<string, boolean>;
}

/** NTF-01 `Notification`. */
export interface AppNotification {
  id: string;
  type: string;
  category: string;
  workspace: WorkspaceKind;
  title: string;
  body?: string | null;
  link: string;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPage {
  items: AppNotification[];
  nextCursor: string | null;
  unreadCount: number;
}

/** Result of a server-side read: errors never throw so a shell piece can render its own error state. */
export type ApiResult<T> =
  { ok: true; data: T } | { ok: false; status: number; reason?: string; requestId?: string };
