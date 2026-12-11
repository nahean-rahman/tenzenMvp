import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const web = fileURLToPath(new URL("./apps/web/src", import.meta.url));
const pkg = (name: string) =>
  fileURLToPath(new URL(`./packages/${name}/src/index.ts`, import.meta.url));
const alias = {
  // Subpath exports of @tenzen/ui used by server code (first: the alias list is matched in order).
  "@tenzen/ui/responsive-image": fileURLToPath(
    new URL("./packages/ui/src/lib/responsive-image.ts", import.meta.url),
  ),
  "@tenzen/ui/focus": fileURLToPath(
    new URL("./packages/ui/src/lib/use-return-focus.ts", import.meta.url),
  ),
  "@": web,
  "@tenzen/db": pkg("db"),
  "@tenzen/shared": pkg("shared"),
  "@tenzen/ui": pkg("ui"),
};

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          environment: "node",
          // ADR-013: the app has no built-in database URL any more. Unit tests never connect; code that reads getEnv()
          // only needs a syntactically valid value. The `.invalid` host (RFC 2606) can never resolve.
          env: { DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://unit-tests.invalid/none" },
          include: ["packages/*/src/**/*.test.ts", "apps/web/src/**/*.test.ts"],
          exclude: ["**/*.api.test.ts", "**/node_modules/**"],
        },
      },
      {
        resolve: { alias },
        test: {
          name: "api",
          environment: "node",
          include: ["tests/api/**/*.test.ts"],
          testTimeout: 30000,
          hookTimeout: 30000,
          fileParallelism: false,
        },
      },
    ],
  },
});
