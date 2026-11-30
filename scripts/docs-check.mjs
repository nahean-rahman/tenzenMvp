#!/usr/bin/env node
// Documentation gate. Usage: node scripts/docs-check.mjs <kickoff|M0..M6|all|ci>
import { read, msIndex } from './lib.mjs';

const REQUIRED = [
  'README.md', 'CLAUDE.md', 'AGENTS.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md', '.env.example',
  'docs/PROJECT_CONTEXT.md', 'docs/ORCHESTRATION.md', 'docs/DECISIONS.md', 'docs/CAPABILITY_VALIDATION.md',
  'docs/FEATURE_INVENTORY.md', 'docs/WIREFRAME_INVENTORY.md', 'docs/WEB_ROUTE_INVENTORY.md',
  'docs/API_INVENTORY.md', 'docs/API_REFERENCE.md', 'docs/DATABASE_SCHEMA.md', 'docs/SYSTEM_ARCHITECTURE.md',
  'docs/TECHNOLOGY_STACK.md', 'docs/DESIGN_SYSTEM.md', 'docs/INTEGRATIONS.md', 'docs/BUSINESS_RULES.md',
  'docs/ROLES_AND_PERMISSIONS.md', 'docs/WORKFLOWS.md', 'docs/AGENT_REGISTRY.md', 'docs/SKILLS_AND_TOOLS.md',
  'docs/TASK_TRACKER.md', 'docs/TRACEABILITY.md', 'docs/TEST_PLAN.md', 'docs/TEST_RESULTS.md',
  'docs/SECURITY_AUDIT.md', 'docs/PERFORMANCE_REPORT.md', 'docs/DEPLOYMENT_GUIDE.md', 'docs/ENVIRONMENT_SETUP.md',
  'docs/KNOWN_ISSUES.md', 'docs/BLOCKERS.md', 'docs/PROJECT_STATUS.md', 'docs/RELEASE_CHECKLIST.md',
  'docs/FINAL_HANDOVER.md', 'docs/PROGRAM_STATE.json', 'docs/GOALS.md', 'docs/OPERATIONS_RESILIENCE.md',
  'design/MANIFEST.sha256', 'docs/spec/08-workflows-and-status.md',
];
// Docs that must hold real content (no TEMPLATE marker) from a given stage on.
const FILLED_FROM = {
  kickoff: ['docs/DECISIONS.md', 'docs/CAPABILITY_VALIDATION.md', 'docs/FEATURE_INVENTORY.md', 'docs/WIREFRAME_INVENTORY.md',
    'docs/API_INVENTORY.md', 'docs/BUSINESS_RULES.md', 'docs/ROLES_AND_PERMISSIONS.md', 'docs/INTEGRATIONS.md',
    'docs/TECHNOLOGY_STACK.md', 'docs/SKILLS_AND_TOOLS.md', 'docs/AGENT_REGISTRY.md', 'docs/PROJECT_STATUS.md',
    'docs/TASK_TRACKER.md', 'docs/TRACEABILITY.md', 'docs/ENVIRONMENT_SETUP.md'],
  M0: ['docs/SYSTEM_ARCHITECTURE.md', 'docs/DESIGN_SYSTEM.md', 'docs/DEPLOYMENT_GUIDE.md', 'docs/TEST_PLAN.md', 'docs/TEST_RESULTS.md', 'README.md', 'CHANGELOG.md'],
  M1: ['docs/DATABASE_SCHEMA.md', 'docs/API_REFERENCE.md', 'docs/WEB_ROUTE_INVENTORY.md', 'docs/WORKFLOWS.md'],
  M5: ['docs/SECURITY_AUDIT.md'],
  M6: ['docs/PERFORMANCE_REPORT.md', 'docs/RELEASE_CHECKLIST.md', 'docs/FINAL_HANDOVER.md', 'docs/KNOWN_ISSUES.md'],
};
const mode = (process.argv[2] || 'ci').toLowerCase();
const stage = mode === 'all' ? 6 : mode === 'kickoff' ? -1 : mode === 'ci' ? -2 : msIndex(mode);
const errors = [];
for (const f of REQUIRED) if (read(f) === null) errors.push(`missing ${f}`);
if (stage >= -1) {
  const mustFill = [...FILLED_FROM.kickoff];
  for (const k of ['M0', 'M1', 'M5', 'M6']) if (stage >= msIndex(k)) mustFill.push(...FILLED_FROM[k]);
  for (const f of mustFill) if ((read(f) || '').includes('<!-- TEMPLATE -->')) errors.push(`${f} still a template`);
  if (stage === 6) for (const f of REQUIRED) if ((read(f) || '').includes('<!-- TEMPLATE -->')) errors.push(`${f} still a template (M6 requires all docs filled)`);
}
for (const e of [...new Set(errors)]) console.log('  ✗ ' + e);
console.log(`DOCS ${mode}: ${errors.length ? 'FAIL' : 'PASS'} (${REQUIRED.length} required docs)`);
process.exit(errors.length ? 1 : 0);
