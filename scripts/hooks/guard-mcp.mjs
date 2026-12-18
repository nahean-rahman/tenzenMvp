#!/usr/bin/env node
// PreToolUse hook for the infrastructure MCP servers (matcher in .claude/settings.json): the project MCP servers
// mcp__vercel__/mcp__github__/mcp__neon__, the claude.ai connectors mcp__claude_ai_Vercel__ (and any claude.ai
// Neon/GitHub connector) and the GitHub plugin server mcp__plugin_github_github__ (infra review F8). MCP tools bypass
// the Bash rules, so these servers are read-only here: writes go through the CLI/CI paths the Bash guard controls.
// Exit 2 = block; stderr is shown to Claude as the reason.
// - Allowed: read-only operations (get/list/search/read/fetch/count/aggregate/describe/check/inspect/view …).
// - Blocked: every other operation, including read-named tools that also write (get_or_create_*), and any read that
//   asks for decrypted environment values (decrypt: true). The reason names production deploys/promotions, domains
//   and DNS, or environment variables when the tool touches them.
let raw = '';
process.stdin.on('data', (c) => (raw += c)).on('end', () => {
  let name = '';
  let input = {};
  try {
    const event = JSON.parse(raw);
    name = event?.tool_name || '';
    input = event?.tool_input && typeof event.tool_input === 'object' ? event.tool_input : {};
  } catch { process.exit(0); }
  const op = name.split('__').pop() || '';
  const words = op.toLowerCase().split(/[_-]+/);
  const readVerb = /^(get|list|search|read|fetch|count|aggregate|describe|query_docs|web_fetch|check|inspect|view)/i.test(op);
  // A read-named operation that still creates or changes something (e.g. get_or_create_drive).
  const writeWord = words.some((w) => ['create', 'update', 'delete', 'remove', 'add', 'set', 'put', 'patch', 'upsert', 'edit', 'write'].includes(w));
  const decrypts = input.decrypt === true || String(input.decrypt ?? '').toLowerCase() === 'true';
  if (readVerb && !writeWord && !decrypts) process.exit(0);
  const o = op.toLowerCase();
  const reason = decrypts
    ? 'Decrypting environment values is not allowed; reference variables by name only (vercel env ls).'
    : /(deploy|promot|rollback|rolling_release|alias|production)/.test(o)
      ? 'Production deploys, promotions, rollbacks and aliases are founder-only.'
      : /(domain|dns|record|cert|tld)/.test(o)
        ? 'Domains, DNS records and certificates are founder-only.'
        : /(env|secret|config_token|sdk_key|api_key)/.test(o)
          ? 'Environment variables and secrets are set by the founder (vercel env add NAME <env>); check names with `vercel env ls`.'
          : 'Infra MCP servers are read-only in this project.';
  process.stderr.write(`Blocked by Tenzen guard: MCP tool "${name}" can change infrastructure. ${reason} Use the CLI/CI path (vercel deploy for previews, gh pr create, migrations in CI) or log the need in docs/BLOCKERS.md.`);
  process.exit(2);
});
