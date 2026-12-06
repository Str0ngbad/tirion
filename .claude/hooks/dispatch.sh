#!/bin/bash
# Single PostToolUse dispatcher. Reads stdin once, then invokes each hook
# sub-script if the triggering command was a git commit.
#
# This exists because multiple PostToolUse hook entries in settings.json
# each call STDIN=$(cat), and only the first one gets the actual payload.
# Subsequent hooks see empty stdin and never fire their sub-scripts.
#
# Sub-agent skip (fix: ac48d26/c519a0f, 2026-12-02; narrowed: fix/subagent-hook-skip):
#   The reviewer sub-agent (agent_type="code-reviewer") reads and writes files
#   but never commits; skipping it prevents an infinite review→commit→review
#   loop. Only "code-reviewer" is skipped — other sub-agent types (fork, Explore,
#   etc.) CAN make real commits and their post-commit maintenance must run.
#   The original broad skip (any non-empty agent_type) was introduced when only
#   the reviewer sub-agent was known; that caused maintenance scripts to be
#   silently skipped when implementation work was delegated to a fork agent
#   (observed: 390fe1d, 2026-12-06). Narrowing to code-reviewer restores
#   correct behavior for fork and other agent types.
#
# Anchored commit match (fix: ac48d26/c519a0f, 2026-12-02):
#   The old `grep -q 'git commit'` matched the string anywhere in the
#   command, including inside heredoc text written by the reviewer
#   (e.g. `cat > .review-pending.md <<'EOF' ... git commit ...`).
#   The anchored regex matches only a real git-commit invocation.

set -uo pipefail

STDIN=$(cat)
COMMAND=$(echo "$STDIN" | jq -r '.tool_input.command' 2>/dev/null || echo "")
AGENT_TYPE=$(echo "$STDIN" | jq -r '.agent_type // ""' 2>/dev/null || echo "")

# Debug: log full stdin JSON so we can verify tool_name field for PowerShell matcher
LOG_FILE=".claude/hook-debug.log"
echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] dispatch.sh fired" >> "$LOG_FILE"
echo "  stdin_keys: $(echo "$STDIN" | jq -r 'keys | join(", ")' 2>/dev/null)" >> "$LOG_FILE"
echo "  tool_name: $(echo "$STDIN" | jq -r '.tool_name // .tool // "unknown"' 2>/dev/null)" >> "$LOG_FILE"
echo "  agent_type: ${AGENT_TYPE}" >> "$LOG_FILE"
echo "  command_prefix: $(echo "$COMMAND" | head -c 60)" >> "$LOG_FILE"

# Skip only the reviewer sub-agent — it never commits, and running
# maintenance scripts for its Bash calls would be a no-op at best and
# could cause infinite review loops at worst. Other sub-agent types
# (fork, Explore, etc.) may commit real work and must not be skipped.
if [[ "$AGENT_TYPE" == "code-reviewer" ]]; then
  echo "  result: skipped: code-reviewer sub-agent call" >> "$LOG_FILE"
  exit 0
fi

# Match only a real git commit invocation, not "git commit" appearing inside
# heredoc text or echo strings. The pattern allows for "cd X && git commit".
if [[ "$COMMAND" =~ (^|[;&|][[:space:]]*)git[[:space:]]+commit([[:space:]]|$) ]]; then
  echo "  result: maintenance scripts fired" >> "$LOG_FILE"
  # Hooks run sequentially. Each gets explicit empty stdin to prevent
  # any accidental consumption from leaking between them.
  bash .claude/hooks/run_review.sh < /dev/null
  bash .claude/hooks/update_manifest.sh < /dev/null
  bash .claude/hooks/update_tracker.sh < /dev/null
  bash .claude/hooks/update_deviations.sh < /dev/null
else
  echo "  result: no match — not a git commit" >> "$LOG_FILE"
fi
