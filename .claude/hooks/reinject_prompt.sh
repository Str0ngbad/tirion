#!/usr/bin/env bash
# reinject_prompt.sh — SessionStart hook (matcher: compact|resume)
#
# Fires when a session resumes after context compaction or via --resume/--continue.
# If .git/PROMPT.md exists, prints its contents + the current checklist state to
# stdout. Claude Code adds this stdout to context automatically for SessionStart.
#
# Output is intentionally terse and label-delimited so Claude can parse it
# without ambiguity even when the prompt itself contains code blocks.
#
# Always exits 0.

set -uo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
PROMPT_FILE="${REPO_ROOT}/.git/PROMPT.md"
CHECKLIST_FILE="${REPO_ROOT}/.git/PROMPT_CHECKLIST.md"

if [[ ! -f "$PROMPT_FILE" ]]; then
  exit 0
fi

echo "=== ACTIVE PROMPT (verbatim) ==="
cat "$PROMPT_FILE"
echo ""
echo "=== CHECKLIST (current status) ==="
if [[ -f "$CHECKLIST_FILE" ]]; then
  cat "$CHECKLIST_FILE"
else
  echo "(checklist file missing)"
fi
echo "=== END ACTIVE PROMPT ==="

exit 0
