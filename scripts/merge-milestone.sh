#!/usr/bin/env bash
# Gated merge of a milestone PR into `develop` (never main).
# Merges only if: branch is m<N>-*, PR base is develop, required review reports show zero blocking
# findings, verify.sh passes now, CI checks pass, and DECISIONS granted auto-merge (config autoMerge=true).
# Otherwise leaves the PR open for the founder and records pr-open.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
M="${1:?usage: merge-milestone.sh M<N>}"
fail() { echo "MERGE $M: BLOCKED — $*"; node scripts/program.mjs set "$M" in_progress "merge blocked: $*" >/dev/null; exit 1; }

BRANCH="$(git branch --show-current)"
[[ "$BRANCH" =~ ^m[0-9]+- ]] || fail "current branch '$BRANCH' is not a milestone branch"
PR_JSON="$(gh pr view --json number,baseRefName,state,url 2>/dev/null)" || fail "no PR for $BRANCH"
PR="$(echo "$PR_JSON" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const j=JSON.parse(d);console.log(j.number)})')"
BASE="$(echo "$PR_JSON" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).baseRefName))')"
[ "$BASE" = develop ] || fail "PR #$PR targets '$BASE'; milestone PRs must target develop"

# Required review reports per milestone (see docs/ORCHESTRATION.md).
REQ="reviewer qa ux-reviewer"
case "$M" in M1) REQ="$REQ security";; M2) REQ="$REQ accessibility performance seo";;
  M5) REQ="$REQ security";; M6) REQ="$REQ security accessibility performance seo release-manager";; M0) REQ="$REQ accessibility";; esac
for a in $REQ; do
  f="docs/reviews/$M/$a.md"; [ -f "$f" ] || fail "missing review report $f"
  grep -Eq 'BLOCKING=0|CRITICAL=0 HIGH=0' "$f" || fail "$f has blocking findings (or no summary line)"
  [ "$a" = security ] && { grep -q 'CRITICAL=0 HIGH=0' "$f" || fail "$f has critical/high findings"; }
  [ "$a" = release-manager ] && { grep -q 'RELEASE: READY' "$f" || fail "$f is not READY"; }
done

./scripts/verify.sh "$M" || fail "verify.sh $M failed"
gh pr checks "$PR" --watch --interval 30 || fail "CI checks failing on PR #$PR"

commit_state() { git add docs/PROGRAM_STATE.json && git commit -qm "chore(program): $M $1" && git push -q; }
if [ "$(node scripts/program.mjs config autoMerge)" != true ]; then
  node scripts/program.mjs set "$M" pr-open "PR #$PR ready for founder" --branch "$BRANCH" --pr "$PR" >/dev/null
  commit_state pr-open || fail "could not push state"
  echo "MERGE $M: READY — auto-merge not granted in DECISIONS.md; PR #$PR left for the founder."; exit 0
fi
# All gates passed: record 'verified' on the branch so it lands in develop with the merge.
node scripts/program.mjs set "$M" verified "merged PR #$PR into develop" --branch "$BRANCH" --pr "$PR" >/dev/null
commit_state verified || fail "could not push state"
# Right after a push GitHub has not registered any checks on the new head yet, and `gh pr checks --watch` exits
# non-zero with "no checks reported". Wait (up to 5 min) until checks exist on the pushed commit, then watch them all.
HEAD_SHA="$(git rev-parse HEAD)"
for _ in $(seq 1 30); do
  [ "$(gh api "repos/{owner}/{repo}/commits/$HEAD_SHA/check-runs" --jq '.total_count')" -gt 0 ] && break
  sleep 10
done
gh pr checks "$PR" --watch --interval 30 || fail "CI failing after state commit"
if ! gh pr merge "$PR" --squash --delete-branch; then
  node scripts/program.mjs set "$M" pr-open "auto-merge failed; PR #$PR left open" >/dev/null; commit_state pr-open
  fail "gh pr merge failed"
fi
echo "MERGE $M: MERGED PR #$PR into develop"
