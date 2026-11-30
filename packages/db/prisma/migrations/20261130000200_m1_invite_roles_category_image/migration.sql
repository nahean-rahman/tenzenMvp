-- M1 integration: (1) staff invitations carry every invited role; (2) categories can have an image upload.

-- (1) team_invites.staff_roles: every role of a staff invite (AUSR-09 may invite with several; TEAM-09 grants them
-- all on acceptance). `staff_role` is kept as the first role (team_invites_kind_ck keys the invite shape on it).
ALTER TABLE "team_invites" ADD COLUMN     "staff_roles" "staff_role"[] DEFAULT ARRAY[]::"staff_role"[];

-- Backfill staff invites from the invitation's own `invitation.created` audit row (where the full list was recorded
-- until now), keeping `staff_role` first and accepting only real staff roles; when no usable list is recorded, the
-- single `staff_role`. Company invites keep the empty array.
UPDATE "team_invites" t
SET "staff_roles" = ARRAY[t."staff_role"] || COALESCE(
  (
    SELECT array_agg(DISTINCT r.v::"staff_role")
    FROM "audit_logs" a
    CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(a."after" -> 'staffRoles') = 'array' THEN a."after" -> 'staffRoles' ELSE '[]'::jsonb END
    ) AS r(v)
    WHERE a."entity_type" = 'Invitation' AND a."action" = 'invitation.created' AND a."entity_id" = t."id"
      AND r.v IN ('super_admin', 'verification', 'moderator', 'operations', 'finance', 'disputes', 'support')
      AND r.v <> t."staff_role"::text
      -- the recorded list must include the row's own role (same rule the service applied)
      AND a."after" -> 'staffRoles' ? t."staff_role"::text
  ),
  ARRAY[]::"staff_role"[]
)
WHERE t."company_kind" IS NULL AND t."staff_role" IS NOT NULL;

-- Staff invites: a non-empty list without NULLs whose first element is `staff_role`; company invites: empty.
-- (Duplicates are removed by the service; CHECK constraints cannot run a subquery to test distinctness.)
ALTER TABLE "team_invites" ADD CONSTRAINT "team_invites_staff_roles_ck" CHECK (
  "staff_roles" IS NOT NULL
  AND array_position("staff_roles", NULL) IS NULL
  AND (
    ("staff_role" IS NULL AND cardinality("staff_roles") = 0)
    OR ("staff_role" IS NOT NULL AND "staff_roles"[1] = "staff_role")
  )
);

-- (2) categories.image_upload_id: optional image (uploads row); the public file route serves it while the category
-- is active and public. Deleting the upload clears the reference.
ALTER TABLE "categories" ADD COLUMN     "image_upload_id" UUID;

CREATE INDEX "categories_image_upload_id_idx" ON "categories"("image_upload_id");

ALTER TABLE "categories" ADD CONSTRAINT "categories_image_upload_id_fkey" FOREIGN KEY ("image_upload_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
