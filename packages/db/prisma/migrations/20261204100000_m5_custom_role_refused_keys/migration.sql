-- T5-28 (M5 security review S3): custom roles may not grant the keys that grant or reset access (escalation to Super
-- Admin or impersonation): admin.staff.manage, admin.settings.roles, admin.settings.security, admin.users.reset_access.
-- Mirrors CUSTOM_ROLE_REFUSED_KEYS in packages/shared/src/permissions.ts (ROLE-02/03 answer 422
-- `permission_not_assignable`). The new CHECK is added NOT VALID so no existing row is rewritten or deleted; such a row
-- (none is expected) is already ignored at sign-in (session.ts keeps only CUSTOM_ROLE_ASSIGNABLE_KEYS), and every new or
-- updated row is checked.
ALTER TABLE "custom_role_permissions" ADD CONSTRAINT "custom_role_permissions_refused_keys_ck" CHECK (
  "permission_key" NOT IN ('admin.staff.manage', 'admin.settings.roles', 'admin.settings.security', 'admin.users.reset_access')
) NOT VALID;
