import js from "@eslint/js";
import tseslint from "typescript-eslint";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default tseslint.config(
  {
    ignores: [
      ".claude/worktrees/**",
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
  {
    // theme.css defines only the spec 02 §6 breakpoints (md 768, lg 1200, xl 1440): a `sm:` variant generates no CSS
    // and silently does nothing (UX review M1, UX-2). Object keys like `sm: "…"` (size maps) are not matched.
    files: ["apps/web/src/**/*.{ts,tsx}", "packages/ui/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[value=/(^|[^\\w])sm:[^\\s]/]",
          message: "`sm:` is not a breakpoint in this design system (md 768 / lg 1200 / xl 1440). Use `md:`.",
        },
        {
          selector: "TemplateElement[value.raw=/(^|[^\\w])sm:[^\\s]/]",
          message: "`sm:` is not a breakpoint in this design system (md 768 / lg 1200 / xl 1440). Use `md:`.",
        },
      ],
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
