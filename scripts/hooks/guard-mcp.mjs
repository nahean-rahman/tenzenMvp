#!/usr/bin/env node
// PreToolUse hook (matcher: mcp__vercel__.*|mcp__github__.*|mcp__neon__.*). MCP tools bypass Bash rules,
// so infra MCP servers are read-only here: writes go through the CLI/CI paths the Bash guard controls.
let raw = '';
process.stdin.on('data', (c) => (raw += c)).on('end', () => {
  let name = '';
  try { name = JSON.parse(raw)?.tool_name || ''; } catch { process.exit(0); }
  const op = name.split('__').pop() || '';
  const readOnly = /^(get|list|search|read|fetch|count|aggregate|describe|query_docs|web_fetch|check|inspect|view)/i.test(op);
  if (readOnly) process.exit(0);
  process.stderr.write(`Blocked by Tenzen guard: MCP tool "${name}" can change infrastructure. Infra MCP servers are read-only in this project; use the CLI/CI path (vercel deploy for previews, gh pr create, migrations in CI) or log the need in docs/BLOCKERS.md.`);
  process.exit(2);
});
