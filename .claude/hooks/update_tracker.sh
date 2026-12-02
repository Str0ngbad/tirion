#!/bin/bash
# update_tracker.sh — regenerates project_tracker.md as a faithful mirror of
# BUILD_ROADMAP.md's Roadmap Status table.
# Invoked by the PostToolUse hook after every git commit.
#
# Atomic write: output is built into a temp file (OUT.tmp.PID), then
# mv -f'd into place. This prevents truncation if a concurrent or nested
# dispatch fires mid-write (incident: ac48d26/c519a0f, 2026-12-02).
#
# Design: phase list and per-phase status are derived entirely from the
# "## Roadmap Status" table in BUILD_ROADMAP.md — no hardcoded phase list,
# no filesystem done-ness heuristics.  "Is phase N done" is a human judgment
# recorded in the roadmap at phase close; the tracker reflects that judgment.
#
# Status vocabulary mapping (strips emoji decorations):
#   ✅ Done       → Done
#   🔄 Next       → In Progress   (enables deviation-hook grep for 'In Progress')
#   Not started   → Not Started

set -uo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
ROADMAP="$REPO_ROOT/BUILD_ROADMAP.md"
OUT="$REPO_ROOT/project_tracker.md"
TMP="${OUT}.tmp.$$"
trap 'rm -f "$TMP"' EXIT

# ---------------------------------------------------------------------------
# Fail loudly: emit a visible parse-error block into the tracker and exit 1.
# The tracker must NEVER silently emit stale or wrong data.
# ---------------------------------------------------------------------------
emit_parse_error() {
  local reason="${1:-unexpected roadmap format}"
  {
    echo "# project_tracker.md"
    echo ""
    echo "> Auto-generated. Do not edit by hand."
    echo "> Regenerated on every commit by \`.claude/hooks/update_tracker.sh\`"
    echo ""
    echo "---"
    echo ""
    echo "## PARSE ERROR — tracker regeneration failed"
    echo ""
    echo "BUILD_ROADMAP.md could not be parsed: **${reason}**"
    echo ""
    echo "Fix the roadmap's \`## Roadmap Status\` table (three-column markdown"
    echo "table with Phase / Status / Notes columns), then commit to regenerate."
  } > "$TMP" && mv -f "$TMP" "$OUT"
  echo "update_tracker: PARSE ERROR — ${reason}" >&2
  exit 1
}

# ---------------------------------------------------------------------------
# Normalize raw status string from roadmap to canonical vocabulary.
# Canonical: Done | In Progress | Not Started
# ---------------------------------------------------------------------------
normalize_status() {
  local s="$1"
  case "$s" in
    *Done*)                           echo "Done" ;;
    *Next*)                           echo "In Progress" ;;
    *[Nn]ot[[:space:]]*[Ss]tarted*)  echo "Not Started" ;;
    *[Ii]n[[:space:]]*[Pp]rogress*)  echo "In Progress" ;;
    *)                                echo "$s" ;;  # passthrough unknown values
  esac
}

# ---------------------------------------------------------------------------
# Single awk pass over BUILD_ROADMAP.md:
#   Phase 1 — collect section headings into headers[phase_id]
#   Phase 2 — parse Roadmap Status table rows
# Outputs: tab-separated "heading<TAB>raw_status" lines
# ---------------------------------------------------------------------------
if [ ! -f "$ROADMAP" ]; then
  emit_parse_error "BUILD_ROADMAP.md not found at $ROADMAP"
fi

PARSED=$(awk '
BEGIN { in_status = 0 }

# Collect section headings (## or ### level)
/^#{2,3}[[:space:]]+Phase / {
    h = $0
    sub(/^#+[[:space:]]+/, "", h)         # strip "## " or "### "
    sub(/[[:space:]]+$/, "", h)            # trailing whitespace

    # Strip emoji decoration and parenthetical suffixes from heading
    sub(/[[:space:]]*\([Nn]ext\).*$/, "", h)
    sub(/[[:space:]]+[✅🔄][[:space:]]*(Done|Next|In Progress)?[[:space:]]*$/, "", h)
    sub(/[[:space:]]+$/, "", h)

    # Extract phase ID: everything after "Phase " up to " —" / " –" or end
    pid = h
    sub(/^Phase[[:space:]]+/, "", pid)
    sub(/[[:space:]]+[—–\-].*$/, "", pid)
    sub(/[[:space:]]+$/, "", pid)

    if (pid != "") headers[pid] = h
    next
}

# Detect Roadmap Status section
/^##[[:space:]]+Roadmap Status/ { in_status = 1; next }

# End of Roadmap Status section (next ## heading)
in_status && /^##[[:space:]]/ && !/Roadmap Status/ { in_status = 0 }

# Parse table rows
in_status && /^\|/ {
    # Skip header row and separator row
    if ($0 ~ /^\|[[:space:]]*Phase[[:space:]]*\|/) next
    if ($0 ~ /^\|[-| ]+\|/) next

    n = split($0, f, "|")
    if (n < 4) next

    ph = f[2]; st = f[3]
    gsub(/^[[:space:]]+|[[:space:]]+$/, "", ph)
    gsub(/^[[:space:]]+|[[:space:]]+$/, "", st)
    if (ph !~ /^Phase[[:space:]]/) next

    # Extract phase ID for header lookup
    pid = ph
    sub(/^Phase[[:space:]]+/, "", pid)
    sub(/[[:space:]]+$/, "", pid)

    heading = (pid in headers) ? headers[pid] : ph

    print heading "\t" st
}
' "$ROADMAP")

if [ -z "$PARSED" ]; then
  emit_parse_error "Roadmap Status table not found or returned no Phase rows"
fi

# ---------------------------------------------------------------------------
# Build project_tracker.md
# ---------------------------------------------------------------------------
{
  printf '# project_tracker.md\n\n'
  printf '> Auto-generated. Do not edit by hand.\n'
  printf '> Regenerated on every commit by `.claude/hooks/update_tracker.sh`\n\n'
  printf -- '---\n\n'

  while IFS=$'\t' read -r heading status_raw; do
    [ -z "$heading" ] && continue

    # Belt-and-suspenders: strip emoji decoration that awk may not have
    # handled (multi-byte chars vary by awk implementation / locale).
    heading=$(printf '%s' "$heading" \
      | sed 's/ (next).*$//' \
      | sed 's/ (Next).*$//' \
      | sed 's/ ✅.*$//' \
      | sed 's/ 🔄.*$//')

    status=$(normalize_status "$status_raw")
    printf '## %s\n' "$heading"
    printf '**Status:** %s\n\n' "$status"
  done <<< "$PARSED"

  # ---- Open DEVIATIONS stubs ----
  # Preserved unchanged: awk pattern is shared with the code-reviewer agent;
  # do not alter the pattern without updating both.
  printf -- '---\n\n'
  printf '## Open DEVIATIONS stubs\n\n'
  if [ -f "$REPO_ROOT/DEVIATIONS.md" ]; then
    OPEN_STUBS=$(awk '/^\*\*Status:\*\* Captured \(rationale TBD\)/{f=1} /^\*\*Commit:\*\*/ && f{print $2; f=0}' \
      "$REPO_ROOT/DEVIATIONS.md" 2>/dev/null)
    if [ -n "$OPEN_STUBS" ]; then
      while IFS= read -r hash; do
        [ -z "$hash" ] && continue
        STUB_DATE=$(git -C "$REPO_ROOT" log --format="%ad" --date=short -1 "$hash" 2>/dev/null \
          || echo "unknown")
        printf -- '- `%s` (%s) — rationale TBD\n' "$hash" "$STUB_DATE"
      done <<< "$OPEN_STUBS"
    else
      printf '_None._\n'
    fi
  else
    printf '_None._\n'
  fi
  printf '\n'

} > "$TMP" && mv -f "$TMP" "$OUT"

echo "project_tracker.md updated." >&2
