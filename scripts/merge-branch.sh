#!/usr/bin/env bash
# scripts/merge-branch.sh — deterministic three-phase branch merge helper
#
# WHY THIS SCRIPT EXISTS
# ----------------------
# The feat/project-view merge (2026-12-02) skipped SOP §3.8 steps 3 and 5:
# the branch was never pushed before the squash (later force-deleted, recoverable
# only via reflog), and the hook-regenerated project_manifest.md was left
# uncommitted before push. The SOP procedure was correct; judgment-based
# execution was not. This script makes every non-commit step deterministic.
#
# COMMITS ARE NOT MADE INSIDE THIS SCRIPT — deliberately. Claude Code hooks
# (PreToolUse gate, PostToolUse dispatch) match on the Bash command string
# "git commit". A commit inside a shell script bypasses the reviewer, manifest/
# tracker regeneration, deviation stubs, and the Phase-Close gate. The script
# prints the exact commit command for Claude Code to run.
#
# USAGE
# -----
#   bash scripts/merge-branch.sh start  <type/kebab-name>
#   bash scripts/merge-branch.sh prep   <branch> [--test-db-migrated]
#   bash scripts/merge-branch.sh finish <branch>
#
# PHASES
# ------
#   start  — create a new branch from a clean main
#   prep   — verify, push branch, squash onto main, print the commit command
#   finish — push main, verify, delete local branch, print summary
#
# See SOP §3.8 for the full three-phase procedure.

set -euo pipefail

# ─── helpers ──────────────────────────────────────────────────────────────────

run() {
  echo "+ $*"
  "$@"
}

stop() {
  echo ""
  echo "STOPPED: $1"
  echo ""
  exit 1
}

require_clean_tracked() {
  if ! git diff --quiet || ! git diff --cached --quiet; then
    stop "tracked files are modified or staged — commit or stash them first"
  fi
}

# ─── start ────────────────────────────────────────────────────────────────────

cmd_start() {
  local branch="${1:-}"
  if [[ -z "$branch" ]]; then
    stop "usage: merge-branch.sh start <type/kebab-name>"
  fi
  if ! [[ "$branch" =~ ^(feat|fix|docs|chore|refactor|test)/[a-z0-9-]+$ ]]; then
    stop "branch name '$branch' does not match ^(feat|fix|docs|chore|refactor|test)/[a-z0-9-]+$ — use kebab-case after the type prefix"
  fi
  require_clean_tracked
  run git switch main
  run git pull --ff-only origin main
  # FINDINGS_LOG: ws3-cancel branched before 5ad35a8 reached origin because
  # 5ad35a8 had not yet been pushed when start ran. pull --ff-only silently
  # no-ops when local is already ahead, so the branch forked from stale main.
  # Guard: refuse if local main has unpushed commits after the pull.
  local local_main_guard
  local origin_main_guard
  local_main_guard=$(git rev-parse main)
  origin_main_guard=$(git rev-parse origin/main)
  if [[ "$local_main_guard" != "$origin_main_guard" ]]; then
    stop "local main ($local_main_guard) is ahead of origin/main ($origin_main_guard) — push or discard local commits before starting a branch"
  fi
  local seed_diff_start
  seed_diff_start=$(git diff --name-only HEAD "origin/main" -- prisma/seed.ts 2>/dev/null || true)
  if [[ -n "$seed_diff_start" ]]; then
    echo ""
    echo "┌─────────────────────────────────────────────────────────────────┐"
    echo "│  NOTICE: prisma/seed.ts changed since your last pull.           │"
    echo "│  Run \`npx prisma db seed\` against dev (and the test DB)         │"
    echo "│  before exercising the app.                                     │"
    echo "└─────────────────────────────────────────────────────────────────┘"
    echo ""
  fi
  run git switch -c "$branch"
  echo ""
  echo "Branch '$branch' created from main. Start work, then run:"
  echo "  bash scripts/merge-branch.sh prep $branch"
}

# ─── prep ─────────────────────────────────────────────────────────────────────

cmd_prep() {
  local branch="${1:-}"
  local test_db_migrated=0
  shift || true
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --test-db-migrated) test_db_migrated=1 ;;
      *) stop "unknown flag: $1" ;;
    esac
    shift
  done

  if [[ -z "$branch" ]]; then
    stop "usage: merge-branch.sh prep <branch> [--test-db-migrated]"
  fi

  local current
  current=$(git rev-parse --abbrev-ref HEAD)
  if [[ "$current" != "$branch" ]]; then
    stop "current branch is '$current', expected '$branch' — switch to it first"
  fi
  if [[ "$branch" == "main" ]]; then
    stop "branch must not be main"
  fi
  require_clean_tracked

  local REPO_ROOT
  REPO_ROOT="$(git rev-parse --show-toplevel)"

  # FINDINGS_LOG: prompts lost to context compaction / checklist items silently dropped;
  # reports were per-commit rather than per-prompt-item, so completed items had no
  # durable record and items dropped during compaction were never recovered.
  # Fixed by: UserPromptSubmit hook writes prompt + checklist to .git/ on branch start;
  # SessionStart (compact|resume) re-injects them into context; this gate enforces
  # all items are resolved before merge.

  # 2b. checklist gate — refuse if .git/PROMPT_CHECKLIST.md has any unchecked "- [ ]" items.
  # "- [x]" = done; "- [~] deferred: <reason>" = allowed (listed in report).
  echo ""
  echo "── Step 2b: prompt checklist gate ──"
  local checklist_file="${REPO_ROOT}/.git/PROMPT_CHECKLIST.md"
  if [[ ! -f "$checklist_file" ]]; then
    stop ".git/PROMPT_CHECKLIST.md not found.
Start work with a prompt containing \"merge-branch.sh start\" so the hook can capture the checklist.
If this branch was started before the hook was installed, create .git/PROMPT_CHECKLIST.md manually
with all items marked [x] or [~] deferred: <reason>."
  fi
  local unchecked
  unchecked=$(grep -E '^\- \[ \]' "$checklist_file" || true)
  if [[ -n "$unchecked" ]]; then
    echo "Unchecked checklist items:"
    echo "$unchecked"
    stop "Checklist has unchecked items — mark them [x] or [~] deferred: <reason> before prep."
  fi
  local deferred
  deferred=$(grep -E '^\- \[~\]' "$checklist_file" || true)
  if [[ -n "$deferred" ]]; then
    echo "Deferred items (must appear in report):"
    echo "$deferred"
    echo ""
  fi
  echo "Checklist gate passed."

  # 3. tsc + test suite
  echo ""
  echo "── Step 3: type-check and test suite ──"
  run npx tsc --noEmit
  run npm test

  # 3b. seed + verification build — mirrors Vercel's pre-deployment sequence:
  #     migrate deploy → db seed → next build.
  #     FINDINGS_LOG: server-only broke prisma/seed.ts (runs outside Next.js);
  #     prep didn't mirror Vercel's build command before this was added.
  echo ""
  echo "── Step 3b: seed test DB (mirrors Vercel migrate+seed) ──"
  run npm run test:db:prepare

  echo ""
  echo "── Step 3c: verification build (NEXT_DIST_DIR=.next-verify) ──"
  run env NEXT_DIST_DIR=.next-verify npm run build

  # 4. migration check — verify test Neon branch is current when migrations exist
  # FINDINGS_LOG: prior to this gate, --test-db-migrated was accepted on trust alone;
  # the test branch was never actually queried. This gate replaces that with a live
  # prisma migrate status check so drift is caught deterministically.
  # FINDINGS_LOG (5a): The original gate called `DIRECT_URL=... npx prisma migrate status`
  # directly, which always fails (P1013) in environments using prisma.config.ts — the env var
  # override is ignored and Prisma reads an unset/invalid URL from the config. Fixed to route
  # through test-db-migrate.cjs --status-only, which handles the config correctly.
  echo ""
  echo "── Step 4: migration check ──"
  local migration_diff
  migration_diff=$(git diff --name-only "main...$branch" -- prisma/migrations)
  if [[ -n "$migration_diff" ]]; then
    echo "New migrations on this branch:"
    echo "$migration_diff"
    echo ""
    echo "Checking test Neon branch migration status..."
    local migrate_status_out
    if ! migrate_status_out=$(node scripts/test-db-migrate.cjs --status-only 2>&1); then
      echo "$migrate_status_out"
      stop "Test Neon branch has pending migrations or status check failed — run:
  node scripts/test-db-migrate.cjs
then re-run prep$([ "$test_db_migrated" -eq 1 ] && echo " (--test-db-migrated is acknowledged)")"
    fi
    echo "$migrate_status_out"
    echo "Test branch up to date.$([ "$test_db_migrated" -eq 1 ] && echo " (--test-db-migrated acknowledged)")"
  else
    echo "No migrations on this branch."
  fi

  # 4b. seed drift check
  local seed_diff_prep
  seed_diff_prep=$(git diff --name-only "main...$branch" -- prisma/seed.ts)
  if [[ -n "$seed_diff_prep" ]]; then
    echo ""
    echo "┌─────────────────────────────────────────────────────────────────┐"
    echo "│  NOTICE: prisma/seed.ts changed on this branch.                │"
    echo "│  Run \`npx prisma db seed\` against dev (and the test DB)         │"
    echo "│  before exercising the app.                                     │"
    echo "└─────────────────────────────────────────────────────────────────┘"
    echo ""
  fi

  # 5. push branch and verify
  echo ""
  echo "── Step 5: push branch ──"
  run git push -u origin "$branch"
  local remote_sha
  remote_sha=$(git ls-remote origin "refs/heads/$branch" | awk '{print $1}')
  if [[ -z "$remote_sha" ]]; then
    stop "remote branch refs/heads/$branch not found after push — push failed silently"
  fi
  local local_sha
  local_sha=$(git rev-parse "$branch")
  if [[ "$remote_sha" != "$local_sha" ]]; then
    stop "remote sha ($remote_sha) != local sha ($local_sha) — push did not propagate"
  fi
  echo "Remote branch verified: origin/$branch @ $remote_sha"

  # 6. switch to main, pull, squash-merge
  echo ""
  echo "── Step 6: switch to main, pull, squash-merge ──"
  run git switch main
  run git pull --ff-only origin main
  if ! run git merge --squash "$branch"; then
    stop "squash merge had conflicts — resolve or abort with: git reset --merge"
  fi

  # 7. write MERGE_BODY.txt and record squash fingerprint
  echo ""
  echo "── Step 7: write .git/MERGE_BODY.txt and squash fingerprint ──"
  {
    echo "Squash of $branch:"
    git log --reverse --format='%h %s' "main..$branch"
  } > .git/MERGE_BODY.txt
  echo "Wrote .git/MERGE_BODY.txt:"
  cat .git/MERGE_BODY.txt
  # Record the tree hash of the staged squash. The main-commit gate checks
  # that nothing has been staged (or unstaged) after prep; a mismatch means
  # re-run prep before committing.
  git write-tree > .git/MERGE_TREE
  echo "Squash fingerprint: $(cat .git/MERGE_TREE)"

  # 8. print commit command
  echo ""
  echo "────────────────────────────────────────────────────────────────"
  echo "NEXT: Claude Code runs this commit (do NOT run it inside a script):"
  echo ""
  echo '  git commit -m "<type(scope): subject>" -m "$(cat .git/MERGE_BODY.txt)"'
  echo ""
  echo "Replace <type(scope): subject> with the squash commit subject."
  echo "To close a phase, append a Phase-Close: <N> trailer line in the body."
  echo ""
  echo "After the commit, run:"
  echo "  bash scripts/merge-branch.sh finish $branch"
  echo "────────────────────────────────────────────────────────────────"
}

# ─── finish ───────────────────────────────────────────────────────────────────

cmd_finish() {
  local branch="${1:-}"
  if [[ -z "$branch" ]]; then
    stop "usage: merge-branch.sh finish <branch>"
  fi

  # 1. must be on main and ahead of origin/main
  local current
  current=$(git rev-parse --abbrev-ref HEAD)
  if [[ "$current" != "main" ]]; then
    stop "must be on main (currently on '$current') — run: git switch main"
  fi
  local ahead
  ahead=$(git rev-list --count origin/main..main)
  if [[ "$ahead" -lt 1 ]]; then
    stop "main is not ahead of origin/main — has the squash commit been made?"
  fi

  # 2. check for regenerated manifest/tracker
  local regenerated=()
  for f in project_manifest.md project_tracker.md; do
    if ! git diff --quiet -- "$f" || ! git diff --cached --quiet -- "$f"; then
      regenerated+=("$f")
    fi
  done
  if [[ ${#regenerated[@]} -gt 0 ]]; then
    local files_list
    files_list=$(printf '%s ' "${regenerated[@]}")
    stop "hook-regenerated files are uncommitted: $files_list
Commit them via Claude Code (do NOT run this inside a script):
  git add $files_list && git commit -m \"chore(manifest): regenerate after $branch merge\"
Then re-run: bash scripts/merge-branch.sh finish $branch"
  fi

  # 3. any other modified/staged tracked files?
  if ! git diff --quiet || ! git diff --cached --quiet; then
    echo "Unexpected modified/staged tracked files:"
    git status --short
    stop "commit or stash the above files, then re-run finish"
  fi

  # 4. verify remote branch still exists and sha matches
  local remote_sha
  remote_sha=$(git ls-remote origin "refs/heads/$branch" | awk '{print $1}')
  if [[ -z "$remote_sha" ]]; then
    stop "remote branch origin/$branch not found — do NOT delete the local branch; push it first with: git push -u origin $branch"
  fi
  local local_sha
  local_sha=$(git rev-parse "$branch" 2>/dev/null || echo "")
  if [[ -z "$local_sha" ]]; then
    # local branch already deleted; remote still exists, that's fine
    echo "Local branch '$branch' already deleted; remote exists at $remote_sha — OK."
  elif [[ "$remote_sha" != "$local_sha" ]]; then
    stop "remote sha ($remote_sha) != local branch sha ($local_sha) — push the branch before finishing"
  fi

  # 5. push main and verify
  echo ""
  echo "── Step 5: push main ──"
  run git push origin main
  local origin_main_sha
  origin_main_sha=$(git ls-remote origin refs/heads/main | awk '{print $1}')
  local local_main_sha
  local_main_sha=$(git rev-parse main)
  # FINDINGS_LOG: guard verifies push actually landed — git push can silently
  # succeed locally while the remote rejects the ref update (e.g. protected branch).
  if [[ "$origin_main_sha" != "$local_main_sha" ]]; then
    stop "origin/main ($origin_main_sha) != local main ($local_main_sha) after push — push did not land"
  fi
  echo "origin/main verified: $origin_main_sha"

  # 6. delete local branch
  echo ""
  echo "── Step 6: delete local branch ──"
  if git rev-parse --verify "$branch" &>/dev/null; then
    run git branch -D "$branch"
  else
    echo "Local branch '$branch' already deleted — skipping."
  fi

  # 7. archive prompt files and remove active copies
  local finish_repo_root
  finish_repo_root="$(git rev-parse --show-toplevel)"
  local archive_date
  archive_date=$(date +%Y-%m-%d)
  local archive_dir="${finish_repo_root}/.git/prompt-archive/${branch}-${archive_date}"
  mkdir -p "$archive_dir"
  for f in PROMPT.md PROMPT_CHECKLIST.md; do
    if [[ -f "${finish_repo_root}/.git/${f}" ]]; then
      cp "${finish_repo_root}/.git/${f}" "${archive_dir}/${f}"
      rm "${finish_repo_root}/.git/${f}"
    fi
  done
  echo ""
  echo "── Step 7: prompt archive ──"
  echo "Archived prompt files to: .git/prompt-archive/${branch}-${archive_date}/"

  # 8. summary
  echo ""
  echo "────────────────────────────────────────────────────────────────"
  echo "MERGE COMPLETE"
  echo "  main sha:          $local_main_sha"
  echo "  origin/main sha:   $origin_main_sha"
  echo "  remote branch:     origin/$branch retained at $remote_sha"
  echo ""
  echo "Owner: verify the Vercel production deployment for $local_main_sha."
  echo "────────────────────────────────────────────────────────────────"
}

# ─── dispatch ─────────────────────────────────────────────────────────────────

main() {
  local cmd="${1:-}"
  shift || true
  case "$cmd" in
    start)  cmd_start  "$@" ;;
    prep)   cmd_prep   "$@" ;;
    finish) cmd_finish "$@" ;;
    *)
      echo "Usage: bash scripts/merge-branch.sh <start|prep|finish> <branch> [flags]"
      echo ""
      echo "  start  <type/kebab-name>              create branch from clean main"
      echo "  prep   <branch> [--test-db-migrated]  verify, push, squash onto main"
      echo "  finish <branch>                        push main, clean up"
      exit 1
      ;;
  esac
}

main "$@"
