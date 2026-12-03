#!/usr/bin/env bash
# Autonomous program runner: advances M0 → M6 without the founder starting each milestone.
# Each milestone runs in a headless Claude Code session driven by its /goal. The runner never trusts the
# session's claim: it re-verifies on develop, then advances, retries, or stops.
#
# Resilience (power cuts, slow/unstable internet, usage limits):
#   - Every session's log path and session id are recorded in .tenzen/runner.json BEFORE it starts, so a
#     power cut or crash mid-session is detected on restart and the SAME session is resumed (--resume),
#     which also restores its active /goal.
#   - Usage limit ("You've hit your session/weekly limit · resets …"): the runner records the reset time,
#     sleeps until then (+3 min), and resumes the same session. This survives reboots (wait_until is persisted).
#   - Network errors: waits until api.anthropic.com and github.com are reachable, then resumes.
#   - Interruptions, limits and network failures never count as failed attempts.
#
#   ./scripts/run-program.sh                     (normally started by scripts/supervisor.sh)
#   MAX_ATTEMPTS=3 MILESTONE_BUDGET_USD=150 PERMISSION_MODE=auto ./scripts/run-program.sh
#
# Exit codes: 0 done or waiting for founder merge · 2 precondition · 3 network/git unavailable
#             4 milestone blocked · 5 develop fails verify after merge · 6 Claude auth needs the founder
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
MAX_ATTEMPTS="${MAX_ATTEMPTS:-3}"
PERMISSION_MODE="${PERMISSION_MODE:-auto}"   # 'auto' if your plan has it; otherwise 'dontAsk' (allowlist only)
export RUNNER=".tenzen/runner.json"
# Headless sessions (claude -p) end when the coordinator's turn ends. A subagent launched in the background would be
# stopped at that point (M5 attempt 1, 3 Dec 2026: T5-02 / T5-04 killed mid-work, session counted as an attempt).
# Foreground subagents still run in parallel when launched together; the session waits for them.
export CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1
mkdir -p logs/program .tenzen
for c in claude node git gh curl; do command -v $c >/dev/null || { echo "missing $c"; exit 2; }; done

notify() { echo "[$(date -u +%FT%TZ)] $*" | tee -a logs/program/runner.log; [ -x scripts/notify.sh ] && scripts/notify.sh "$*" >/dev/null 2>&1; true; }
runner() { PROGRAM_STATE_FILE="$RUNNER" node scripts/program.mjs "$@"; }
state_at() { git show "$1:docs/PROGRAM_STATE.json" 2>/dev/null | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{const s=JSON.parse(d).milestones[process.argv[1]];console.log((s&&s.status)||"")}catch{console.log("")}})' "$2"; }
field_at() { git show "$1:docs/PROGRAM_STATE.json" 2>/dev/null | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{console.log(JSON.parse(d).milestones[process.argv[1]][process.argv[2]]||"")}catch{console.log("")}})' "$2" "$3"; }
jget() { node -e 'const o=JSON.parse(process.argv[1]);console.log(o[process.argv[2]]??"")' "$1" "$2"; }

net_ok() { [ -n "${TENZEN_TEST_FAST:-}" ] && return 0; curl -s -o /dev/null --max-time 20 https://api.anthropic.com/ && curl -s -o /dev/null --max-time 20 https://github.com/; }
wait_net() { local d=30; until net_ok; do notify "network down — retrying in ${d}s"; sleep "$d"; d=$(( d < 600 ? d * 2 : 600 )); done; }
gitnet() { local n=0; until "$@"; do n=$((n+1)); [ "$n" -ge 20 ] && return 1; wait_net; sleep $((n * 10)); done; }
sleep_until() { # epoch seconds; wakes early if .tenzen/WAKE appears
  local until="$1"; [ -n "${TENZEN_TEST_FAST:-}" ] && return 0; while [ "$(date +%s)" -lt "$until" ]; do [ -f .tenzen/WAKE ] && { rm -f .tenzen/WAKE; return; }; sleep 60; done; }

recover_tree() { # after a power cut: clear stale git locks, keep any half-finished work
  if [ -f .git/index.lock ] && ! pgrep -x git >/dev/null 2>&1; then rm -f .git/index.lock; notify "removed stale .git/index.lock"; fi
  [ -z "$(git status --porcelain -- . ':!logs' ':!.tenzen')" ] && return 0
  local br; br="$(git branch --show-current)"
  if [[ "$br" =~ ^m[0-9]+- ]]; then
    # logs/ and .tenzen/ are git-ignored, so plain -A skips them; naming them as :! pathspecs makes git add fail.
    git add -A && git -c core.hooksPath=/dev/null commit -qm "chore(wip): auto-save after interruption" && notify "auto-saved uncommitted work on $br"
    gitnet git push -q -u origin "$br" || notify "push of $br deferred (offline)"
  else
    git stash push -u -m "runner auto-stash $(date -u +%FT%TZ)" >/dev/null && notify "stashed uncommitted changes on '$br' (see git stash list)"
  fi
}

wait_net
recover_tree
git switch -q develop 2>/dev/null || { echo "no develop branch (kickoff not merged?)"; exit 2; }
gitnet git pull -q --ff-only || { echo "cannot update develop"; exit 3; }
[ "$(node scripts/program.mjs config kickoffComplete)" = true ] || { echo "Kickoff not complete (run docs/KICKOFF.md first)."; exit 2; }
./scripts/verify.sh kickoff > logs/program/kickoff-verify.log 2>&1 || { echo "verify.sh kickoff fails — see logs/program/kickoff-verify.log"; exit 2; }
find logs/program -name '*.jsonl' -mtime +30 -delete 2>/dev/null || true

while true; do
  [ -f .tenzen/PAUSE ] && { notify "paused (.tenzen/PAUSE present)"; exit 0; }
  recover_tree
  git switch -q develop && gitnet git pull -q --ff-only || { notify "cannot update develop"; exit 3; }
  M=""
  for X in M0 M1 M2 M3 M4 M5 M6; do
    [ "$(state_at origin/develop "$X")" = verified ] && continue
    [ "$(runner get "$X" status)" = verified ] && continue
    M="$X"; break
  done
  [ -z "$M" ] && { notify "ALL MILESTONES VERIFIED — review docs/FINAL_HANDOVER.md"; exit 0; }

  # Auto-merge not granted: a PR may be waiting for the founder.
  gitnet git fetch -q origin
  BR="$(git for-each-ref --sort=-committerdate --format='%(refname:short)' "refs/remotes/origin/m${M#M}-*" | head -1)"
  if [ -n "$BR" ] && [ "$(state_at "$BR" "$M")" = pr-open ]; then
    PR="$(field_at "$BR" "$M" pr)"
    if [ -n "$PR" ] && [ "$(gh pr view "$PR" --json state -q .state)" != MERGED ]; then
      notify "$M: PR #$PR awaits founder merge into develop. Re-run this script after merging."; exit 0
    fi
    if ./scripts/verify.sh "$M" > "logs/program/$M-postmerge.log" 2>&1; then
      runner set "$M" verified "founder merged PR #$PR; runner re-verified develop" >/dev/null
      notify "$M verified after founder merge — advancing"; continue
    fi
    notify "$M merged but develop fails verify — see logs/program/$M-postmerge.log"; exit 5
  fi

  # ---- Decide: resume an interrupted/limited session, or start a fresh attempt ----
  RESUME_SID=""
  WAIT_UNTIL="$(runner get "$M" wait_until)"
  if [ -n "$WAIT_UNTIL" ] && [ "$WAIT_UNTIL" -gt "$(date +%s)" ]; then
    notify "$M: waiting for usage limit reset until $(date -r "$WAIT_UNTIL" 2>/dev/null || date -d "@$WAIT_UNTIL")"
    sleep_until "$WAIT_UNTIL"
  fi
  [ -n "$(runner get "$M" resume_sid)" ] && RESUME_SID="$(runner get "$M" resume_sid)"
  PREV_LOG="$(runner get "$M" log)"
  if [ -z "$RESUME_SID" ] && [ -n "$PREV_LOG" ] && [ "$(runner get "$M" ended)" = false ]; then
    RESUME_SID="$(jget "$(node scripts/session-outcome.mjs "$PREV_LOG" 143)" sid)"   # power cut / crash mid-session
    [ -n "$RESUME_SID" ] && notify "$M: previous session was interrupted — resuming $RESUME_SID"
  fi

  if [ -z "$RESUME_SID" ]; then
    ATT="$(runner get "$M" attempts)"; ATT="${ATT:-0}"
    if [ "$ATT" -ge "$MAX_ATTEMPTS" ]; then
      gh issue create --label blocker:founder --title "$M blocked after $MAX_ATTEMPTS attempts" \
        --body "Runner stopped. See docs/PROJECT_STATUS.md, docs/BLOCKERS.md and logs/program/ on the runner machine. Run ./scripts/tenzenctl.sh unblock after fixing." >/dev/null 2>&1 || true
      notify "$M BLOCKED after $MAX_ATTEMPTS attempts — see docs/BLOCKERS.md"; exit 4
    fi
  fi

  wait_net
  LOG="logs/program/$M-$(date -u +%Y%m%dT%H%M%SZ).jsonl"
  runner field "$M" log "$LOG"; runner field "$M" ended false; runner field "$M" wait_until -; runner field "$M" resume_sid -
  BUDGET_ARGS=(); [ -n "${MILESTONE_BUDGET_USD:-}" ] && BUDGET_ARGS=(--max-budget-usd "$MILESTONE_BUDGET_USD")
  COMMON=(--permission-mode "$PERMISSION_MODE" --permission-prompts none --output-format stream-json --verbose ${BUDGET_ARGS[@]+"${BUDGET_ARGS[@]}"})
  # ^ bash 3.2 (macOS /bin/bash) treats an empty array as unbound under `set -u`; expand it only when set.
  START=$(date +%s)
  if [ -n "$RESUME_SID" ]; then
    notify "resuming $M session $RESUME_SID → $LOG"
    claude -p "Resume work toward the active goal. First re-read docs/PROJECT_STATUS.md and run git status; continue from Next task." \
      --resume "$RESUME_SID" "${COMMON[@]}" > "$LOG" 2>&1
  else
    GOAL="$(node scripts/program.mjs goal "$M")" || exit 2
    notify "starting $M (attempt $(( ATT + 1 ))/$MAX_ATTEMPTS) → $LOG"
    claude -p "/goal $GOAL" "${COMMON[@]}" > "$LOG" 2>&1
  fi
  RC=$?
  OUT="$(node scripts/session-outcome.mjs "$LOG" "$RC")"; KIND="$(jget "$OUT" kind)"; SID="$(jget "$OUT" sid)"
  runner field "$M" ended true; runner field "$M" sid "${SID:--}"
  notify "$M session ended: rc=$RC kind=$KIND sid=$SID $(jget "$OUT" detail | cut -c1-120)"

  case "$KIND" in
    usage_limit)
      WAIT="$(node scripts/reset-wait.mjs "$(jget "$OUT" reset)")"
      runner field "$M" wait_until "$(( $(date +%s) + WAIT ))"; runner field "$M" resume_sid "${SID:--}"
      notify "$M: usage limit (resets $(jget "$OUT" reset)); sleeping ${WAIT}s then resuming the same session"
      continue ;;
    network)
      runner field "$M" resume_sid "${SID:--}"; wait_net; continue ;;
    interrupted)
      # A resume that dies within 2 minutes is probably a broken transcript: start fresh next time.
      if [ -n "$RESUME_SID" ] && [ $(( $(date +%s) - START )) -lt 120 ]; then
        notify "$M: resume of $RESUME_SID failed quickly — next run starts a fresh session"
      else runner field "$M" resume_sid "${SID:--}"; fi
      wait_net; continue ;;
    auth)
      notify "Claude Code authentication failed. On the Mac: run 'claude setup-token' and store it with ./scripts/tenzenctl.sh token, or run 'claude' and /login."
      gh issue create --label blocker:founder --title "Runner: Claude Code login needed" --body "Run ./scripts/tenzenctl.sh token on the runner Mac." >/dev/null 2>&1 || true
      exit 6 ;;
  esac

  # completed: independent check — never trust the session's own claim.
  gitnet git fetch -q origin; git switch -q develop; gitnet git pull -q --ff-only
  if [ "$(state_at origin/develop "$M")" = verified ]; then
    if ./scripts/verify.sh "$M" > "logs/program/$M-verify.log" 2>&1; then
      runner set "$M" verified "re-verified on develop" >/dev/null; notify "$M VERIFIED on develop — advancing"; continue
    fi
    notify "$M marked verified but runner re-verify on develop FAILED (see logs/program/$M-verify.log)"
    gh issue create --label blocker:founder --title "$M: develop fails verify after merge" --body "See runner log." >/dev/null 2>&1 || true
    exit 5
  fi
  runner bump "$M" >/dev/null
  notify "$M not complete after session; counted as attempt $(runner get "$M" attempts)/$MAX_ATTEMPTS"
done
