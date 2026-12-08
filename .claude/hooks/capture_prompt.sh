#!/usr/bin/env bash
# capture_prompt.sh — UserPromptSubmit hook
#
# Fires on every prompt submission (no matcher available for UserPromptSubmit).
# Trigger: a line in the prompt that BEGINS with optional whitespace followed by
#   "bash scripts/merge-branch.sh start"
# This anchored match prevents follow-up prompts that merely mention the command
# (e.g. "re-run merge-branch.sh start ...") from overwriting an in-flight checklist.
#
# When triggered, writes two files to .git/:
#   PROMPT.md            — the full prompt verbatim
#   PROMPT_CHECKLIST.md  — the CHECKLIST block extracted from the prompt
#
# The CHECKLIST block is defined as: lines beginning with "- [ ]", "- [x]", or
# "- [~]" that follow a line exactly matching "CHECKLIST:".
# If no CHECKLIST block is found, writes a fallback single-item checklist.
#
# This hook MUST NEVER block or error (always exits 0).
# On any error it silently exits 0.

set -uo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

# Read stdin once — the JSON payload from Claude Code
STDIN=$(cat 2>/dev/null || true)

# Extract the prompt text — try several known field paths defensively.
# Strip \r to handle Windows CRLF line endings from JSON decoding.
PROMPT_TEXT=""
for field in '.prompt' '.user_prompt' '.message' '.input.prompt'; do
  val=$(echo "$STDIN" | jq -r "$field // empty" 2>/dev/null | tr -d '\r' || true)
  if [[ -n "$val" && "$val" != "null" ]]; then
    PROMPT_TEXT="$val"
    break
  fi
done

# Nothing useful — exit cleanly
if [[ -z "$PROMPT_TEXT" ]]; then
  exit 0
fi

# Only act when a line BEGINS with "bash scripts/merge-branch.sh start"
# (leading whitespace allowed). Anchored so mid-sentence mentions don't trigger.
if ! echo "$PROMPT_TEXT" | grep -qE '^[[:space:]]*bash scripts/merge-branch\.sh start'; then
  exit 0
fi

# Write the full prompt verbatim
printf '%s' "$PROMPT_TEXT" > "${REPO_ROOT}/.git/PROMPT.md" 2>/dev/null || exit 0

# Extract checklist: lines after "CHECKLIST:" that begin with "- [ ]", "- [x]", or "- [~]"
CHECKLIST_LINES=""
in_checklist=0
while IFS= read -r line; do
  if [[ "$line" == "CHECKLIST:" ]]; then
    in_checklist=1
    continue
  fi
  if [[ "$in_checklist" == "1" ]]; then
    # Accept checklist items in any state; stop on blank line or non-item
    if [[ "$line" =~ ^"- [" ]]; then
      CHECKLIST_LINES="${CHECKLIST_LINES}${line}"$'\n'
    elif [[ -z "$line" ]]; then
      # blank line ends the checklist block
      break
    fi
  fi
done <<< "$PROMPT_TEXT"

# Fallback if no checklist items found
if [[ -z "$CHECKLIST_LINES" ]]; then
  CHECKLIST_LINES="- [ ] owner prompt had no CHECKLIST — list items and confirm with owner"$'\n'
fi

printf '%s' "$CHECKLIST_LINES" > "${REPO_ROOT}/.git/PROMPT_CHECKLIST.md" 2>/dev/null || exit 0

exit 0
