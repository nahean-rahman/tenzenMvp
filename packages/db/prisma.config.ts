import { defineConfig } from "prisma/config";

// The CLI reads the direct (unpooled) connection for migrations. Local dev falls back to the
// fixed, non-secret embedded cluster URL (scripts/db-local.mjs).
const LOCAL_DEV_URL = "postgresql://postgres:postgres@localhost:54329/tenzen_dev";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx seed/index.ts" },
  datasource: {
    url: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? LOCAL_DEV_URL,
  },
});
