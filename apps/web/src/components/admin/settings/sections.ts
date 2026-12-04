// Admin settings sections (06 §14, 03 §E `/admin/settings/{roles,staff,notifications,marketplace,orders,verification,
// categories,system,security}`; M5 scope §9 D12). Plain module: the server layout, the index page and the client nav
// all read it. A section shows only when the caller holds one of its keys (hiding is a courtesy; every page and API
// checks again). Staff accounts and categories are M1 screens elsewhere in the console; the currency page is
// WF-103 (finance package).
import { can, type PermissionKey, type Principal } from "@tenzen/shared";

export interface SettingsSectionLink {
  id: string;
  href: string;
  label: string;
  description: string;
  /** Any one of these keys opens the section. */
  keys: readonly PermissionKey[];
}

export const SETTINGS_SECTIONS: readonly SettingsSectionLink[] = [
  {
    id: "roles",
    href: "/admin/settings/roles",
    label: "Roles & permissions",
    description: "System roles and their permissions (read-only), custom roles from existing permissions.",
    keys: ["admin.settings.roles"],
  },
  {
    id: "staff",
    href: "/admin/users?tab=staff",
    label: "Staff accounts",
    description: "Invite staff, assign roles, deactivate accounts. Two-factor sign-in is mandatory.",
    keys: ["admin.staff.manage"],
  },
  {
    id: "notifications",
    href: "/admin/settings/notifications",
    label: "Notification templates",
    description: "In-app and email wording per event.",
    keys: ["admin.settings.notifications"],
  },
  {
    id: "marketplace",
    href: "/admin/settings/marketplace",
    label: "Marketplace & fees",
    description: "Currencies, default currency, supported countries, platform fee and the second-approval threshold.",
    keys: ["admin.settings.marketplace", "admin.settings.fees"],
  },
  {
    id: "currency",
    href: "/admin/settings/currency",
    label: "Payment methods & currency rates",
    description: "USD and BDT exchange rates used for reporting.",
    keys: ["admin.settings.fx_rates"],
  },
  {
    id: "orders",
    href: "/admin/settings/orders",
    label: "Orders",
    description: "Auto-cancel, auto-confirm and clearance windows.",
    keys: ["admin.settings.orders"],
  },
  {
    id: "verification",
    href: "/admin/settings/verification",
    label: "Verification & flagging rules",
    description: "Automated flagging rules for products, suppliers, buyers, inquiries, RFQs and messages.",
    keys: ["admin.settings.verification"],
  },
  {
    id: "categories",
    href: "/admin/categories",
    label: "Categories",
    description: "Category tree, attribute library and HS codes.",
    keys: ["admin.settings.categories", "admin.categories.manage"],
  },
  {
    id: "system",
    href: "/admin/settings/system",
    label: "System & localization",
    description: "Maintenance mode, languages, formats, upload and rate limits, fixed business rules.",
    keys: ["admin.settings.system"],
  },
  {
    id: "security",
    href: "/admin/settings/security",
    label: "Security",
    description: "Staff two-factor sign-in, session timeout, password policy, admin IP allowlist.",
    keys: ["admin.settings.security"],
  },
];

/** The sections the caller may open, in 06 §14 order. */
export function visibleSections(principal: Principal): SettingsSectionLink[] {
  return SETTINGS_SECTIONS.filter((s) => s.keys.some((k) => can(principal, k)));
}
