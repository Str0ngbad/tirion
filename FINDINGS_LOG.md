# FINDINGS_LOG

Persistent log of bugs, friction, and findings surfaced during manual or workflow
testing. Entries survive across sessions and context turnover.

## 2026-12-08 — Process: prompts lost to context compaction; checklist items silently dropped (206f56f)

- **[PROCESS] Prompts were lost to context compaction and checklist items were silently dropped; reports were per-commit rather than per-prompt-item** — When a session was compacted mid-task, the original prompt and its checklist disappeared from context. Subsequent reports listed completed work by commit, not by prompt item, so it was impossible to verify every item had landed. Items dropped during compaction were never recovered. **Fix (commit `206f56f`, branch `chore/prompt-checklist-gate`):** `UserPromptSubmit` hook (`capture_prompt.sh`) writes the full prompt verbatim to `.git/PROMPT.md` and the CHECKLIST block to `.git/PROMPT_CHECKLIST.md` on every branch-start prompt. `SessionStart` hook (`reinject_prompt.sh`, matcher `compact|resume`) re-injects both files into context automatically after compaction or resume. `merge-branch.sh prep` gate (step 2b) refuses if `.git/PROMPT_CHECKLIST.md` is missing or contains any `- [ ]` line. `finish` archives the files to `.git/prompt-archive/<branch>-<date>/`. **Limit:** the gate catches omitted items, not falsely ticked ones — only the owner can confirm an item is genuinely done. — Fixed-this-session

## 2026-12-08 — Gate: gate_combined_stage_commit regex false-positive on commit messages containing "git add"

- **[FINDING] `gate_combined_stage_commit` regex matches "git add" anywhere in `$COMMAND`, including inside the commit message text** — The regex `(^|[;&|[:space:]])git[[:space:]]+(add|rm|mv)[[:space:]]` is applied to the full Bash command string passed in `tool_input.command`. A commit message that itself contains the text "git add" (e.g. a message explaining the stage-and-commit fix) would trigger the gate and block the commit. **Decision:** fails closed — accept. A false-positive blocks a commit, which is recoverable (adjust message, retry). A false-negative silently lets a combined add+commit through, defeating the gate's purpose. No override added. — Fixed-this-session (accepted as-is)

## 2026-12-08 — Process: PreToolUse gates can't see files staged in the same command

- **[PROCESS] combined `git add FILE && git commit` in one Bash call → pre-commit gates miss the staged files** — `PreToolUse` fires before the Bash command runs. When both `git add` and `git commit` appear in a single command, the hook's `git diff --cached` sees the index as it was *before* the add — the files being staged in that call are invisible to every gate (BOM, schema-comment, deviation-stub). The working-tree fix added in commit `82ac724` (parsing git-add arguments from `$COMMAND` to check the working tree directly) was fragile and covered only the BOM gate. **Fix (commit on `fix/staging-gates-shortage-dup`):** blocked the combined form entirely via a new `gate_combined_stage_commit` pre-commit gate; removed the git-add argument parsing from the BOM gate; all gates now check the index only. **Preventive rule:** stage and commit in separate Bash tool calls — documented in CLAUDE.md.

## 2026-12-06 — Process: 390fe1d implemented by fork sub-agent; hooks skipped

- **[PROCESS] 390fe1d feat(blockers): panel blocker section, pinned area, ops blocked visuals — implemented by a forked sub-agent; all post-commit maintenance hooks skipped** — The implementation prompt for WS3 prompt 3b was delegated to a fork sub-agent via the Agent tool. The sub-agent committed directly on the feature branch (correctly) and ran `merge-branch.sh prep + finish` to land the squash on `main`. Because `dispatch.sh` skipped ALL calls with a non-empty `agent_type` (not just `code-reviewer`), every post-commit hook fired from the sub-agent's commits was silently dropped: no review, no manifest/tracker update, no deviation-stub check. The reviewer ran against `3970259` (the commit before 390fe1d) and was flagged OK — not against 390fe1d itself. **Fix:** Narrowed the skip condition in `dispatch.sh` to `agent_type == "code-reviewer"` only (commit on `fix/subagent-hook-skip`). **Catch-up:** Manual review of 390fe1d run post-fix; manifest/tracker regenerated against 390fe1d. **Preventive rule added to CLAUDE.md:** "Implementation and commits happen in the main session. Do not fork or delegate a prompt's implementation to a sub-agent."

## 2026-12-05 — Process: direct commits to main as "trivial" follow-ups

- **[PROCESS] 73cb990 and e04c062 committed directly to main** — Both were framed as "trivial" one-liner fixups to reviewer findings (73cb990: stale MAX comment; e04c062: OV dueDate/priority consolidation). Neither went through a branch. This is the pattern the CLAUDE.md merge section prohibits: reviewer findings of any severity go on a new branch. The `gate_main_commit` pre-commit gate was added in `chore/main-commit-guard` to block direct commits on `main` going forward. The squash form emitted by `merge-branch.sh prep` (contains "Squash of") is the only allowed path; override: `MAIN_COMMIT_OK=1`.

**Distinct from:**
- `TESTS_BACKLOG.md` — deferred test *ideas*
- `DEVIATIONS.md` — spec-divergence discoveries

**Severity tags:** `[BUG]` `[FINDING]` `[PERF]` `[POLISH]` `[UX]`
**Status:** `Open` | `Fixed-this-session` | `Deferred`

---

## 2026-11-29 — Distribution UX cleanup

- **[FINDING] keepPreviousData / persistent-panel pattern not shared across lenses** — Machining required the same fix (keepPreviousData + isFetching guard + advance-on-action) that Distribution later needed independently; each lens currently owns its own query hook and page state, so there is no shared abstraction to inherit the pattern. Future lenses (Assembly, Operations) will recur unless a shared `useLensQuery` wrapper is introduced. Deferred — not now. — Open

---

## 2026-07-06 — Purchasing SO processing + Receiving surface verification

### Purchasing surface — friction found while processing SOs

- **[BUG, data-loss] Cost field clears qty on SO line item — Open**
  Editing the cost field on an SO line item silently resets the preset qty in
  its qty field. Correctness issue — someone edits cost, qty resets unnoticed,
  SO is created with wrong quantities. SO draft panel. Priority: highest of this
  batch.

- **[BUG, small] Cost field allows 3+ decimal places — Open**
  Currency should be constrained to 2 decimal places. SO draft panel cost input.
  Bundle with the cost-wipes-qty fix (same field).

- **[PERF] Multi-WO / batch SO create takes >10s — Open**
  Single-WO SO creation is 1–2s; batch SO creation scales to >10s with WO/line
  count. Likely an N+1 query or a per-line write loop in the SO create
  transaction. Candidate fix: batched write / `createMany` instead of per-item
  loop. Purchasing SO create path.

- **[POLISH] Draft SO panel line-item order differs from card/grid view — Open**
  Draft panel lists line items in a different order than the card/grid view.
  Likely different sort keys (draft = insertion/ID order; grid = grouping sort).
  Align draft panel sort to the grid. Low priority.

---

### Receiving surface verification — bugs fixed this session

- **[FIXED] `useRecordPartialReceipt` sent `receivedQty` as a string**
  Route schema requires `z.number()`; hook was passing the raw string value.
  Fixed with `parseFloat` before `JSON.stringify`. `lib/api/receiving.ts`.

- **[FIXED] `useSetException` / `useClearException` used POST; route exports PATCH**
  Both hooks called `method: "POST"` but the route handler only exports `PATCH`,
  returning 405. Changed both to `method: "PATCH"`. `lib/api/receiving.ts`.

- **[FIXED] `useSetException` sent `{ note }`; route schema expects `{ exceptionNote }`**
  Field name mismatch caused 400 validation error. Renamed to `exceptionNote: note`.
  `lib/api/receiving.ts`.

---

### Receiving surface verification — findings to investigate

- **[FINDING, critical — data integrity] Prisma interactive transaction partial commit — Resolved**
  During the Distribute test (before `StepDistributed` AuditAction was seeded),
  `prisma.$transaction` committed the `workOrderStep.update` (stamping `distributedAt`)
  but did NOT roll back when a later `findUniqueOrThrow` threw
  `PrismaClientKnownRequestError` — leaving `distributedAt` set with no
  corresponding AuditLog entry. Steps 441/872 confirmed via 409
  `STEP_ALREADY_DISTRIBUTED` on retry. This should not happen — an interactive
  transaction must roll back fully on throw. **Investigate Prisma v7.8.0
  interactive-transaction rollback semantics. HIGH priority** — if transactions
  aren't rolling back atomically, this affects every multi-write transaction in
  the codebase, not just distribute. `lib/detail/wo-detail-service.ts`,
  `markDistributed` in distribution service.
  **Resolution (2026-07-09):** Verified atomic post-seed-fix. The current
  `markDistributed` code places both `workOrderStep.update` and `auditLog.create`
  inside a single `prisma.$transaction` interactive callback with no intervening
  try/catch that could swallow audit failures. The original partial-commit symptom
  was caused solely by the missing `StepDistributed` AuditAction seed (now present).
  Regression test added in `tests/step-distribution.test.ts` — forces `auditLog.create`
  to throw after the update and asserts `markDistributed` rejects, confirming no
  silent error-swallowing exists that would allow a partial commit.

- **[FINDING] `clearLineException` may not null `exceptionNote` on the SO line — Open**
  After clearing an exception, `hasException` is correctly `false` but the GET
  response still returns the original `exceptionNote` text. Confirm intent: we
  decided clear *preserves* the original note for audit context. If so, the real
  question is whether the GET response should surface a preserved-but-inactive
  note. Verify intent vs. bug. `lib/receiving/service.ts` `clearLineException`.

- **[UX, minor] Exception "Clear" popover textarea is unlabeled — Open**
  The resolution note textarea in the clear-exception popover has no visible label.
  Add a "Resolution note" label. Minor friction.

---

## 2026-07-07 — Stage 2b: Receiving migrated onto shared LensGrid

### Column reorder deferred (disableColumnReorder flag)

- **[RESOLVED] Column reorder is disabled on the Receiving grid
  (`disableColumnReorder` flag) because Receiving has no column-order state wired yet —
  dragging a column would snap back. Column reorder is a general grid-view capability
  (not card-view) that BOTH Purchasing and Receiving grids should have, like Parts.
  Deferred to a dedicated pass AFTER Stage 2c (Purchasing's extraction), so
  column-order state can be wired into both execution-lens grids in one consistent
  pass and the flag removed from both. NOT a permanent design decision — the flag
  masks missing state, it doesn't express fixed columns.**
  **RESOLVED:** In-memory `columnOrder` state wired into both Purchasing and Receiving
  pages. `disableColumnReorder` removed from both grids. Column reorder is in-session
  only (resets on reload); persistence deferred to the future saved-views pass.

---

## 2026-07-07 — Stage 2c-card / 2d: group-expansion state audit

### Group-expansion consistency cleanup + latent card bug — deferred to one pass

- **[RESOLVED] Group-expansion state is modeled
  multiple ways across the shared lens components; one carries a latent bug.**
  Four expansion paths now exist across LensGrid and LensCardView:

  1. **Grid caller-controlled** (Purchasing vendor: omit-from-array when collapsed):
     OK — no internal state involved.
  2. **Grid internal-toggle** (`gridExpandedVendors`, 2c-grid): expanded-set seeded
     at mount + return-prev guarded effect to auto-add new vendors. Works, but
     the guarded-effect pattern.
  3. **Card caller-controlled** (Purchasing material subgroups, `expanded: true`):
     OK — no internal state involved.
  4. **Card internal-toggle** (Receiving SO groups, 2d): `expandedGroups` in
     LensCardView, seeded ONCE at mount from initial groups. **LATENT BUG** —
     SO groups appearing after mount (e.g. a filter clears and reveals groups
     absent from the initial seed) start COLLAPSED. Same class as the 2c-grid
     new-key problem; milder symptom (collapsed-not-hidden), narrower trigger.
     Do NOT fix with a sync-useEffect (the rejected anti-pattern).

  **RESOLVED:** Both internal-toggle paths converted to the inverted collapsed-set
  model (empty = all expanded; new keys auto-expand by absence; no mount-seed,
  no guarded effect, no sync-effect):
  - `LensCardView`: `expandedGroups` → `collapsedGroups` (Set, empty default).
    Latent bug fixed — post-mount groups now start expanded by absence.
  - Purchasing grid: `gridExpandedVendors` + guarded `useEffect` →
    `collapsedGridVendors` (Set, empty default). Effect removed entirely.
  Caller-controlled paths (Purchasing card subgroups, Purchasing grid vendor
  omit-from-array) are unchanged.

---

### Process / prerequisite notes

- **Dev server must be restarted after `prisma generate` following a migration.**
  The Receiving surface hit `PrismaClientValidationError: Unknown argument 'distributedAt'`
  because the running dev server (Turbopack) had a stale Prisma WASM client from
  before the migration. `npx prisma generate` alone does not update the in-process
  engine; a full server restart is required. Recurring gotcha — worth a `CLAUDE.md`
  note if not already present.

- **AuditAction rows must be in the DB before service code that references them runs.**
  `StepDistributed` existed in `prisma/seed.ts` but the dev DB hadn't been re-seeded
  after the entry was added, causing distribute 500s until `npx prisma db seed` ran.
  Prod deployment checklist should verify seed is current before deploying code that
  references new AuditAction names.

---

## 2026-07-07 — Stage 2c-grid: Purchasing grid migrated onto shared LensGrid

### Vendor override batch cascade — data gap

- **[UNVERIFIED — data gap] Purchasing vendor-override BATCH CASCADE could not be verified
  on the migrated grid because the dev dataset currently has no batch rows (all 44 rows
  are standalone WOs, `batchId: null`). The cascade SERVICE logic is unchanged by the
  grid migration and was verified when built (batch-scoped audit, all-members write);
  only the grid-render-of-a-moved-batch-row is unverified against real data. Seed a
  batch row and confirm the override cascades correctly AND the batch row renders and
  shows the amber `(ov)` indicator post-migration when convenient. Low risk (unchanged
  service path). `lib/purchasing/service.ts` `setVendorOverride`.**

---

## 2026-07-08 — State-model reconciliation session: findings + process-hygiene inventory

### Test-surfaced findings

- **[BUG] Stock-fulfillment test failing — Resolved 2026-07-10**
  A test in the stock-fulfillment suite was flagged as failing (pre-existing before the On
  Hand cycle; 2026-07-08 log entry). Diagnosed 2026-07-10: **all 21 tests pass green**.
  Original red cause is UNDETERMINED — could be a transient env/import issue at the time of
  logging, or silently fixed by the state-model reconciliation commits (750387d, e27090f,
  f277d7d, 2bf8320, bd0db4d) that landed after the entry was written. Not confirmed which.
  False-green check passed: 21 `it()` blocks, no `.skip`/`.todo`/`.only`, no gutted
  assertions. Suite is substantively testing mocked-Prisma business logic. Gate is clear.

- **[FINDING] On Hand audit convention diverges from Stock Fulfillment — Open**
  `markOnHand` writes per-step `StepStateChanged(Skipped)` + keeps `PurchaseOnHand` action;
  Stock Fulfillment skips via bulk `updateMany` with no per-step audit. Two skip paths audit
  differently. Reconcile when the audit surface gets attention. `lib/purchasing/service.ts`.

---

### Process-hygiene defects (pending focused pass — post stock-fulfillment)

Root cause across all of these: hooks GENERATE and STUB but nothing ENFORCES closure or
cross-doc reconciliation. Automation opens loops; humans are meant to close them; closure
is unenforced — so everything drifts the same direction (auto-created, manually-corrected,
correction skipped). The hygiene pass should fix the loop-closure, not just the symptoms.

- **[BUG] project_tracker.md desynced AND mis-numbered vs BUILD_ROADMAP.md — Open**
  Tracker shows Not Started for phases that are Done (1A, 1C, 1D, 3, 4, 5). Worse, it uses a
  DIFFERENT phase decomposition than the roadmap: tracker Phase 7 = Operations Lens, Phase 8
  = Project View, Phase 9 = Blocker Workflows; roadmap Phase 7 = Receiving, Phase 8 =
  Machining + remaining lenses incl Operations, Phase 9 = Project View + Blockers. The
  tracker appears generated from an older/divergent phase plan. Auto-generated by
  `update_tracker.sh` — this is a hook-correctness defect, not a stale hand-edit. High priority
  for hygiene pass: the phase-boundary signal the OPEN_DECISIONS mechanism relies on is
  currently unreliable.

- **[FINDING] BUILD_ROADMAP.md Roadmap Status table stale — Open**
  Status table shows Phase 6 as Next and Phase 7 (Receiving) Not Started, but Receiving
  backend is built and this session did Receiving surface design. Hand-maintained table not
  updated at phase transitions. No enforced update-on-phase-close.

- **[FINDING] Cross-doc spec staleness — Open**
  This session repeatedly found locked specs lagging each other (state_model ahead of
  terminology ahead of lens specs; each fold corrected one file, siblings left stale — e.g.
  CompletedQty nullable language, sub-status dropdown, White Flag). No cross-doc consistency
  check exists. See BUILD_ALIGNMENT.md doc-owed items.

- **[FINDING] Unfilled DEVIATIONS stubs since May — Open**
  `project_tracker.md` lists 5 deviation stubs "rationale TBD" dating to 2026-05-28 through
  2026-07-03. Hook creates stubs; nothing forces the fill. Evidence the stub-closure step is
  routinely skipped. (This session filled its own stubs; prior sessions did not.)

- **[FINDING] No automatic session-open onboarding — Open**
  No ritual loads standing context (roadmap, tracker, open decisions) at session start.
  This session ran without the roadmap loaded until the user asked. Highest-leverage fix:
  a session-open checklist would have caught the roadmap staleness immediately.

- **[FINDING] Self-review hook non-functional from day one — Resolved 2026-07-09**
  Two independent failure walls found and fixed. (a) OAuth token expiry 2026-06-19: the
  hook's non-interactive `-p` subprocess can't refresh; requires terminal re-login every
  ~30 days (`claude auth login`). reviewer-status.md now signals FAIL when re-login is
  needed. (b) Sandbox write-block: Claude Code hard-classifies `.claude/**` as sensitive;
  Bash allow-rules do not override it. Fixed (42588b1) by routing the write through the
  shell — sub-agent writes to `.review-pending.md` (project root), `run_review.sh` appends
  and deletes. Persistence-aware health signal added (c43ab72): reviewer-status.md writes OK
  only when a review actually lands in log.md, not merely on sub-agent exit 0; both paths
  verified. Corrected understanding: the write-block predated the auth expiry and was known
  since 2026-05-19. The single May 18 successful write was a session-level approval artifact.
  The reviewer was never functional in unattended operation prior to this repair.

- **[PROCESS] Known defect logged then rotted 7 weeks — Open (feeds hygiene pass)**
  The `.claude/**` sandbox write-block that made the self-review hook non-functional was
  first logged 2026-05-19 (TESTS_BACKLOG.md: "Self-review hook log.md write is
  sandbox-blocked") and reproduced on every commit. It went un-acted-on until 2026-07-09,
  surfacing only because unrelated auth work happened to reach it. Not a visibility failure
  — the item was captured — but a CLOSURE failure: a finding with no reopen-trigger rotted
  for 7 weeks despite being documented. Direct evidence for why the loop-closure machinery
  (SOP §5) must pair every logged finding with an enforced reopen-trigger. Feeds the hygiene
  pass.

---

## distribute() batch demand vs. completion skew (f77c80a)

**Surfaced:** 2026-11-29
**Severity:** Inert under Rev 1 lockstep batches; guard required before Phase 9 enables batch splitting.

`distribute()` computes `totalDemand = Σ all non-cancelled batch-member quantities`, but the
completion loop skips members whose DISTRIBUTION step is already in a terminal state
(`TERMINAL_STEP_STATES`). If a batch is later split in Phase 9 and some members are individually
completed before the batch distribute action fires, `totalDemand` will include the quantity of
those already-terminal members but `completeStepAndAdvance` will not be called for them —
producing a `remainder` that is too small by those members' quantities, and under-crediting
`Part.stockCount`.

**Rev 1 impact:** None. Batches in Rev 1 are lockstep; all members share a single step state.
No member can reach a terminal DISTRIBUTION state independently before the batch distribute action.

**Reopen trigger:** Phase 9 batch-splitting lands. Before wiring split-aware completion, guard
`totalDemand` to sum only over members whose DISTRIBUTION step will actually be completed in the
current action (i.e., non-terminal at the moment of dispatch).

**Location:** `lib/distribution/service.ts` — `distribute()`, batch path.

---

## 2026-12-04 — WO 159 step-order violation

**Entity:** WO 159, step 542 (PAINT, stepIndex=2)  
**Discovery:** Dev-data scan (`scripts/dev/scan-step-order.cjs`) revealed step 542 in state
`Ready` while step 541 (MACHINE, stepIndex=1) was still `Waiting`.

**Root cause:** Pre-`d7c7318` Assembly branch of `transitionWorkOrdersToOpen` passed
`nonFirstSteps` (a slice excluding the first step) to `deriveReadyAfterCompletion`.
PAINT (stepIndex=2) had no prerequisites in that truncated slice, so the vacuous-truth
rule promoted it to `Ready` at Open time. Fixing commit `d7c7318`
(`fix(assembly): fix multi-step Assembly vacuous-truth promotion at Open time`, 2026-11-30)
corrected the slice to include all steps.

**WO 159 open date:** 2026-07-01 (before the fix). Only dev data was affected; production
data was never corrupted because the prod branch was cut after `d7c7318` landed.

**Residue scope:** 1 WO in dev data (WO 159, step 542). No production impact.

**Repair:** Step 542 reset to `Waiting` via `scripts/dev/repair-step-order.ts --dev --apply`
(2026-12-04). AuditLog entry written: `StepStateChanged`, note references this log entry.
See `scripts/dev/repair-step-order.ts` for allowlist host guard and transaction safety.

**Guard added:** `StepStateNotActionableError` and `StepOrderViolationError` in
`completeStepAndAdvance` (`lib/work-orders/step-completion.ts`). The function now rejects
any call where the target step is not `Ready` or `Started`, or where any lower-stepIndex
sibling is non-terminal. Tests: `tests/step-completion-guard.test.ts`.

**Panel audit gap closed:** `buildWOAuditLog` (`lib/detail/builders.ts`) now includes
`WorkOrderStep`-scoped AuditLog entries alongside `WorkOrder`-scoped entries, labeled with
the process name. The repair's `StepStateChanged` entry for step 542 is now visible in the
detail panel.

**Note on unaudited system-derived transitions:** `deriveReadyAfterCompletion` and
`recomputeAssemblyFirstStepReadiness` write state changes without AuditLog entries — by
design (see `lib/work-orders/step-completion.ts` comment, step 6). This made the original
vacuous-truth promotion untraceable in the audit trail, since the Ready transition was
system-derived at Open time and left no AuditLog record. The new guard prevents the
situation from recurring, but does not backfill audit history for prior promotions.


**Schema comment stripping incident (fc3acc0, 2026-12-04):** `fc3acc0` rewrote `prisma/schema.prisma` with a full-file `Write` to add one `/// UNUSED` annotation, silently dropping ~105 doc comments that weren't in the context window. Carried to `main` by the two-day squash (`155e87e`). Restored in `b50d4b4` from pre-squash baseline `02bd54d`. Guardrails: `CLAUDE.md` Edit-not-Write rule + `gate_schema_comments` pre-commit hook (blocks staged drops below HEAD `//` count unless `SCHEMA_COMMENT_DROP_OK=1`). **Lesson:** Hooks enforce; docs advise.

---

## 2026-12-05 — Process-hygiene: stash bypass + squash subject mislabeling

- **[PROCESS] f4a8bbe gate bypass via stash — second near-miss in two cycles; guard added** — During prep for the f4a8bbe feat(operations-view) squash, work was not committed on the feature branch before prep was run. When prep stopped on the dirty tree, the work was stashed to get past it; prep's tsc/test gate therefore ran against the OLD (pre-work) tree, not the work being merged. The work went directly into the squash without an independent committed check. This is the second near-miss in two cycles. Gate 0 added to `pre_commit_dispatch.sh`: blocks `git stash` with message "Commit on the feature branch instead; prep requires committed work." Override: `GIT_STASH_OK=1`. CLAUDE.md merge section updated with the same rule.

- **[PROCESS] 1bd53cc squash subject claims "DB-level batch tests" — none were added** — The squash commit subject for the batching ordering fix (`fix(batching): link batchId before Open transition; DB-level batch tests`) claims DB-level batch tests were added. None were — no integration harness exists for confirmDraft; the class of test was deferred per Rev 1 pragmatic testing approach and recorded in TESTS_BACKLOG.md. The commit body explains the deferral but the subject line overstates what landed. Commit subjects must describe what was actually committed, not what was proposed.

## 2026-12-05 — Weld + Assembly batch cascade gap

- **[BUG] startWeld / completeWeld assumed standalone-only** — Both functions were written with an explicit "Weld WOs are always standalone — no batch behavior" comment and no batch cascade code. When a WELD-routing part's WOs are batched (spec-allowed), Start/Complete actions only updated the clicked member's step, leaving other batch members in the wrong state. Fixed by mirroring the Machining batch cascade pattern. — Fixed-this-session

- **[BUG] startAssembly / completeAssembly / updateAssemblySubStatus assumed standalone-only** — Same gap: "Assembly WOs are always standalone — no batch behavior." Fix mirrors Machining pattern. — Fixed-this-session

- **[BUG] recomputeAssemblyFirstStepReadiness was per-WO, not batch-aware** — When an Assembly WO in a batch had all its children complete, that single member's first step could flip to Ready while its batch siblings remained Waiting. This created inconsistent step states within the batch, violating the batch invariant. Fixed by evaluating all non-cancelled batch members together and applying allReady logic as a unit. — Fixed-this-session

## 2026-12-07 — Client bundle importing server code

- **[BUG] Client bundle broken since status-vocabulary commit** — `components/detail-panel/sections/panel-blocker.tsx` and `components/project-view/pinned-blockers.tsx` (both `"use client"`) imported `formatBlockerStatus` from `lib/blockers/service.ts`, which imports `lib/db/client` → `@prisma/adapter-pg` → `pg` → `dns`. The `dns` module is not available in browser/Edge runtimes, crashing dev builds and Vercel deployments. TypeScript type-checking and the test suite both run in Node and cannot see this boundary violation. Fix: extracted `BlockerStatus`, `deriveBlockerStatus`, and `formatBlockerStatus` into `lib/blockers/status.ts` (no server imports); `service.ts` re-exports from there; client components now import from `status.ts`. Full grep of `components/` and `app/` (non-api) confirmed no other server lib imports from client context. — Fixed-this-session

- **[PROCESS] tsc/tests cannot enforce client/server boundary** — The Next.js client/server boundary is a runtime constraint, not a TypeScript type constraint. Static analysis and unit tests both run in Node and will pass even when a client component imports a server-only module. The only reliable enforcement is `import "server-only"` in `lib/db/client.ts` (now added), which makes Next.js's bundler throw at build time if a client bundle reaches it. `prep` now runs `NEXT_DIST_DIR=.next-verify npm run build` to catch these violations before merge. — Fixed-this-session

## 2026-12-07 — server-only broke prisma/seed.ts; prep didn't mirror Vercel build sequence

- **[BUG] `import "server-only"` in lib/db/client.ts broke prisma/seed.ts** — The `server-only` package throws unconditionally outside Next.js's bundler. `npx prisma db seed` runs `prisma/seed.ts` directly via `tsx`; it imported `lib/db/client`, which now carries the guard. Vercel runs `prisma db seed` as part of its pre-deployment build, so deployments failed at the seed step. Fix: extracted the PrismaClient factory into `lib/db/create-client.ts` (no server-only); `lib/db/client.ts` keeps the guard and uses the factory for its singleton; `prisma/seed.ts` and all tracked non-Next scripts use `createPrismaClient()` directly. — Fixed-this-session

- **[PROCESS] prep didn't mirror Vercel's migrate → seed → build sequence** — The previous prep only ran tsc + tests + build; it did not seed, so the seed failure would not have been caught before merge. Added `npm run test:db:prepare` (migrate deploy + seed against test DB) as Step 3b before the verification build. — Fixed-this-session

