#!/usr/bin/env node
// PreToolUse hook (matcher: Bash). Blocks production-affecting, destructive and secret-revealing commands.
// Exit 2 = block; stderr is shown to Claude as the reason. Defense in depth on top of settings.json deny rules.
let raw = '';
process.stdin.on('data', (c) => (raw += c)).on('end', () => {
  let cmd = '';
  try { cmd = JSON.parse(raw)?.tool_input?.command || ''; } catch { process.exit(0); }
  const c = cmd.replace(/\s+/g, ' ');
  if (/^\s*cp\s+(\S*\/)?\.env\.example\s+\S*\.env(\.local|\.test)?\s*$/.test(c)) process.exit(0); // scaffolding an empty env file
  const local = /(localhost|127\.0\.0\.1|@db:|docker compose)/i.test(c);
  const rules = [
    [/\bvercel\b.*(--prod\b|--production\b|\s--target[= ]production)/i, 'Production deploys are founder-only.'],
    [/\bvercel (promote|rollback|alias|domains?|dns|certs|remove|rm|project (rm|remove)|transfer|teams)\b/i, 'Vercel promotion/domain/DNS/project removal is founder-only.'],
    [/\bvercel env (add|rm|remove|update)\b/i, 'Environment secrets are set by the founder (vercel env add NAME <env>). Check names with `vercel env ls`.'],
    [/\bvercel (env )?pull\b(?!.*--environment[= ]development)/i, 'Only `vercel env pull --environment=development` is allowed; staging/production values must not be pulled.'],
    [/\bgit push\b.*(\s-f\b|--force|--force-with-lease|\+[\w/-]+)/i, 'Force-push is not allowed.'],
    [/\bgit push\b.*\b(origin|upstream)\b\s+(HEAD:)?(refs\/heads\/)?(main|master|develop)\b/i, 'Pushing directly to main/develop is not allowed; open a PR (develop) or ask the founder (main).'],
    [/\bgit push\b.*\s:(main|master|develop)\b|\bgit push\b.*--delete\s+(main|master|develop)\b/i, 'Deleting protected branches is not allowed.'],
    [/\bgit (reset --hard|clean -[a-z]*f[a-z]*d[a-z]*|filter-branch|filter-repo)\b/i, 'History-destroying git commands are not allowed.'],
    [/\bgh pr merge\b/i, 'Use ./scripts/merge-milestone.sh <M> — it enforces the gates and merges only into develop.'],
    [/\bgh (repo (delete|archive|rename|edit --visibility)|secret (set|delete|remove)|variable (set|delete)|release delete)\b/i, 'Repository settings and secrets are founder-only.'],
    [/\bgh api\b.*(-X|--method)\s*(DELETE|PUT|PATCH)\b/i, 'Mutating GitHub API calls need founder approval.'],
    [/\b(cat|less|more|head|tail|bat|type|nl|strings|grep|rg|sed|awk|cp|scp|base64)\b[^|;&]*\.env(?!\.example)(\.[\w-]+)?\b/i, 'Reading .env files is not allowed; reference variables by name only.'],
    [/\b(printenv|env)\s*($|\||>|;)|\bset\s*\|\s*grep\b|\bdeclare -x\b/i, 'Dumping the environment can leak secrets.'],
    [/\becho\b.*\$\{?\w*(SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|DATABASE_URL|DSN)\w*\}?/i, 'Printing secret variables is not allowed.'],
    [/(PROD(UCTION)?_DATABASE_URL|DATABASE_URL_PROD|--environment[= ]production|\bneonctl\b.*\bproduction\b)/i, 'Production database access is not allowed.'],
    [/\b(drop (database|schema)|truncate\b|prisma migrate reset|flyway clean|db:reset)\b/i, local ? null : 'Destructive database commands are only allowed against a local database (localhost/docker compose).'],
    [/\brm -[a-z]*r[a-z]*f?[a-z]* (\/|~|\$HOME|\.\.)(\s|$)/i, 'Refusing recursive delete outside the project.'],
    [/\b(npm|pnpm|yarn) publish\b/i, 'Publishing packages is not allowed.'],
    [/\bcurl\b.*\b(-X|--request)\s*(POST|PUT|PATCH|DELETE)\b.*https?:\/\/(www\.)?tenzen\.shop\b/i, 'Write requests to the live tenzen.shop site are not allowed.'],
  ];
  for (const [re, reason] of rules) {
    if (reason && re.test(c)) {
      process.stderr.write(`Blocked by Tenzen guard: ${reason}\nCommand: ${cmd.slice(0, 300)}\nIf this is truly required, log it in docs/BLOCKERS.md for the founder and continue other work.`);
      process.exit(2);
    }
  }
  process.exit(0);
});
