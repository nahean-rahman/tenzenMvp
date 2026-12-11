import { defineConfig } from "prisma/config";
import { migrationUrl } from "./src/connection-url";

// The CLI reads the direct (unpooled) connection for migrations. There is no local fallback (ADR-013, cloud-first):
// development gets the URL from the Vercel Development environment (`pnpm db:dev:migrate` loads .vercel/.env.development.local),
// tests from scripts/with-db.mjs, Vercel builds from the Neon integration. `migrationUrl` exempts the CLI's session from
// the role-level 5 s statement_timeout (T6-08): migrations are never cut off. `prisma generate` needs no database, so
// a placeholder keeps it working without credentials; any command that connects fails on it.
const NO_DATABASE = "postgresql://no-database-configured.invalid/run-pnpm-env-pull";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx seed/index.ts" },
  datasource: {
    url: migrationUrl(process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? NO_DATABASE),
  },
});
