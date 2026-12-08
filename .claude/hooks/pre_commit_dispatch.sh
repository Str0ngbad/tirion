#!/bin/bash
# pre_commit_dispatch.sh — PreToolUse gate dispatcher.
# Reads stdin once, extracts the pending git commit command, and runs
# pre-commit gates. Exit 2 = block; exit 0 = allow.
#
# Gates housed here (never add a second PreToolUse Bash entry in settings.json
# — that starves stdin exactly as the PostToolUse dispatcher's header documents):
#   gate_main_commit       — blocks direct commits on main; only allows the squash
#                            form produced by merge-branch.sh prep (unless MAIN_COMMIT_OK=1)
#   gate_deviation_stubs   — warns on open DEVIATIONS stubs; blocks on phase-close
#   gate_phase_close       — blocks phase-close if PHASE_CHECKS.md PASS is absent
#   gate_schema_comments   — blocks if staged schema.prisma has fewer // or ///
#                            comments than HEAD (unless SCHEMA_COMMENT_DROP_OK=1)
#
# Exit-code discipline: 2 = block; 0 = allow. NEVER exit 1. Fall-through = 0.
# This hook fires on EVERY Bash call; fast-path to exit 0 for non-commit commands.
#
# Anchored commit match (fix: ac48d26/c519a0f, 2026-12-02):
#   Uses a bash regex instead of grep so "git commit" inside heredoc/echo
#   text does not trigger the gates. Pattern allows "cd X && git commit".
#
# Test overrides (for isolation):
#   DEVIATIONS_FILE=<path>    override the DEVIATIONS.md path
#   PHASE_CHECKS_FILE=<path>  override the PHASE_CHECKS.md path

set -uo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
DEVIATIONS="${DEVIATIONS_FILE:-${REPO_ROOT}/DEVIATIONS.md}"
PHASE_CHECKS="${PHASE_CHECKS_FILE:-${REPO_ROOT}/PHASE_CHECKS.md}"

STDIN=$(cat)
COMMAND=$(echo "$STDIN" | jq -r '.tool_input.command' 2>/dev/null || echo "")

# ---- Gate 0: stash block ---------------------------------------------------
# git stash bypasses the commit discipline; work must be committed on the
# feature branch before prep. Override with GIT_STASH_OK=1.
if [[ "$COMMAND" =~ (^|[;&|][[:space:]]*)git[[:space:]]+stash([[:space:]]|$) ]]; then
  if [ "${GIT_STASH_OK:-0}" != "1" ]; then
    printf "[Gate 0] git stash is blocked.\nCommit on the feature branch instead; prep requires committed work.\nOverride: GIT_STASH_OK=1\n" >&2
    exit 2
  fi
fi

# Fast-path: only gate on real git commit invocations (anchored regex).
if ! [[ "$COMMAND" =~ (^|[;&|][[:space:]]*)git[[:space:]]+commit([[:space:]]|$) ]]; then
  exit 0
fi

# Detect Phase-Close: <n> trailer anywhere in the command string
IS_PHASE_CLOSE=false
PHASE_NUM=""
if echo "$COMMAND" | grep -qE 'Phase-Close:[[:space:]]*[0-9]'; then
  IS_PHASE_CLOSE=true
  PHASE_NUM=$(echo "$COMMAND" \
    | grep -oE 'Phase-Close:[[:space:]]*[0-9]+' \
    | grep -oE '[0-9]+$' \
    | head -1)
fi

BLOCK_REASONS=""

# ---- Gate 0b: direct-commit-on-main guard ----------------------------------
# Direct commits on main bypass the reviewer, manifest/tracker regeneration,
# and audit trail for the branch history. Only the squash form emitted by
# merge-branch.sh prep is allowed: git commit -m "..." -m "$(cat .git/MERGE_BODY.txt)"
# Override with: MAIN_COMMIT_OK=1
gate_main_commit() {
  # Only applies on main
  local current_branch
  current_branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "")
  if [[ "$current_branch" != "main" ]]; then
    return 0
  fi

  # Explicit override
  if [ "${MAIN_COMMIT_OK:-0}" = "1" ]; then
    return 0
  fi

  # Allow the squash form: must reference .git/MERGE_BODY.txt
  # merge-branch.sh prep prints: git commit -m "..." -m "$(cat .git/MERGE_BODY.txt)"
  # The hook sees the raw unexpanded command string, so we detect by the literal
  # file reference — not the expanded content.
  if echo "$COMMAND" | grep -qF ".git/MERGE_BODY.txt"; then
    # Squash fingerprint check (0c): prep records git write-tree into .git/MERGE_TREE.
    # If the staged index has changed since prep (anything staged after prep), the
    # current write-tree will differ from the saved fingerprint — block and require
    # re-running prep.
    if [ -f "${REPO_ROOT}/.git/MERGE_TREE" ]; then
      local saved_tree current_tree
      saved_tree=$(cat "${REPO_ROOT}/.git/MERGE_TREE" | tr -d '[:space:]')
      current_tree=$(git write-tree 2>/dev/null | tr -d '[:space:]' || echo "")
      if [ -n "$current_tree" ] && [ "$saved_tree" != "$current_tree" ]; then
        BLOCK_REASONS="${BLOCK_REASONS}[Gate 0b] Squash fingerprint mismatch: staged index changed since prep ran.\n  prep recorded: $saved_tree\n  current:       $current_tree\nRe-run: bash scripts/merge-branch.sh prep <branch>\n"
        return 0
      fi
    fi
    return 0
  fi

  BLOCK_REASONS="${BLOCK_REASONS}[Gate 0b] Direct commits on main are blocked.\nStart a branch: bash scripts/merge-branch.sh start <branch>\nPost-merge fixups go on a new branch.\nOverride: MAIN_COMMIT_OK=1\n"
}

# ---- Gate 1: deviation-stub closure ----------------------------------------
# Open stubs carry exactly: **Status:** Captured (rationale TBD)
# Non-phase-close: non-blocking warning to stderr.
# Phase-close: blocking (exit 2), listing open stub titles.
gate_deviation_stubs() {
  if [ ! -f "$DEVIATIONS" ]; then
    return 0
  fi

  # Walk file; collect the ## section header preceding each open Status line.
  local open_titles=""
  local current_header=""
  while IFS= read -r line; do
    case "$line" in
      "## "*)
        current_header="${line#\#\# }"
        ;;
      "**Status:** Captured (rationale TBD)")
        open_titles="${open_titles}    • ${current_header}\n"
        ;;
    esac
  done < "$DEVIATIONS"

  if [ -z "$open_titles" ]; then
    return 0
  fi

  if [ "$IS_PHASE_CLOSE" = "true" ]; then
    BLOCK_REASONS="${BLOCK_REASONS}[Gate 1] Open DEVIATIONS stubs must be filled before phase close:\n${open_titles}"
  else
    printf "[pre-commit] Open DEVIATIONS stubs — fill before the phase-close commit:\n%b" \
      "$open_titles" >&2
  fi
}

# ---- Gate 2: phase-close downstream-state assertion ------------------------
# Only active when Phase-Close: <n> trailer is present.
# Requires a PASS line in PHASE_CHECKS.md matching the phase number.
gate_phase_close() {
  if [ "$IS_PHASE_CLOSE" != "true" ]; then
    return 0
  fi
  if [ ! -f "$PHASE_CHECKS" ]; then
    BLOCK_REASONS="${BLOCK_REASONS}[Gate 2] Phase-Close: ${PHASE_NUM} — PHASE_CHECKS.md not found. Record a downstream-state assertion PASS before closing the phase.\n"
    return 0
  fi
  local pass_line
  pass_line=$(grep -E "^Phase[[:space:]]+${PHASE_NUM}[^0-9].*PASS" "$PHASE_CHECKS" \
    2>/dev/null || true)
  if [ -z "$pass_line" ]; then
    BLOCK_REASONS="${BLOCK_REASONS}[Gate 2] Phase-Close: ${PHASE_NUM} — no PASS line found for phase ${PHASE_NUM} in PHASE_CHECKS.md. Run the downstream-state assertion and record PASS before closing.\n"
  fi
}

# ---- Gate 3: schema comment count guard -----------------------------------
# Blocks if staged prisma/schema.prisma has fewer // or /// comment lines than
# HEAD, protecting doc comments from bulk-rewrite churn.
# Bypass with: SCHEMA_COMMENT_DROP_OK=1 git commit ...
gate_schema_comments() {
  local schema_path="prisma/schema.prisma"

  # Only run if schema.prisma is staged for this commit
  if ! git diff --cached --name-only 2>/dev/null | grep -qF "$schema_path"; then
    return 0
  fi

  # Skip if HEAD has no schema yet (initial commit path)
  if ! git show "HEAD:${schema_path}" >/dev/null 2>&1; then
    return 0
  fi

  # Allow explicit override
  if [ "${SCHEMA_COMMENT_DROP_OK:-0}" = "1" ]; then
    return 0
  fi

  # Count every line containing // (all comments: leading, inline, and ///
  # doc annotations). In .prisma syntax // only appears in comments, never
  # in URLs or non-comment constructs.
  local head_count staged_count
  head_count=$(git show "HEAD:${schema_path}" 2>/dev/null \
    | grep -c '//' || echo 0)
  staged_count=$(git show ":${schema_path}" 2>/dev/null \
    | grep -c '//' || echo 0)

  if [ "$staged_count" -lt "$head_count" ]; then
    BLOCK_REASONS="${BLOCK_REASONS}[Gate 3] prisma/schema.prisma comment count dropped: HEAD has ${head_count} comment line(s), staged has ${staged_count}. Restore removed comments or set SCHEMA_COMMENT_DROP_OK=1 if the removal is intentional (and explain in the commit body).\n"
  fi
}

# ---- Gate BOM: UTF-8 BOM guard -------------------------------------------
# Blocks staged files that begin with a BOM (EF BB BF).
# Override with: BOM_OK=1
#
# BUG HISTORY (commit 82ac724): when Claude uses "git add FILE && git commit"
# in one Bash call, PreToolUse fires before the add runs, so git diff --cached
# misses the files being staged in that same command. The working-tree fix below
# parses git add arguments from the COMMAND string and checks those files directly
# so that new untracked BOM files are caught regardless of how the commit is invoked.
check_bom() {
  local bom_files=""
  local checked_files=""

  check_file_for_bom() {
    local file="$1"
    [ -z "$file" ] && return
    echo "$checked_files" | grep -qF "|${file}|" && return
    checked_files="${checked_files}|${file}|"
    local hex
    if git diff --cached --name-only 2>/dev/null | grep -qF "$file"; then
      # Already staged: read from the index
      hex=$(git show ":${file}" 2>/dev/null | head -c 3 | xxd -p 2>/dev/null | tr -d '\n' || true)
    else
      # Not yet staged (pre-add in combined command): read from working tree
      hex=$(head -c 3 "${REPO_ROOT}/${file}" 2>/dev/null | xxd -p 2>/dev/null | tr -d '\n' || true)
    fi
    if [ "$hex" = "efbbbf" ]; then
      bom_files="${bom_files}    • ${file}\n"
    fi
  }

  # 1. Staged files (normal path: git add then git commit as separate calls)
  while IFS= read -r file; do
    check_file_for_bom "$file"
  done < <(git diff --cached --name-only --diff-filter=ACM 2>/dev/null)

  # 2. Files referenced in a "git add" in the current COMMAND (pre-stage check).
  #    Handles combined "git add FILE && git commit" in one Bash call where the hook
  #    fires before the add runs — git diff --cached misses them entirely at that point.
  if echo "$COMMAND" | grep -qE '(^|[;&|][[:space:]]*)git[[:space:]]+add[[:space:]]'; then
    local add_portion
    add_portion=$(echo "$COMMAND" | grep -oE 'git[[:space:]]+add[[:space:]]+[^;&|]+' | sed 's/git[[:space:]]*add[[:space:]]*//')
    if echo "$add_portion" | grep -qE '^\s*(-A|\.)'; then
      # git add -A or git add . — check all untracked/modified files in working tree
      while IFS= read -r entry; do
        [ -z "$entry" ] && continue
        # git status --porcelain: "?? file", " M file", "M  file", etc.
        local wt_file
        wt_file=$(echo "$entry" | sed 's/^.\{3\}//')
        check_file_for_bom "$wt_file"
      done < <(git status --porcelain 2>/dev/null | grep -v '^!!')
    else
      # git add with explicit file paths — check each one from the working tree
      for file in $add_portion; do
        file=$(echo "$file" | tr -d '"'"'")
        [[ "$file" == -* ]] && continue
        check_file_for_bom "$file"
      done
    fi
  fi

  if [ -z "$bom_files" ]; then
    return 0
  fi

  if [ "${BOM_OK:-0}" = "1" ]; then
    printf "[pre-commit] Warning: staged files begin with a UTF-8 BOM:\n%b" "$bom_files" >&2
    return 0
  fi

  BLOCK_REASONS="${BLOCK_REASONS}[Gate BOM] Staged files begin with a UTF-8 BOM:\n${bom_files}Strip the BOM (sed -i '1s/^\\xEF\\xBB\\xBF//' file) or set BOM_OK=1 to allow.\n"
}

gate_main_commit
check_bom
gate_deviation_stubs
gate_phase_close
gate_schema_comments

if [ -n "$BLOCK_REASONS" ]; then
  printf "%b" "$BLOCK_REASONS" >&2
  exit 2
fi

exit 0
