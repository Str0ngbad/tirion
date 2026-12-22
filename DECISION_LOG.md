# DECISION_LOG.md

Raw capture of significant design decisions for portfolio use. Dry, receipted
source material — not a polished artifact. Appended at each lens-close. The
portfolio document is built from this retrospectively.

---

## Entry 1 — Production Batch as a first-class entity across all cross-cutting concerns

**Decision:** A Production Batch is a first-class entity; operations on it are batch-scoped for audit, cascade, and permission — not treated as a derived view over its members.

**Reasoning:** The rejected alternative was treating the batch as a grouping that member operations act through — dissolving the unit of action into the member WO loop (writing per-member audit entries, cascading to one representative member). Chosen because members are not independently actionable while batched, so batch-level actions must be batch-scoped; AND because member WO identity must survive a future split so post-split history recovery is possible via the audit breadcrumb chain. The per-member audit approach was not just wrong at first build — it was discovered in production code (`setVendorOverride`, `updateSubStatus`) where the member-loop pattern had been applied twice independently, signaling a systemic misunderstanding that warranted a stated principle.

**Receipt:**
- `0bfa2d1` — `feat(batching): add Phase 5 batching lens backend` — first introduction of ProductionBatch as a tracked entity with its own audit actions
- `d87bb21` — `fix(purchasing): batch audit-model fix — scope, cascade, and Part audit wiring` — corrected setVendorOverride (per-member → single batch-scoped audit) and updateSubStatus (zero batch awareness → all-member cascade + batch-scoped audit); also fixed entityType "Batch" → "ProductionBatch" bug that had silently emptied the batch audit trail since initial write
- `809ccef` — `docs(spec): add Universal Rule 6 — operation scope follows the operated-on entity` — locked the principle in spec alongside Object 3 "Batch Operation Scope"
- `spec/state_model.md` §"Object 3 — Production Batch" / "Batch Operation Scope" — authoritative statement; Hard Rule 27

---

## Entry 2 — Operation scope follows the operated-on entity (generalized principle)

**Decision:** Universal Rule 6 — an operation's audit, cascade, and permission are scoped to the entity the action is performed on, not the sub-entities where its effects are stored.

**Reasoning:** The rejected alternative was scoping audit and cascade to where effects land — following the member write loop in service code rather than the conceptual actor. Generalized into a universal rule after the same member-scoping mistake appeared independently in `setVendorOverride` and `updateSubStatus`; two independent occurrences confirmed it was a systemic pattern requiring a stated architectural principle, not another point fix. The principle applies beyond batches: any operation on any composite entity that cascades writes to sub-entities follows the same scoping rule.

**Receipt:**
- `8df2537` — `fix(purchasing): batch vendor override cascade — write all members, delete uniform read rule` — earlier vendor override cascade fix (Part 1 of the pattern being surfaced)
- `d87bb21` — `fix(purchasing): batch audit-model fix — scope, cascade, and Part audit wiring` — substatus and audit scope violations; the two concurrent violations that motivated the generalization
- `809ccef` — `docs(spec): add Universal Rule 6 — operation scope follows the operated-on entity` — added Universal Rule 6 to `state_model.md`, cross-referenced in `terminology_lock.md` and `BUILD_ROADMAP.md`
- `spec/state_model.md` Hard Rule 26 and Universal Rule 6 / "Batch Operation Scope"

---

## Entry 3 — Identity vs. display separation (workOrderId, not topLevelRef)

**Decision:** Entity identity always comes from the unique key (`workOrderId` / `batchId`); `topLevelRef` is a display projection only and is never used as an identifier.

**Reasoning:** The rejected alternative was using `topLevelRef` ("WO-{projectNumber}.{topLevelIndex}") as the row/entity key. `topLevelRef` identifies the top-level BOM ancestor, not the individual WO — non-unique across siblings, and null-broken for child WOs (renders "{project}.??"). When used as `rowId`, this caused selection fan-out (checking one card toggled siblings), wrong-panel-opens (opening any sibling opened the first match in `filteredRows`), and display corruption in batch member lists. The same conflation recurred in three render paths, each fixed by routing identity through `workOrderId`; structural rename of remaining sites is tracked as post-build hardening.

**Receipt:**
- `2c5649a` — `fix(purchasing): use workOrderId as rowId for standalone WO rows` — primary fix; commit message documents the full failure mode and establishes the rule: "topLevelRef remains in service for display only and must never be used for identity"
- `96e9642` — `fix(detail): batch member IDs, vendor button icon, empty BOM gap` — second recurrence: batch member list rendered WO-{topLevelIndex} producing "{project}.??" for child WOs; fixed to WO-{workOrderId}
- `35eaf04` — `docs(tests-backlog): track topLevelRef identity misuse as post-build hardening item` — documents remaining structural rename sites deferred to post-build; confirms recurrence pattern

---

## Entry 4 — Vendor override stored on members, not the batch (attribute lives where semantically meaningful)

**Decision:** A batch vendor override is stored on member WOs (cascaded atomically to all non-cancelled members), not on `ProductionBatch` — even though planned qty, priority, and due date live on the batch.

**Reasoning:** The triggering problem was that the vendor override lived on a single member of the batch — so it neither distributed to the other members nor reflected at the batch level. In reviewing the fix, moving the override to `ProductionBatch` was floated, since the batch is the operational entity and the natural home for a batch-level attribute. That option was rejected on operational grounds: the override needs to display at the batch level, but it also needs to survive on the individual WO after a future batch split — a split-off WO keeps the vendor it was sourced from. The batch-only option would lose the override on split. The resolution — store on the member WOs, cascade atomically to all members — satisfies both requirements: batch-level display (all members share the value) and split-survival (the value already lives on each WO). This is distinct from planned qty / priority / due date, which are batch aggregates meaningless for a lone split-off member and correctly live on the batch. General principle: an attribute lives at the level where it is semantically meaningful. The downstream WO Split phase was the cliff that made the requirement visible before it was built.

**Receipt:**
- `8df2537` — `fix(purchasing): batch vendor override cascade — write all members, delete uniform read rule` — establishes member-level storage with atomic cascade; adds `schema.prisma` comment on `WorkOrder.vendorOverrideId` explaining the level-of-meaning principle ("Contrast with plannedQuantity/priority/dueDate, which are batch aggregates with no meaningful per-member share and live on ProductionBatch accordingly")
- `dd2e6b0` — `feat(purchasing): add wo-level vendor override — schema, service, route, tests` — initial vendor override added to `WorkOrder`, not `ProductionBatch` (the placement decision made at schema introduction)
- `prisma/schema.prisma` — `WorkOrder.vendorOverrideId` field comment (lines ~225–228) — authoritative inline statement of the level-of-meaning principle

---

## Entry 5 — OD-1 partial decision: White Flag / Supply Order Exception in Project View is Rev 1

**Decision:** White Flag indicator and "Open Supply Order Exceptions" filter are confirmed in Rev 1 scope for Project View. Surfacing in Purchasing, Receiving, and Operations Lens is deferred to the Phase 9 close patch-back pass.

**Reasoning:** The backend (`setLineException`, `clearLineException`, `app/api/v1/receiving/lines/[id]/exception`) and terminology (`hasException` field, White Flag indicator, `terminology_lock.md` Cluster 9) are already built. Project View wiring is a UI-only task. The remaining lenses (Purchasing, Receiving, Operations) are grouped into the Phase 9 close patch-back pass that pushes all cross-cutting capabilities back into execution lenses at once — deferring them together avoids piecemeal wiring across the phase.

**Receipt:**
- `OPEN_DECISIONS.md` OD-1 partial-decision note added (2026-12-01, Phase 9 orientation)
- `spec/project_view_spec.md` — White Flag indicator and "Open Supply Order Exceptions" filter already present; no text change required
- Full surfacing to remaining lenses tracked in OD-1 remaining portion (Phase 9 close patch-back pass)


---

## Entry 6 — Local squash-merge via Claude Code; main-only Vercel builds; feature branches retained on origin

**Decision:** All branch merges are local squash-merges executed by Claude Code (never via the GitHub UI). Vercel builds `main` only (Preview deploys disabled via Ignored Build Step). Remote feature branches are retained after local deletion.

**Reasoning:**
- **GitHub-UI merges bypass per-commit hooks** (PostToolUse / Bash → `dispatch.sh`). Prior to this decision, a UI merge left `project_manifest.md` and `project_tracker.md` stale until a manual recovery commit (`17c03fb`). Requiring Claude Code as the merge executor ensures the hook chain fires for every squash commit.
- **Preview builds cannot run without a Preview database.** Vercel Preview builds were triggering on every pushed feature branch and failing — no Preview Neon branch exists. Disabling them via Ignored Build Step (owner decision 2026-12-01) eliminates the noise. `main` push → production deploy is the only Vercel path.
- **Remote branch retention.** Squash-merging rewrites history: the branch's individual commit hashes no longer appear in `main`'s log. DEVIATIONS.md and DECISION_LOG.md cite those hashes as receipts. Retaining remote branches keeps the hashes reachable on origin so the receipts remain resolvable.

**Receipt:**
- `handoff_brief_2026-12-01_phase9.md` gotchas 1–3 — surfaced the three problems (UI-merge hook bypass, Preview build failures, remote-branch-deletion risk)
- `17c03fb` — manual manifest regeneration commit, the concrete incident that proved the hook-bypass problem
- `SOP.md §3.8` — authoritative step-by-step procedure (added 2026-12-02)
- `CLAUDE.md "Branch Strategy"` — updated to point to SOP §3.8 and name Claude Code as the executor

---

## Entry 7 — Role enforcement deferred to Rev 2

**Decision:** Server-side role checks and the client-supplied `X-User-Role` header are removed from Rev 1. All endpoints are open to any `X-User-Id`. Role enforcement is deferred to Rev 2, where it will be built on real authentication. `X-User-Id` is kept for AuditLog attribution.

**Reasoning:** The existing enforcement was illusory — a client can send any role header without verification. The checks added maintenance overhead (every gated endpoint required a client-server role-claim contract) for zero real security benefit. ADR-008 stated role checks "are enforced server-side" but that claim was always contingent on trusted identity, which Rev 1 deliberately does not establish. ADR-016 supersedes that claim and removes the checks. When Rev 2 adds real authentication, role enforcement can be added with actual security guarantees.

**Receipt:**
- `docs/adr/ADR-016-role-enforcement-deferred-to-rev2.md` — full rationale and supersession notice
- `docs/adr/ADR-008-manual-user-selection.md` — status note added pointing to ADR-016
- `BUILD_ROADMAP.md §"Authentication and authorization"` — auth line updated to reference ADR-016
- Affected files: `lib/api/client.ts`, `app/api/v1/assembly/wos/[id]/flag/resolve/route.ts`, `app/api/v1/purchasing/wos/[id]/vendor/route.ts`, `components/detail-panel/sections/panel-definition-flags.tsx`, `components/detail-panel/sections/panel-process-section.tsx`


---

## Entry 8 — Anchor filters: BOM-preserving, default Pending (OD-7 resolved)

**Decision:** Anchor filters in Project View preserve BOM context (not flat exclusion). A row is visible when it matches the filter OR when any descendant matches; non-matching kept ancestors display `opacity-40` context dimming. Default filter on anchor selection is Pending (not None). Operations Lens keeps the flat (excluding) filter behavior.

**Reasoning (Blackening example):** When anchoring on Blacken with Pending filter, the owner wants to see all parts that still need Blackening — including top-level assemblies that parent those parts, so they can read the Machine pills (pre-steps) to know what still needs machining before each part can be blackened. A flat filter that showed only the Blacken-matched WOs would strip that BOM context. The management surface cannot answer "how close is this assembly to ready" without its parent rows visible. The None default was superseded because the useful anchor state is "in-flight at this step" (Pending), not "every row with this process regardless of state." Default Pending surfaces the most actionable subset immediately.

**Receipt:**
- `DEVIATIONS.md` 2026-12-04 entry "Anchor filters: BOM-preserving, default Pending"
- `lib/project-view/view-shaping.ts` — `AnchorFilter` type, BOM-preserving `shapeRows` stage
- `tests/view-shaping.test.ts` — 21 tests for filter membership and ancestor logic
- `spec/project_view_spec.md` Anchor View section — filter table, BOM-preserving rule, Ops Lens difference
- Dev data: BLACKEN+Pending → 24 match / 9 context / 135 hidden; MACHINE+Ready for Anchor → 17 / 14 / 137 (default view, Open WOs only)

---

## Entry 9 — Project View inline edits use process-agnostic PATCH endpoints (ADR-017)

**Decision:** Management-surface inline edits (priority, sub-status, vendor override) use
process-agnostic PATCH resource endpoints on `/api/v1/work-orders/` rather than
reusing per-lens action endpoints.

**Reasoning:** Lens-specific endpoints enforce lens-scoped state rules and are
addressed by process type, not step ID. The management surface is process-agnostic —
it identifies the step by `workOrderStepId` directly and validates against
the step's own processType. PATCH on the resource is semantically correct for
field updates with no additional business-rule pre-conditions beyond status gating.

**Receipt:**
- `docs/adr/ADR-017-management-surface-patch-endpoints.md`
- `app/api/v1/work-orders/[id]/route.ts` — priority + vendorOverrideId
- `app/api/v1/work-orders/[id]/steps/[stepId]/route.ts` — subStatusId + note
- `lib/work-orders/priority.ts`, `lib/work-orders/sub-status.ts`
- `spec/project_view_spec.md` Inline Edits section — endpoint table, batch toast spec

---

## Entry 10 — Batch-wide inline edits: toast only, no confirmation dialog

**Decision:** When a batch-wide inline edit (priority, sub-status, vendor override)
cascades to multiple work orders, the UI shows a toast ("Applied to batch <id> · <n> WOs")
but does NOT show a confirmation dialog before saving.

**Reasoning:** A batch is a unit — it cannot hold two different sub-statuses, two different
vendor overrides, or two independent priorities simultaneously. All members receive the same
value. Because a batch by definition moves as one, asking "are you sure this will update N WOs?"
adds friction without protecting anything: there is no meaningful choice to protect, and the
edit is immediately reversible by editing again. The toast provides visibility after the fact,
which is sufficient.

**Receipt:**
- `app/(project-view)/project-view/page.tsx` — `handlePriorityChange`, `handleVendorChange`, `handleSubStatusChange`
- `spec/project_view_spec.md` §Batch toast

---

---

## Entry 11 — Operations Lens design decisions (2026-12-05)

**Decisions:**

**a. Default Mode (filtering):** Priority threshold and Due Date window are user-set filters
whose default is None (no filtering). At pure default the lens shows every visible row; the
default sort (Blocked → Ready → Priority asc → Due Date asc) surfaces what needs attention.
Filters exist to narrow on demand (e.g., due this week). Prior spec described a default
"threshold + window" constraint — removed.

**b. Complete WO visibility:** Complete WOs remain in the lens until their project is Archived,
behind a "Show Complete" toggle, default off. The prior retention-window model was removed.
"Show All Complete" filter replaced by the toggle.

**c. Routing Grid:** Replaced forward-only/max-5-columns with the full routing path using the
Project View routing display (compact/expanded modes, `lib/routing/step-visual.ts`, consistent
with AF-6). Same routing component across both management surfaces.

**d. Grouping:** Group-by toggle added (Current Process | None), default Current Process.
Complete rows group under "Complete". Column sorts apply within groups when grouped, across
all rows when not.

**e. Side Panel / execution:** The Operations Lens is the manager's primary action surface.
Rev 1 grid edits: Priority, Sub-status, Vendor, and a current-step forward action dispatched
to the existing per-process services (same services the process lenses call). Purchase/Receive
steps link to their lenses (state driven by supply-order/receipt records). Distribution opens
the Distribution lens allocation flow. Corrective/backward moves and blockers via the state-edit
modal (Workstream 3). Prior spec said "does not provide execution controls" — corrected.

**f. Stale corrections:** Priority decimal (Decimal(6,1)), "In Progress" → Started, Sub-State
free text → sub-status dropdown + note, Planned Quantity → effectivePlanned, anchor_filter_spec
design note updated (Weld/Blacken/Paint/3D Print DO have execution lenses — built Phase 8;
Operations Lens is the manager surface, not a substitute lens).

**Reasoning:** The manager keeps state current for processes whose operators don't use the tool.
A filter-centric default-mode approach would hide data the manager needs at a glance. The sort
does the work of surfacing urgency; filters are on-demand narrowing tools. Complete WO retention
via archive (not a time window) is simpler and matches the existing project lifecycle model.

**Receipt:**
- `spec/operations_lens_spec.md` — full rewrite
- `spec/anchor_filter_spec.md` — Design Notes section updated
- `DECISION_LOG.md` — this entry
- `DEFERRED.md` — unified step-action endpoint entry

---

## Entry 12 — Demand Quantity column header abbreviated to "Qty" in management-view grids (2026-12-05)

**Decision:** The Demand Quantity column header displays as **"Qty"** in management-view grids (Project View, Operations Lens). The concept name "Demand Quantity" and all business rules are unchanged.

**Reasoning:** Management-view grids (Project View first, then Operations Lens) carry many columns. "Demand" (8 chars) and even "Demand Qty" (10 chars) consumed horizontal space without adding clarity in context — the column meaning is unambiguous from the numeric value and position. "Qty" (3 chars) is the established abbreviation and familiar to manufacturing users. The Project View rename was made during walkthrough review and confirmed by the owner; Operations Lens followed by the same owner decision.

**Receipt:**
- `spec/terminology_lock.md` §"Demand Quantity" — grid header display note added
- Project View `app/(project-view)/project-view/page.tsx` — column header "Demand" → "Qty"
- Operations Lens `app/(operations-view)/operations/page.tsx` — column header "Demand" → "Qty"



---

## Entry 13 — Assembly batch unit movement rule

**Decision:** When an Assembly WO is in a batch, the batch moves as a unit. The first step becomes Ready only when ALL non-cancelled batch members have all their non-cancelled child WOs Complete. If any member's children are incomplete, every member's first step stays (or reverts to) Waiting. Steps already in Started, Complete, Blocked, or Skipped are never touched by this evaluation.

**Reasoning:** The rejected alternative was per-WO readiness — allowing individual batch members to become Ready independently when their own children completed. This was rejected because it violates batch invariant: batch members must remain in consistent states so that a single Start/Complete action against any member ID fans out correctly to all. Per-WO readiness would create a split-state batch before any batch action was taken, breaking the cascade's representative-step validation assumption. The consistent-state invariant is more important than the marginal scheduling flexibility of per-WO readiness within a batch.

**Receipt:**
- Confirmed by owner 2026-12-05
- `lib/work-orders/step-completion.ts` — `recomputeAssemblyFirstStepReadiness` made batch-aware; now loads batch members and applies allReady logic across all of them

---

## Entry 14 — Priority belongs to Work Orders, not batches (2026-12-05)

**Decision:** `ProductionBatch.priority` is never written and must not be read. Batch priority is computed on-read as the minimum non-null priority among non-Cancelled member WOs (`deriveBatchPriority`). Same for `ProductionBatch.dueDate` — computed as earliest member `dueDate`. No batch-level override is defined.

**Reasoning:** When a WO is pulled out of a batch (rush order, split, re-shuffle), the remaining members must immediately fall back to their own priorities with no manual reset. A stored batch-level priority breaks this: it would require a cascade write on every member removal, and an override would be semantically ambiguous on a split (which fragment keeps it?). Sub-status, by contrast, is intentionally batch-uniform (it describes the physical batch state) and is a valid cascade write. Due date follows the same analysis as priority: the batch's deadline is the most urgent member deadline, which derives naturally.

**Receipt:**
- `lib/work-orders/priority.ts` — `deriveBatchPriority` already implemented; file header documents that `ProductionBatch.priority` is unused
- `lib/detail/batch-detail-service.ts` — fixed to derive priority and dueDate from members instead of reading stored columns
- `components/lens/priority-edit-cell.tsx` / `app/(operations-view)/operations/page.tsx` — batch-row priority cell made read-only; click opens member-list popover

---

## Entry 15 — Blocker resolution outcome state: user selects (2026-12-06)

**Decision:** When resolving a Cleared blocker, the resolving user selects the step's post-resolution state from valid options (Ready, Started). `preBlockerState` is pre-selected as the default. The spec's original language "restored to preBlockerState" implied automatic restoration; the actual intent is that the user confirms or overrides that default.

**Reasoning:** Pre-selection satisfies the common case (most blockages are cleared and the entity returns to the same state it was in). Giving the user the final choice handles the minority case where the manager wants the entity to start fresh at a different state (e.g., blocker interrupted a Started step, but on resolution the manager wants the operator to restart from Ready). Silent automatic restoration is not safe for all resolution scenarios.

**Receipt:**
- `spec/blocker_spec.md` §"1. Cleared" — wording updated to "set by the resolving user; preBlockerState is pre-selected"
- DECISION_LOG.md — this entry

---

## Entry 16 — Pending Resolution note is required (2026-12-06)

**Decision:** The note when transitioning an Open blocker to Pending Resolution is **required**, not optional.

**Reasoning:** Silent Pending Resolution transitions are as bad as silent blocker creation — they communicate active ownership without saying what the owner is investigating or who is responsible. The note is load-bearing operational communication, not a courtesy field.

**Receipt:**
- `spec/blocker_spec.md` §"Pending Resolution Transition" Required Inputs — "Note (optional)" corrected to "Note (required)"
- DECISION_LOG.md — this entry

---

## Entry 17 — Batch blocking at batch level; ProductionBatch.status UNUSED (2026-12-06)

**Decision:** When a batched WO is blocked, the blocker is raised at the batch level (entity = Batch, HR14 reaffirmed). `ProductionBatch.status` is UNUSED — a batch's effective status is derived on-read: Blocked if an open batch-level `Blocker` record exists, otherwise it follows the members' shared step state. The stored `status` column is never written or read in service code.

**Reasoning:** Storing a derived status invites write-path bugs (what triggers the status write?). The derivation is deterministic from the blocker table and WO step states, so storing it is redundant. Same analysis as `ProductionBatch.priority` and `dueDate` (Entry 14).

**Receipt:**
- `prisma/schema.prisma` — `ProductionBatch.status` annotated `/// UNUSED`
- DECISION_LOG.md — this entry

---

## Entry 18 — Routing Rollback clears CompletedQty, ScrapQty, and staging (2026-12-06)

**Decision:** When a Routing Rollback resets steps downstream of the blocked step back to Waiting: `completedQty`, `scrapQty`, and `stagedAt` are cleared (set to null) on each rolled-back step. The audit entry for the rollback records the cleared values in its payload.

**Reasoning:** A step reset to Waiting has not completed any work from the system's perspective. Preserving a stale `completedQty` would mean the step shows partial completion data before any new work has begun. Clearing these fields ensures the rollback produces a clean slate. The audit payload preserves the historical record of what was cleared without keeping it live on the step.

**Receipt:**
- DECISION_LOG.md — this entry
- Prompt 2+ implementation

---

## Entry 19 — WO Split conserves most recent completed step's CompletedQty (2026-12-06)

**Decision:** When a WO is split, the most recent completed step's `completedQty` is conserved on the **original** WO. The new WO created by the split starts with no completedQty on any step (steps begin at Waiting). Scrap from the original step is not transferred.

**Reasoning:** The original WO represents the work already done; its completedQty is a historical fact that must be preserved for audit and downstream accounting (Distribution, etc.). The new WO is a fresh unit of work representing the unfulfilled portion of demand; it starts clean so operators can record its production independently.

**Receipt:**
- DECISION_LOG.md — this entry
- Prompt 2+ implementation

---

## Entry 20 — OD-6 resolved: Batch Adjustment is the editing surface for active batches (2026-12-06)

**Decision:** OD-6 resolved. Active batch editing (member reshaping, WO reassignment) is handled via the **Batch Adjustment Workspace** — the resolver surface that is entered when a blocked batch needs structural changes. No separate "Batch Editor" surface is built in Rev 1. The "Open in Batch Editor" navigation link from Project View's Batch Context panel is deferred; the Batch Adjustment Workspace is the canonical surface for this use case.

**Reasoning:** The Batch Adjustment Workspace already handles the full member-reshaping workflow with its draft-and-confirm interaction model, validity gates, and audit trail. Building a second editing surface for the non-blocked case would duplicate that work. The workspace's "blocked batch" precondition is the guard that prevents unintentional reshaping of running batches — an intentional gate, not a limitation.

**Receipt:**
- `OPEN_DECISIONS.md` — OD-6 removed (graduated here)
- DECISION_LOG.md — this entry

---

## Entry 21 — Loss primitive definition; Blocker.note required (2026-12-06)

**Decision (Loss primitive):** A Loss primitive moves good units to scrap on a step: `completedQty` decreases by `lossQty`, `scrapQty` increases by the same amount (good + scrap conserved). It does not reopen the step. If `completedQty` falls below demand, the standard shortfall blocker fires; the manager resolves it (typically Rollback or Split). For batched WOs, units come off the **lead member** (consistent with DEVIATIONS 2c8b42d scrap-on-lead). Member shortfall is settled at resolution via Batch Adjustment. Audit: one `StepLoss` entry scoped to the operated-on entity per Universal Rule 6, with step, lossQty, before/after `completedQty` and `scrapQty`, and note; the shortfall blocker's system note references that audit entry.

**Decision (Blocker.note required):** `Blocker.note` is a required field at creation (no silent blockers). Schema migration adds `note String` (non-nullable) to `Blocker`. Owner-approved 2026-12-06. Migration and schema change land in Prompt 2.

**Reasoning (Blocker.note):** Consistent with the existing spec language "Note (required — no silent blockers)" in §"Required Inputs" under Blocker Creation. The field was missing from the schema despite the spec requiring it — this entry records the approval to add it.

**Receipt:**
- DECISION_LOG.md — this entry
- Prompt 2+ implementation (Loss service, Blocker.note migration)

---

## Entry 22 — OD-9 resolved: batch fan-out asserts member uniformity (assert-and-fail) (2026-12-06)

**Decision:** OD-9 resolved. `createBlocker` and `resolveCleared` assert, before any fan-out write, that every non-cancelled batch member has the same `stepIndex` and `state` as the triggering WO's target step. If they diverge, the operation throws `409 BATCH_MEMBERS_DIVERGED` listing the diverged member ids, their step index, and their step state. No writes are made.

**Reasoning:** Batch fan-out is predicated on all members being at the same routing position. Fanning out to members at different step indices or states would leave the batch in a physically incoherent state — some steps Blocked at index N, others still at an earlier step. The safe choice is to fail loudly before writing anything and let an operator diagnose the divergence. This matches the "never promote a Waiting member" rule the prompt stated. A diverged batch is an operator error (e.g. two separate block operations racing) and should not be silently healed by the system.

**Receipt:**
- DECISION_LOG.md — this entry
- `lib/errors/blocker-errors.ts` — `BatchMembersDivergedError`
- `lib/blockers/service.ts` — OD-9 assertion in `createBlocker` and `resolveCleared`
- `tests/integration/blocker-core.int.test.ts` — integration test for diverged batch

---

## Entry 23 — Shortfall model: hold step in Blocked with partial CompletedQty (2026-12-06)

> **Partly superseded by Entry 50 (2026-12-21):** for a batch, the held partial is recorded in `ProductionBatchStepRecord`, not on the lead member's step; member steps stay null while held. The standalone-WO model below is unchanged.

**Decision (Decision A, owner-approved):** A step completed below demand is **HELD** in Blocked state with partial `completedQty`/`scrapQty` recorded — it is NOT marked Complete; downstream stays Waiting. A shortfall blocker is created on the entity (WO or Batch); `preBlockerState` is the step's state before the attempt. `completedQty` = total passed forward (not a delta for prior partials). For batched WOs, quantities come off the lead member (index 0); a batch-level blocker is created (UR6: one audit entry, batch-scoped). `shortfallNote` is required when `completedQty < demand`; `shortfallCategory` defaults to Local. Receiving the `Short` intent follows the same model (note required, hold step).

**Reasoning:** Holding the step (vs. completing it) keeps the step and its downstream in a consistent Blocked/Waiting state — no premature completion signals propagate to Distribution, Return to Stock, or inventory. The partial qty on the step provides a historical record of what was produced. Requiring a note enforces accountability; silent shortfalls are operationally dangerous. The lead-member convention for batch quantity allocation is consistent with scrap-on-lead (Entry 21 / DEVIATIONS 2c8b42d).

**Receipt:**
- DECISION_LOG.md — this entry
- `lib/errors/blocker-errors.ts` — `ShortfallNoteRequiredError`
- `lib/blockers/service.ts` — `holdStepWithShortfall` primitive
- All lens services (machining, weld, assembly, 3d-print, blacken, distribution, receiving) — shortfall seams wired
- All lens pages — shortfall UI (amber warning, required note, category, "Hold with shortfall" button, "Previously recorded" section)

---

## Entry 24 — Child completion reversed: parent Assembly handling (2026-12-06)

**Decision:** When a child WO is rolled back or the reversing action (Rollback/Loss) invalidates a child's completion, the parent Assembly WO's first step readiness is re-evaluated. The outcome depends on the parent Assembly's current first-step state at the time the child is reversed:

- **First step Waiting:** `recomputeAssemblyFirstStepReadiness` runs and leaves it Waiting (no-op — invariant #6).
- **First step Ready → Waiting:** `recomputeAssemblyFirstStepReadiness` runs; it demotes the step from Ready → Waiting.
- **First step Started → auto-blocker:** The system creates a blocker on the parent (or its batch, per Entry 17) with a system note: `"Component WO {id} reversed by {action} (audit #{auditLogId}); assembly readiness invalidated."` If the parent is batched, this produces one batch-level blocker per Entry 17 and OD-9. If a Blocker is already open on the parent entity, a WO note is appended to the parent instead (silent — the in-progress assembly is now suspect but cannot receive a second blocker).
- **First step Blocked:** Already blocked — append a WO note to the parent (`"Component WO {id} reversed…"`) without touching the existing blocker.
- **First step Complete or WO status Complete:** Refuse the child action with `409 PARENT_ASSEMBLY_COMPLETE`. The assembly is finished; reversing a component is an operator error that requires human intervention.

**Reasoning:** The goal is to prevent the system from treating an assembly as "ready to start" (or in-progress) after a component has been un-completed. The Complete guard is strict because reversing a completed assembly requires a rollback of the assembly WO itself — not an implicit side effect of reversing a child.

**Receipt:**
- DECISION_LOG.md — this entry
- `lib/primitives/rollback.ts` — parent-assembly handling block
- `BUILD_ALIGNMENT` note below updated (invariant #6 owed item now landed)

---

## Entry 25 — Supply order handling on Rollback: soft-release of active allocations (2026-12-06)

**Decision:** When a Rollback re-opens the Purchase step (i.e., the target step is at or before the Purchase step):

- The WO's active `SupplyOrderLineAllocation`(s) are **soft-released**: `releasedAt`, `releasedByUserId`, and `releaseNote` are stamped. The `SupplyOrder` itself is **not modified** (it remains as truth about the vendor/order).
- Every query that reads allocations for active work (Purchasing Lens, Receiving Lens, WO rows, detail builders, supply-order panel) filters `releasedAt IS NULL` to skip released allocations.
- The WO detail panel shows released allocations under a "Released allocation history" section.
- The SO panel marks a line's allocation as released when `releasedAt` is set.

When a Rollback re-opens the Receive step (but not Purchase — target is between Purchase Complete and Receive Complete), the allocation is **kept** (the material was ordered and may arrive). Instead: the SO line's `receivedQty` is reduced by the WO's receipt quantity. `SupplyOrder.status` is **not written** — it is derived-on-read by the Receiving Lens (`deriveLineStatus`) and not persisted. `ReceiptReversalInconsistentError` (409) is thrown pre-write if `line.receivedQty < receiptQty`. The adjustment is recorded in the rollback audit entry's `newValue.lineAdjustments`. Rollbacks that re-open only later steps (steps after Receive) leave SO records untouched.

**Reasoning:** Soft-releasing on a Purchase re-open distances active WIP from a purchase order that is no longer being fulfilled by this WO, without destroying the historical link. The order happened; it's just no longer attributed to this WO's active work. Schema: `SupplyOrderLineAllocation.releasedAt DateTime? / releasedByUserId Int? / releaseNote String?`. New AuditAction: `AllocationReleased` (category `SupplyOrder`). `RoutingRollback` added to audit actions (category `WO`).

**Receipt:**
- DECISION_LOG.md — this entry
- `prisma/schema.prisma` — `releasedAt / releasedByUserId / releaseNote` on `SupplyOrderLineAllocation`
- `prisma/migrations/…` — migration SQL
- `prisma/seed.ts` — `RoutingRollback` and `AllocationReleased` AuditActions
- `lib/primitives/rollback.ts` — Purchase and Receive rollback paths
- All allocation read sites — `releasedAt: null` filter added

---

## Entry 26 — Loss always at WO's current step; Complete-WO blocking deferred to Phase 9 (2026-12-07)

**Decision (owner):** A shortfall created by Loss is always held at the WO's **current step** (the earliest non-Complete, non-Cancelled step), never the step the Loss is recorded on. Owner rationale: a part that has moved on wouldn't be visible in the earlier process's lens to block. Loss on Complete WOs (a problem discovered after all steps are done) is **deferred within Phase 9** — an edge case requiring a new code path. The edge case is designed with Complete-WO blocking in Prompt 7 (WS-9); `BUILD_ALIGNMENT` owed item states both.

**Receipt:**
- DECISION_LOG.md — this entry

---

## BUILD_ALIGNMENT — Specs owed before later WS3 prompts

Before WS3 Prompt 6 (Return to Stock detail): `return_to_stock_detail_spec.md` must be drafted.
Before WS3 Prompt 8 (Batch Adjustment Workspace): `batch_editor_spec.md` (covering the Batch Adjustment Workspace per OD-6 resolution above) must be drafted.

These are spec-first gates, not code blockers for Prompts 1–5.

**Invariant #6 owed item (from prior WS3 prompts):** `recomputeAssemblyFirstStepReadiness` wired into rollback paths — **LANDED in Prompt 5a** (`lib/primitives/rollback.ts`).


## Entry 27 — Loss accepts any batch member's stepId; resolved to lead (2026-12-07)

> **Partly superseded by Entry 50 (2026-12-21):** any member's stepId is still accepted, but a batch correction now reads its previous value from and writes to `ProductionBatchStepRecord`; the lead member's step is no longer written.

**Decision:** `recordLoss` accepts a `stepId` from ANY non-cancelled batch member, not only the lead. The step is resolved to the lead member's (lowest `workOrderId`) step at the same `stepIndex`, and the quantity write lands on the lead per Entry 21 (scrap-on-lead). Prior code rejected non-lead stepIds; the new code resolves them. OD-9 member uniformity (same `stepIndex` + `state`) is asserted at the start of batch processing, before any validation or write, whether or not a shortfall follows — covering the case where a non-shortfall loss was previously allowed to skip the uniformity check.

**Reasoning:** UI shows step IDs from whichever WO the user is looking at; requiring callers to pre-resolve to the lead couples the UI to internal batch representation. Resolution at the service layer is cleaner. The OD-9 assertion at start (not only inside `createBlockerInTx` on shortfall) ensures correctness for all batch losses, not just those that trigger a blocker.

**Receipt:**
- DECISION_LOG.md — this entry
- `lib/primitives/loss.ts` — batch stepId resolution + OD-9 at start

---

## Entry 28 — Return to Stock decisions (2026-12-07)

**Decision (owner):** Return to Stock applies only to Complete WOs (stock-fulfilled or produced). Stock increments by DEMAND in both cases (Distribution already routed any overage). Partial WIP is never returned to stock — partway-done work is Cancelled (owner: tracking partial part states not worth it; a deprioritised project can model it if ever needed). WO reopens to Open (first step Ready). Returning an Assembly reopens its descendants: stock-fulfilled → cascade reverse; produced → components physically inside the returned assembly, so descendant stock untouched. Optional "Cancel after returning" cancels the WO/reopened subtree bottom-up in the same transaction. Use cases: cancelled orders/project changes (WO then cancelled/replaced) and reallocation to a more urgent project (original WO stays as real demand).

**Receipt:**
- DECISION_LOG.md — this entry
- `spec/return_to_stock_detail_spec.md` (pending, before WS3 Prompt 6b)

---

## Entry 29 — Cancel batch dissolution blocker re-scope (2026-12-07)

**Decision (consultant, owner-vetoable):** When a Cancel drops a batch to one member and the batch dissolves, any open Batch blocker is re-scoped to the remaining WO: `entityType` changes from `Batch` to `WorkOrder`, `entityId` changes to the surviving WO's `workOrderId`. This is audited as a blocker re-scope event in the same transaction as the Cancel.

**Reasoning:** A Batch blocker on a dissolved batch is an orphan — it references a dissolved entity and blocks no production row. Re-scoping to the survivor preserves the operational stop without creating a dangling record.

**Receipt:**
- DECISION_LOG.md — this entry
- `lib/primitives/cancel.ts` — batch dissolution + blocker re-scope logic

---
## Entry 31 — Return-to-Stock batched WO removes from batch per Entry 29 dissolution rules (2026-12-07)

**Decision (consultant, owner-vetoable):** Returning a batched Complete WO to stock removes it from its batch before reopening or cancelling. Dissolution rules (Entry 29) apply: if the batch drops to exactly one remaining member, the batch dissolves and any open Batch blocker is re-scoped to the surviving WO. The return-to-stock audit entry is WO-scoped (UR6); the BatchDissolved audit entry is ProductionBatch-scoped.

**Receipt:**
- DECISION_LOG.md — this entry
- `lib/primitives/return-to-stock.ts` — batch removal + dissolution logic

---

## Entry 32 — Skip-and-Fulfill Assembly cascades forward (not un-Skip) (2026-12-07)

**Decision (consultant, owner-vetoable):** Skip-and-Fulfill on an Assembly cascade-skips non-Complete descendants to Complete (all steps → Skipped, WO → Complete). The spec wording "un-Skip … Open" in `project_view_spec.md` for the Skip-and-Fulfill path is a copy error — the correct behavior is a cascade-SKIP forward (identical to the Stock Fulfillment cascade). Cascade-un-Skip (Skipped → Waiting, WO → Open) is the Return-to-Stock cascade reverse path.

**Receipt:**
- DECISION_LOG.md — this entry
- `lib/primitives/skip-and-fulfill.ts` — cascade-skip forward on Assembly
- `spec/project_view_spec.md` — wording corrected

---

## Entry 30 — Batch demand derived on read, not from stored totalQuantity (2026-12-07)

**Decision (consultant, consistent with Entry 17 / batch priority pattern):** `ProductionBatch.totalQuantity` is authoritative-stored (batching service writes it on membership changes), but it is NOT used as demand by primitives. Demand is derived on-read via `deriveBatchDemand` (sum of non-Cancelled member quantities), making demand computation immune to stale `totalQuantity` when a member is cancelled without decrementing the stored column.

**Reasoning:** The cancel primitive (Entry 29) does not update `totalQuantity`. Rather than adding a decrement there (and in every future membership-removal path), we move demand to derived-on-read — the same pattern used for `priority` and `dueDate` (Entry 17). `totalQuantity` stays in the schema and is still written by the batching service (for planned-quantity comparisons and headroom logic); it is marked UNUSED for demand purposes in schema.prisma.

**Receipt:**
- DECISION_LOG.md — this entry
- `lib/work-orders/priority.ts` — `deriveBatchDemand` function
- `lib/primitives/loss.ts` — switched from `wo.batch!.totalQuantity` to `deriveBatchDemand(batchMembers)`
- `prisma/schema.prisma` — UNUSED doc comment on `totalQuantity`

---

## Entry 33 — Blockers on the held unit of work; Complete WO is Rolled Back, not Blocked (2026-12-08)

**Decision (owner, 2026-12-08):** Blockers go on the unit of work the person is holding. The reporter need not know the causing step. Cascading the fix (e.g., Pending on the Assembly blocker + Rollback of a leaf WO) is a manager action. No WO-level (stepless) blocker in Rev 1. A problem on a Complete WO is handled by Rollback directly — a blocker on a complete top-level item is not operationally meaningful. WS-9 (Loss on Complete WOs) is superseded by this: a Complete WO is rolled back first, then corrected. Assembly Split stays excluded (WS-8, owner reaffirmed); component problems are blocked on the Assembly and the manager fixes the children.

**BUILD_ALIGNMENT close:** Closes the "Loss on Complete WOs" owed item and the "problem after completion" edge case per this entry.

**Receipt:**
- DECISION_LOG.md — this entry
- `lib/primitives/correct-quantity.ts` — USE_ROLLBACK_FOR_COMPLETE_WO error replaces deferred LossOnCompleteWOError

---

## Entry 34 — Loss superseded by Correct Completed Qty (bidirectional correction) (2026-12-08)

**Decision (owner, 2026-12-08):** Loss is superseded by Correct Completed Qty — bidirectional; supersedes Entries 21/26 naming. StepLoss audit action is retired; CompletedQtyCorrected is the new action. Lead-member convention for batches (Entry 21/27) is unchanged. A correction below demand holds at the current step (Entry 26 behavior preserved). Owner call: correction takes TOTAL good + TOTAL scrap (pre-filled); Shortage defaults the difference to scrap (editable; remainder = never existed, e.g. miscount).

**Receipt:**
- DECISION_LOG.md — this entry
- `lib/primitives/correct-quantity.ts` — renamed from loss.ts; bidirectional semantics
- `prisma/seed.ts` — CompletedQtyCorrected audit action added; StepLoss retired

---

## Entry 35 — Shortage recorded in Block dialog by the person holding the work (2026-12-08)

**Decision (owner, 2026-12-08):** Shortage is recorded in the Block dialog by the person holding the work, for the blocked WO's own parts. Component shortages on an Assembly are a note; the manager cascades. One transaction: correct the most-recent completed step AND create the blocker on the current step (Escalated category default). One blocker, not two. Audit cites both.

**Receipt:**
- DECISION_LOG.md — this entry
- `components/lens/block-dialog.tsx` — optional Shortage section
- `lib/primitives/correct-quantity.ts` — internals shared with shortage path

---

## Entry 36 — WO Split deferred; Rev 1 uses a modal (2026-12-08)

**Decision (owner, 2026-12-08):** WO Split Draft View Mode (grid draft rows) is deferred for scope; Rev 1 uses a modal. Owner prefers the Draft View mode; deferred explicitly.

**Receipt:**
- DECISION_LOG.md — this entry
- `BUILD_ALIGNMENT.md` — deferred item recorded

---

## Entry 37 — WO Split manager-chosen start step supersedes WS-10 (2026-12-08)

**Decision (owner, 2026-12-08):** WO Split allows the manager to choose any step as the start step for the new WO. Steps before the chosen start step on the new WO are set to Skipped (inferred), each with an auto-note identifying the split source. This supersedes WS-10 in `spec/wo_split_spec.md`, which said the first step should always be Ready and all others Waiting.

**Reasoning:** Useful when the original WO has already completed early steps (e.g. WELD done), and the new WO should begin at a later step (e.g. MACHINE) rather than re-doing completed work. The "inferred skip" audit trail preserves visibility into what was not performed. Without this capability, the manager would need to manually skip each prior step after the split, with no audit link to the split event.

**Receipt:**
- DECISION_LOG.md — this entry
- `DEVIATIONS.md` — 2026-12-08 entry for manager-chosen start step
- `spec/wo_split_spec.md` — WS-10 amended, new WS-10a/b added
- `lib/primitives/split.ts` — `startStepId` parameter; inferred-skip loop

**Addendum (2026-12-08):** WO Split resolves a Blocker **only** when explicitly
invoked as a Blocker resolution (i.e., the caller passes `resolvesBlockerId`
identifying the specific open Blocker to resolve). A plain split from the
Primitives section with no `resolvesBlockerId` never touches any Blocker on the
WO, even if one is open. When `resolvesBlockerId` is set:
- If the held step recorded a partial (`completedQty` non-null): step is promoted
  to Ready then `completeStepAndAdvance` is called — original may become Complete
  if it was the last step.
- If no partial (`completedQty` null): step is restored to `preBlockerState`.
- Blocker resolved with `resolutionType = WOSplit` via shared `resolveBlockerRecordInTx`.

Receipt (addendum):
- `lib/primitives/split.ts` — `resolvesBlockerId?: number` on `SplitWorkOrderInput`; §8f rewrite
- `lib/blockers/service.ts` — extracted `resolveBlockerRecordInTx` shared primitive
- `lib/errors/split-errors.ts` — `SplitBlockerMismatchError` (409)
- `app/api/v1/work-orders/[id]/split/route.ts` — optional `resolvesBlockerId` field
- `spec/wo_split_spec.md` — Blocker Auto-Resolution section rewritten; WS-4/WS-5 superseded
- `components/detail-panel/sections/split-dialog.tsx` — SplitDialog component
- `components/detail-panel/sections/panel-primitives.tsx` — eligibility-gated Split button
- `components/detail-panel/sections/panel-blocker.tsx` — WO Split wired in ResolveDialog

---

## Entry 38 — Batch Editor: one workspace, two entry points; supersedes Entry 20's blocked-batch gate (2026-12-08/12)

**Decision (owner, 2026-12-08/12):** The Batch Adjustment Workspace and the Batch Editor are one workspace (`spec/batch_editor_spec.md`) with two entries: batch detail panel → Primitives → **Edit Batch** (no blocker required) and Blocker → Resolve → **Batch Adjustment**. Manager/Admin only; batch must be Open or Blocked and pass the OD-9 uniform-state assert. Supersedes Entry 20, which made the blocked-batch precondition the only way in.

**Reasoning:** Reshaping is needed when urgency, production or material calculus changes — not only after someone raises a blocker. When the person with the information is also the decider (e.g., a manager taking a vendor call), forcing a blocker first is ceremony. The blocker path stays for the case where someone else surfaced the problem and management decides the response.

**Receipt:**
- `spec/batch_editor_spec.md` — § Entry Points, BE-1
- `spec/blocker_spec.md` — § Batch Adjustment Workspace reduced to a pointer
- `OPEN_DECISIONS.md` — OD-6 graduated

---

## Entry 39 — Removed WO stage: default to batch's current state, with override (2026-12-08/12)

**Decision (owner, 2026-12-08/12):** A WO removed from a batch defaults to the batch's current state (members already carry their own step records). The manager may override: a later step makes the intervening steps Skipped (inferred), one `InferredStepSkip` each, note "Not performed on this WO — removed from Batch {id} at {step}"; an earlier step is applied as a Routing Rollback on that WO.

**Reasoning:** The default keeps real history and needs no decision for the common case. Overrides reuse existing mechanics (Entry 37 inferred skips; Rollback primitive incl. Entry 25 allocation soft-release) so no new step-state semantics are introduced, and routing history is never falsified — replacing the prior "administratively treated as complete" wording.

**Receipt:**
- `spec/batch_editor_spec.md` — § Stage of a Removed WO, BE-3
- `spec/blocker_spec.md` — inferred-skip wording

---

## Entry 40 — Shortage allocation: exact sum, most-urgent-first default (2026-12-08/12)

**Decision (owner, 2026-12-08/12):** When the held step's recorded good quantity is below batch demand, draft allocations to members must sum **exactly** to the recorded good quantity. Default fills the most urgent member completely first — lowest priority number, then earliest due date, then lowest workOrderId — remainder to the next. The manager may edit; over-allocation to one member is allowed (Distribution overage handling).

**Reasoning:** Physical parts cannot disappear in a draft, so exact-sum is the only honest invariant. Most-urgent-first matches why reshaping usually happens (fast-tracking) and is deterministic.

**Receipt:**
- `spec/batch_editor_spec.md` — § Shortage: Allocating Good Quantity, BE-4
- Builds on Entry 23 (shortfall model A)

---

## Entry 41 — Short-member options include staying short and blocked (2026-12-08/12)

**Decision (owner, 2026-12-08/12):** A member allocated below demand may (a) split its shortfall off as a new WO, (b) be removed carrying its partial and the blocker, or (c) stay in the batch short and blocked — the manager prefers to wait (more material, a machine repair). A source batch with any short remaining member stays held under its blocker; nothing advances until resolved.

**Reasoning:** Splitting is not always the right response; sometimes the shortfall will be made up on the same unit of work. Forcing a split or removal would create WOs the manager does not want.

**Receipt:**
- `spec/batch_editor_spec.md` — § Shortage, BE-5

---

## Entry 42 — Blockers never fall off automatically; rescoped to removed members (2026-12-12)

**Decision (owner, 2026-12-12):** A blocker stays on the source batch and follows every removed member. Each removed member gets its own blocker via `createBlockerInTx` carrying the original's category, note (with reference to the original blocker ID) and Pending Resolution status (`BlockerRescoped`). Each unit's blocker is resolved only by explicit manager action (`resolutionType = BatchAdjustment`). From the Primitives entry, any resulting unit may be marked as needing a decision (new blocker).

**Reasoning:** Blockers both surface a disruption and escalate for a decision. Making the decision does not necessarily end the disruption, and the system cannot tell which continuing portion is satisfied — that is the manager's call. Supersedes the 2026-12-08 draft in which blockers could fall off on commit.

**Receipt:**
- `spec/batch_editor_spec.md` — § Blockers, BE-10

---

## Entry 43 — SO allocation soft-release when Purchase/Receive is skipped (2026-12-08/12)

**Decision (owner, 2026-12-08/12):** When a WO's Purchase/Receive steps become Skipped (stage override, join, or inference) while it holds an allocation on a not-fully-received supply order line, the allocation is soft-released (`releasedAt`, `releasedByUserId`, `releaseNote`) — the Entry 25 mechanism. Supply order line quantity is unchanged.

**Reasoning:** Otherwise Receiving would distribute incoming quantity to a WO that no longer needs it, shorting members that do. Reducing the order with the vendor is a Purchasing decision, not a side effect of reshaping.

**Receipt:**
- `spec/batch_editor_spec.md` — § Supply Order Allocations, BE-11

---

## Entry 44 — Planned quantity per unit; overage prefill stays on the source batch (2026-12-08/12)

**Decision (owner, 2026-12-08/12):** Planned is editable on every resulting unit, planned ≥ demand, no cross-unit conservation (consistent with WS-6). A removed WO is prefilled planned = its demand; the overage stays with the source batch (30/35, WO-A (10) leaves → batch 20/25, WO-A 10/10). Once work has started, planned never validates coverage.

**Reasoning:** No-conservation matches Split (WS-6). The spec states the prefill without rationale; inferred: the overage was planned for the batch's run, so it stays with the batch unless the manager moves it.

**Receipt:**
- `spec/batch_editor_spec.md` — § Planned Quantity, BE-9

---

## Entry 45 — Shared join rule and coverage table (2026-12-08/12)

**Decision (owner, 2026-12-08/12):** One join-eligibility function governs every addition of a WO to an existing Production Row — new work in the Batching Lens and WIP moves in the Batch Editor. A joiner must match host PartID, routing template, step index and step state; combined good quantity ≥ combined demand. Coverage source by host position: no purchasing → none needed (Case 1); Purchase/Receive, not Stock Cut → supply order line quantity, joiner gets its own `SupplyOrderLineAllocation` from unallocated quantity, refused if insufficient (Case 2); any step after Receive with recorded quantity → most recent completed step's good quantity (Case 2). New work joining mid-flight gets prior steps Skipped (inferred).

**Reasoning:** Two join paths with separate rules would drift. Using supply order line quantity for purchased parts gives a real count where `CompletedQty` alone did not (OD-5's headroom concern), and per-joiner allocation keeps Receiving distribution correct.

**Receipt:**
- `spec/batch_editor_spec.md` — § Join Rule, BE-7
- `spec/batching_lens_spec.md` — § Quantity Rules rewritten

---

## Entry 46 — Case 3 narrowed to Stock Cut with a Ready limit (2026-12-08/12)

**Decision (owner, 2026-12-08/12):** Case 3 (unverifiable coverage, manager confirms a prompt) applies only to Stock Cut parts (`ProcurementCategory.categoryCode = "PO"`) with no completed quantity recorded on any step after Receive and the first process step at most Ready. Stock Cut with first process step Started and no count recorded is not joinable until a count is recorded.

**Reasoning:** For non-Stock-Cut parts the supply order line now supplies a real count (Entry 45), so the unverifiable case shrinks to stock-cut material ordered or on hand but not yet cut. The spec gives no rationale for the Started limit; inferred: once cutting has begun without a count, the remaining material can no longer be judged by a prompt. Answers OD-5's re-derivation question.

**Receipt:**
- `spec/batch_editor_spec.md` — Join Rule table, BE-8
- `spec/batching_lens_spec.md` — Case 3
- `OPEN_DECISIONS.md` — OD-5 narrowed

---

## Entry 47 — Assembly batch scope in the Batch Editor (Rev 1) (2026-12-12)

**Decision (owner, 2026-12-12):** Assembly members may be removed or joined at the batch's current state only. Split shortfall and stage override are unavailable for Assembly members (Split excludes Assemblies, WS-8). A WO may not join a Started assembly batch (Workstream 4).

**Reasoning:** Assembly splits and stage moves carry child-WO implications deferred to Rev 2 (wo_split_spec Rev 2 Backlog). Joining a Started assembly batch would admit a member with unready components (Entry 13).

**Receipt:**
- `spec/batch_editor_spec.md` — § Assembly Batches, § Join Rule

---

## Entry 48 — Sheet Metal excluded from Case 3 (2026-12-16)

**Decision (owner, 2026-12-16):** Case 3 is Stock Cut only (`ProcurementCategory.categoryCode = "PO"`). Sheet Metal (`SM`) is ordered in countable units, so at Purchase/Receive it uses supply order line coverage like any other non-Stock-Cut part. Resolves the residual OD-5 question.

**Reasoning:** Sheet Metal's seed description ("stock cut or formed in-house") raised the question, but its ordered units are countable, so coverage can be verified from the supply order line; only Stock Cut lacks a count until cutting.

**Receipt:**
- `spec/batch_editor_spec.md` — BE-8
- `spec/batching_lens_spec.md` — § Quantity Rules; actionability filter; BL-12
- `OPEN_DECISIONS.md` — OD-5 graduated

---

## Entry 49 — Batch Definition Change Flags resolved from the batch detail panel (2026-12-16)

**Decision (owner, 2026-12-16):** Batch flags are resolved from the batch's detail panel Definition Flags section (`detail_panel_spec.md` § Pending Definition Changes) — Dismiss / Accept Change applied atomically to all members (BATCH-2). The Batch Editor does not resolve flags; its role is member removal so a member's flag can be resolved individually (BATCH-3, BATCH-6).

**Reasoning:** Flag resolution is a single atomic action on an existing entity, not a reshape, so it belongs where flags are already shown rather than in a draft workspace. Fills the gap left open in `batching_lens_spec.md` (batch flag resolution surface not defined by `batch_editor_spec.md`).

**Receipt:**
- `spec/batch_editor_spec.md` — § Dissolution and Flags
- `spec/definition_change_flag_spec.md`, `spec/batching_lens_spec.md`, `spec/detail_panel_spec.md`, `spec/terminology_lock.md` — repointed

---

## Entry 50 — Batch step counts persisted; Paint is countable (2026-12-21)

**Decision (owner, 2026-12-21):** A batch's actual step output is stored as state in `ProductionBatchStepRecord` (one row per batch step, current count, upserted; history in AuditLog). Member `WorkOrderStep.completedQty` stays demand attribution. Consultant decisions on the build: a batch shortfall partial lives only in the record (member steps stay null while held — supersedes Entry 23's lead-member partial); Correct Completed Qty on a batch reads "previous" from and writes to the record (supersedes Entry 27's lead-member write) — where a batch step has no record yet (Purchase, Receive, Paint, or a batch completed before records existed and not backfilled), "previous" is the sum of the members' credited completedQty and the correction creates the record; Distribution derives batch produced from the latest counted step before Distribution, so batch overage reaches stock; Purchase and Receive write no record.

> **Q1 superseded (feat/paint-count, 2026-12-22):** "Paint writes no record" no longer holds. Paint completion takes good and scrap counts through `StepQuantityDialog`, follows the shortfall hold path below demand (Entry 23), and a batch completion writes its `ProductionBatchStepRecord`. The no-record fallback for Correct Completed Qty now applies to Purchase, Receive, and batch steps completed before records existed.

**Paint (owner, 2026-12-21):** Paint work is countable — it applies to the same units as other processes and should get the same count confirmation as the other lenses. Not built in feat/batch-step-count: Paint writes no record yet, so "latest counted step" skips it. Owed next branch (BUILD_ALIGNMENT "Paint count confirmation").

**Reasoning:** The real batch count (e.g. 35 good for 30 demand) existed only in an audit entry's JSON, which is history, not state; readers (Distribution produced, held-partial display, corrections) were reading demand or a lead member's step. A single record with one reader module makes the count authoritative.

**Receipt:**
- `prisma/schema.prisma`, `spec/schema.md` — ProductionBatchStepRecord
- `lib/batching/step-count.ts` — the only read/write path
- `lib/paint/service.ts` — batch Paint completion writes the record (feat/paint-count)

---

## Entry 51 — Distribution rollback leaves overage in stock, detached (2026-12-21)

> **Cap superseded by Entry 52 (2026-12-22):** no count is capped or carried. The overage already sent is stored in `overageStockedQty` and subtracted on redistribute. Overage staying in stock, detached, is unchanged. "No amount sent to stock is stored as state" below no longer holds.

**Decision (owner, 2026-12-21):** Overage that `distribute()` sent to stock stays in stock when the Distribution step is rolled back; it is detached from the WO or batch, and `Part.stockCount` is not decremented. To prevent the same overage being counted into stock again on redistribute, Routing Rollback of a Complete Distribution step caps the latest counted step before Distribution at current demand: batch → `ProductionBatchStepRecord.goodQty = min(goodQty, batch demand)`; standalone → that step's `completedQty = min(completedQty, WO demand)`. The rollback's audit entry records the cap (`newValue.overageDetached`: step, count before/after, detached quantity, "N units of overage left in stock, detached from WO/batch"). Rolling back past Distribution to an earlier step is unchanged: batch records at and after the target are deleted and stock is untouched.

**Accepted trade-off:** If a Distribution was entered by mistake (wrong count), the overage it sent stays in stock and stock is overstated until someone corrects it with an audited stock count edit. No amount sent to stock is stored as state (it remains only in the DistributionCompleted audit payload), and no schema change was made.

**Reasoning:** Physically distributed parts are on the shelf; reversing the stock increment would require a stock-covers-it check that fails as soon as the overage is consumed. Capping the count keeps a redistribute from double counting without touching stock.

**Receipt:**
- `lib/primitives/rollback.ts` — cap and audit payload
- `lib/batching/step-count.ts` — `capLatestCountedBefore` (since removed)
- Supersedes the fix/batch-step-count-review R3 proposal (reverse the stock increase with a conditional decrement / 409).

### Entry 51 addendum — dissolution transfers all counts; cap on any Distribution reopen; audit states only recorded stock (consultant, 2026-12-21)

- **D2 — dissolution:** before a batch is deleted (Cancel, Return-to-Stock, Skip-and-Fulfill), EVERY `ProductionBatchStepRecord` is copied onto the surviving WO's step at the same index: `completedQty`/`scrapQty` = the record's `goodQty`/`scrapQty`, **uncapped**. Physical parts follow the surviving unit; any excess over its demand becomes overage at Distribution. This carries a held partial and a below-demand count left by Correct Qty on an earlier step. All transfers are recorded in the `BatchDissolved` entry (`batchCountsTransferred`). Replaces the held-step-only transfer.
- **D3 — cap trigger (superseded by F2, then Entry 52):** the cap applies whenever a rollback reopens a Complete Distribution step, whatever the target: the latest counted step that survives the rollback (`stepIndex <` target) is capped at current demand. Supersedes "rolling back past Distribution to an earlier step: unchanged" above. Records at and after the target are still deleted and stock is still untouched.
- **D1 — audit accuracy:** `overageDetached` states the amount actually sent to stock only where state records it — for a batch, the deleted Distribution record's `goodQty` − current batch demand. A standalone Distribution step records the WO's demand, not the produced quantity, so for a standalone WO the entry states only the cap (before/after count) and `stockSentAtDistribution` is null.
- **E1 — accepted interim limitation (consultant, 2026-12-21; resolved by F3):** on a routing with Paint between the last counted step and Distribution, a standalone WO's Distribution reads the Paint step, which holds the WO's demand. So a count transferred on dissolution (D2) or capped by D3 at an earlier step does not reach Distribution: an above-demand count's excess does not go to stock, and a below-demand count is hidden. Resolved by the next branch, Paint count confirmation (BUILD_ALIGNMENT close-gate list, "Paint count confirmation"). No change on this branch.
- **E2 — audit states stored facts only (supersedes D1; payload fields replaced by F2, then Entry 52):** `overageDetached` records `distributionRecordGoodQty` (the batch's deleted Distribution record goodQty; null for a standalone WO), `demandAtRollback`, `cappedStepIndex`, `countBefore`, `countAfter`, and a message describing the cap only. It states no amount sent to stock: the D1 formula (record − current demand) is wrong once batch membership changes after Distribution, and demand at Distribution time is not stored as state. `stockSentAtDistribution` is removed.
- **E3 — Distribution record skipped only on a Complete step (amends D2; narrowed 2026-12-21):** dissolution skips the batch's Distribution record only when the survivor's Distribution step is Complete; the survivor keeps its own value there, so a Complete standalone Distribution step keeps recording the WO's demand. In any other state the record is copied: Blocked (a held partial from a shortfall at Distribution), as R1 requires, so the partial survives and Correct Qty works on it; and Ready (a cleared hold whose record remains).

### Entry 51 addendum 2 — Distribution's own count comes first; the cap sits on Distribution (owner, 2026-12-21; built 2026-12-22, feat/paint-count)

> **Carried count superseded by Entry 52 (2026-12-22):** F2 is replaced. F1's produced-count rule stands, but Distribution's own count is now only a held or cleared partial, never carried. F3 stands. Both gaps under "Open" are closed.

- **F1 — produced count:** `distribute()`, the Distribution Lens and the detail panel use the latest recorded count at or before Distribution. Distribution's own count takes precedence, whether held, cleared, or carried by a rollback: the batch's Distribution record, or the standalone step's `completedQty`. Skipped steps are excluded. The rule is the same for standalone and batch. Previously only earlier steps were read, so a cleared hold (Machine 30, Distribution 24) distributed 30. A batch with no record still uses the sum of its members' counts. Shared function: `deriveProducedCount` in `lib/distribution/produced.ts`.
- **F2 — cap on Distribution only (supersedes the Entry 51 cap, D3, and E2's payload fields):** the old cap overwrote a standalone Receive count, which must match its supply order line (reviewer Medium on bf398c5). A rollback now never edits an earlier step. When the target is a Complete Distribution step, that step carries min(latest count before Distribution, demand). When the target is earlier, nothing is carried and the redone steps recount. `overageDetached` records `carriedCount`, `demandAtRollback`, `latestEarlierCount`, `latestEarlierStepIndex` and a message, and no amount sent to stock.
- **F3 — E1 resolved:** Paint now stores a real count, so counts copied on dissolution or entered at Paint reach Distribution on a Machine → Paint → Distribution routing.
- **Open — two gaps in F1/F2, found during the build (closed by Entry 52):**
  1. *Second rollback from Blocked.* After a rollback the carried count is the only thing preventing a double count. If the reopened Distribution step is then blocked and rolled back again as a Blocked step, the carried count is cleared as a partial, `distribute()` reads the earlier 35 again, and the overage goes to stock twice (reproduced: stock 10 instead of 5).
  2. *Correcting an earlier step.* A carried count hides a later Correct Completed Qty on an earlier step. With Distribution carrying 30, correcting Machine 35 → 28 creates a blocker, but clearing it and distributing completes the WO at 30 (reproduced). Correcting the Distribution step itself works.

**Receipt:**
- `lib/distribution/produced.ts`, `lib/distribution/service.ts`, `lib/primitives/rollback.ts`
- `lib/detail/batch-detail-service.ts`, `lib/detail/wo-detail-service.ts`
- `tests/integration/paint-count.int.test.ts`

---

## Entry 52 — Overage already sent to stock is stored on the WO/batch (2026-12-22)

**Decision (owner, 2026-12-22):** `WorkOrder` and `ProductionBatch` each store `overageStockedQty`: the cumulative overage `distribute()` has sent to stock for that WO or batch. This replaces the carried count (Entry 51 addendum 2, F2, and the "carried" case in F1) and the earlier cap on an upstream step (Entry 51, addendum D3).

- **Distribute:** to stock = max(0, produced − demand − `overageStockedQty`). The stock increase and the `overageStockedQty` increase happen in one transaction. Produced is still F1: the latest recorded count at or before Distribution, its own count first.
- **Rollback:** a reopened Distribution step is cleared like any other reopened step. No count is edited for overage purposes anywhere. Stock is untouched, and `overageStockedQty` is kept unless the target is Purchase or Receive (addendum G1). `overageDetached` in the audit entry states the current `overageStockedQty` and demand.
- **Dissolution:** the batch's `overageStockedQty` is added to the survivor WO's and recorded in `BatchDissolved` (`overageStockedQtyTransferred`).
- **Audit:** `DistributionCompleted.remainder` is the amount that distribution sent to stock; the entry also records the resulting `overageStockedQty`.
- **Backfill:** the migration sums past `DistributionCompleted.remainder` values per WO or batch. A dissolved batch's entries go to its survivor. It raises on an entry with no usable remainder, or on a non-zero remainder without exactly one owner.

**Reasoning:** The cap and the carried count both hid "already sent" inside a count, so clearing or correcting that count lost the information. Stored separately, it survives a second rollback (gap 1), and a later correction to an earlier step reaches Distribution (gap 2). An upward correction after distributing sends only the difference.

**Receipt:**
- `prisma/migrations/20261222180000_overage_stocked_qty`, `prisma/schema.prisma`, `spec/schema.md`, `spec/distribution_lens_spec.md`
- `lib/distribution/{produced,service}.ts`, `lib/primitives/rollback.ts`, `lib/batching/step-count.ts`
- `tests/integration/paint-count.int.test.ts`, `tests/integration/batch-step-count-review.int.test.ts`

### Entry 52 addendum — a fresh material run resets the stored overage; joining a batch moves it (owner, 2026-12-22)

- **G1 — fresh material run:** a rollback whose target is a Purchase or Receive step resets the WO's or batch's `overageStockedQty` to 0. The rollback audit entry records the prior value (`previousValue.overageStockedQty`) and the new 0. It applies even when an earlier rollback had already reopened Distribution. A rollback to any later step leaves the value unchanged. Stock is never decremented.
- **G2 — joining a batch (reviewer R2 on a8ebe5f):** when a WO with `overageStockedQty` > 0 joins or forms a batch, its value moves to the batch and the WO's becomes 0. The batch's `BatchCreated` or `WOAddedToOpenBatch` entry records each move (`overageStockedQtyMoved`). It is a move, not a copy, so a later dissolution returns the overage to the survivor once.

| Scenario | Rollback target | What prevents a wrong stock count | `overageStockedQty` |
|---|---|---|---|
| Rework (same parts) | A step after Receive, before Distribution | The redone step recounts; no memory is needed when the recount equals demand. If it still includes the overage (35 for 30), the stored amount gives +0. | Kept |
| Fresh run (new material) | Purchase or Receive | New parts are made, so new overage is real: 35 for 30 again sends +5 again. | Reset to 0 |
| Distribution-only redo | Distribution | Nothing is recounted, so the earlier 35 is read again; the stored amount prevents a double send. | Kept |

**Receipt:**
- `lib/primitives/rollback.ts`, `lib/batching/step-count.ts` (`moveOverageStockedToBatch`), `lib/batching/service.ts`
- `spec/schema.md`, `prisma/schema.prisma` (comments only), `tests/integration/paint-count.int.test.ts`
