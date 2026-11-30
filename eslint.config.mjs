import js from "@eslint/js";
import tseslint from "typescript-eslint";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.next/**",
      ".local/**",
      "**/coverage/**",
      "playwright-report/**",
      "test-results/**",
      "packages/db/src/generated/**",
      "design/**",
      "docs/**",
      "**/next-env.d.ts",
      // Kit orchestration tooling (not product code).
      "scripts/hooks/**",
      "scripts/lib.mjs",
      "scripts/program.mjs",
      "scripts/docs-check.mjs",
      "scripts/trace-check.mjs",
      "scripts/reset-wait.mjs",
      "scripts/session-outcome.mjs",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
  // Next.js rules apply to the web app only.
  ...[...nextVitals, ...nextTs].map((c) => ({
    ...c,
    files: ["apps/web/**/*.{ts,tsx,js,jsx,mjs}"],
  })),
  { files: ["apps/web/**"], settings: { next: { rootDir: "apps/web" } } },
  {
    files: ["**/*.mjs"],
    languageOptions: { globals: { process: "readonly", console: "readonly", URL: "readonly" } },
  },
);
