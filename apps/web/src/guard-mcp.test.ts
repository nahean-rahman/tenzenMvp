// scripts/hooks/guard-mcp.mjs + the PreToolUse matcher in .claude/settings.json (infra review F8). The claude.ai
// connectors (mcp__claude_ai_Vercel__*, and any claude.ai Neon/GitHub connector) and the GitHub plugin server get the
// same refusals as the project MCP servers: writes (deploys, promotions, domains/DNS, env writes) exit 2, reads exit 0,
// and a read that asks for decrypted env values is refused.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const hook = fileURLToPath(new URL("../../../scripts/hooks/guard-mcp.mjs", import.meta.url));
const settings = JSON.parse(readFileSync(fileURLToPath(new URL("../../../.claude/settings.json", import.meta.url)), "utf8")) as {
  hooks: { PreToolUse: { matcher: string; hooks: { args?: string[] }[] }[] };
};

function guard(tool_name: string, tool_input: Record<string, unknown> = {}) {
  const r = spawnSync("node", [hook], { input: JSON.stringify({ tool_name, tool_input }), encoding: "utf8", timeout: 10_000 });
  return { status: r.status, stderr: r.stderr };
}

const mcpEntry = settings.hooks.PreToolUse.find((h) => h.hooks.some((x) => x.args?.some((a) => a.endsWith("guard-mcp.mjs"))));
const matcher = new RegExp(`^(?:${mcpEntry?.matcher ?? "(?!)"})$`);

const SERVERS = ["mcp__vercel__", "mcp__claude_ai_Vercel__"];

describe("PreToolUse matcher for guard-mcp.mjs", () => {
  it("covers the project servers, the claude.ai connectors and the GitHub plugin", () => {
    for (const name of [
      "mcp__vercel__create_deployment",
      "mcp__github__create_pull_request",
      "mcp__neon__run_sql",
      "mcp__claude_ai_Vercel__request_promote",
      "mcp__claude_ai_Vercel__list_projects",
      "mcp__claude_ai_Neon__create_branch",
      "mcp__claude_ai_GitHub__merge_pull_request",
      "mcp__claude_ai_Github__create_branch",
      "mcp__plugin_github_github__merge_pull_request",
    ]) expect(matcher.test(name), name).toBe(true);
  });
  it("leaves unrelated MCP servers alone", () => {
    for (const name of ["mcp__claude_ai_Gmail__send_message", "mcp__claude_ai_Figma__use_figma", "mcp__claude-in-chrome__navigate"])
      expect(matcher.test(name), name).toBe(false);
  });
});

describe("guard-mcp.mjs", () => {
  it("allows read-only tools on every guarded server", () => {
    for (const s of SERVERS)
      for (const op of ["list_projects", "get_project", "get_deployment", "list_deployments", "get_runtime_logs", "search_vercel_documentation", "web_fetch_vercel_url", "list_project_domains", "get_project_env"])
        expect(guard(s + op).status, s + op).toBe(0);
    expect(guard("mcp__plugin_github_github__get_file_contents").status).toBe(0);
    expect(guard("mcp__claude_ai_Neon__list_projects").status).toBe(0);
  });

  it("refuses production deploys and promotions with a production reason", () => {
    for (const s of SERVERS)
      for (const op of ["create_deployment", "request_promote", "request_rollback", "assign_alias", "start_rolling_release", "cancel_deployment"]) {
        const r = guard(s + op);
        expect(r.status, s + op).toBe(2);
        expect(r.stderr, s + op).toMatch(/Production deploys, promotions/);
      }
  });

  it("refuses domain and DNS changes", () => {
    for (const s of SERVERS)
      for (const op of ["add_project_domain", "verify_project_domain", "create_record", "update_record", "buy_domain", "replace_domain_dns_records"]) {
        const r = guard(s + op);
        expect(r.status, s + op).toBe(2);
        expect(r.stderr, s + op).toMatch(/Domains, DNS records/);
      }
  });

  it("refuses env writes and decrypted env reads", () => {
    for (const s of SERVERS) {
      for (const op of ["create_project_env", "edit_project_env"]) {
        const r = guard(s + op);
        expect(r.status, s + op).toBe(2);
        expect(r.stderr, s + op).toMatch(/Environment variables and secrets/);
      }
      for (const decrypt of [true, "true"]) {
        const r = guard(`${s}get_project_env`, { decrypt });
        expect(r.status).toBe(2);
        expect(r.stderr).toMatch(/Decrypting environment values/);
      }
    }
  });

  it("refuses other writes, including read-named tools that create", () => {
    for (const name of [
      "mcp__claude_ai_Vercel__update_project",
      "mcp__claude_ai_Vercel__create_project",
      "mcp__claude_ai_Vercel__pause_project",
      "mcp__claude_ai_Vercel__get_or_create_drive",
      "mcp__claude_ai_Neon__run_sql",
      "mcp__claude_ai_Neon__create_branch",
      "mcp__plugin_github_github__merge_pull_request",
      "mcp__plugin_github_github__create_or_update_file",
      "mcp__github__push_files",
    ]) {
      const r = guard(name);
      expect(r.status, name).toBe(2);
      expect(r.stderr, name).toMatch(/Blocked by Tenzen guard/);
    }
  });

  it("passes malformed input through (Claude Code's own handling applies)", () => {
    const r = spawnSync("node", [hook], { input: "not json", encoding: "utf8" });
    expect(r.status).toBe(0);
  });
});
