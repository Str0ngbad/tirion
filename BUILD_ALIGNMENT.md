# BUILD_ALIGNMENT.md

Owed work from decisions made in spec/state-model reconciliation. Distinct from:
- FINDINGS_LOG.md — test-surfaced discoveries
- DEVIATIONS.md — spec-divergence records
- OPEN_DECISIONS.md — decisions deferred, not yet made

Each item names the decision that created it (provenance) so resolution = make the
artifact match the decision.

---

## Assembly invariant #6 reverse trigger — unwired (owed)

- **Owed:** `recomputeAssemblyFirstStepReadiness` implements the reverse direction (Ready→Waiting when a child's completion is reversed) but nothing calls it in Rev 1 — no rollback or Return-to-Stock path exists yet. When those land: (1) wire `recomputeAssemblyFirstStepReadiness` into the rollback/Return-to-Stock path, and (2) decide the Started/Blocked assembly case: a first step in progress or blocked when a child reversal fires means recompute must handle states beyond Ready/Waiting (currently it only reverts Ready→Waiting, and only when the step is already in one of those two states).
- **Locked invariant:** state_model.md invariant #6 (child reversal cascades up to parent Assembly first step).
- **Provenance:** fa02d8a + 0b54dd1 (assembly-aware readiness cascade). Note in `step-completion.ts` REVERSE TRIGGER NOTE comment.
- **Status:** Owed — trigger unwired; Rev 1 is safe because no rollback exists. Wire and decide the Started/Blocked case when rollback lands.

---

## Distribution lens — card-only view (intentional divergence from shared Card/Grid pattern)

- **Decision:** Distribution renders card view only; the Card/Grid view-mode switcher present on Machining and other lenses has been removed.
- **Provenance:** `distribution_lens_spec.md` defines "Grid Columns" as a data-column list (what fields to show), not a mandate for a table/grid view mode. The spec is view-agnostic. Card-only was chosen because the Distribution workflow is single-action-per-row (Distribute button) with an always-open side panel; a data-dense grid adds no value and the toggle adds visual noise.
- **Status:** Intentional; note here rather than DEVIATIONS.md because spec is silent, not contradicted.

---

## Build behind spec (code owed)

### Full recursive parent-ancestry chain in detail panel *(owed — Rev-1 interim)*

- **Owed:** Recursive WO ancestry fetch via a CTE in `lib/detail/wo-detail-service.ts`, updated `DistributionProcessData` type, and an updated breadcrumb component in `components/detail-panel/sections/panel-process-section.tsx`.
- **Decision:** One-level breadcrumb (immediate parent only) shipped for Rev 1 because `WorkOrder` exposes only a single `parentWO` relation; a full recursive chain requires a CTE or multiple round-trips — neither of which the detail service is structured to perform. This is a scope cut, not a permanent design choice.
- **Impact:** WOs at depth ≥ 3 show a truncated ancestry trail. Most Rev-1 WOs are depth 1 or 2, so the visible impact is minor.
- **Provenance:** DEVIATIONS.md "2026-11-29 — Distribution ancestry depth: one-level breadcrumb only." Status updated to Resolved-Interim; this entry is the owed-work tracker.

---

### CompletedQty wiring at Purchase and Receive completion *(resolved)*

- **Status:** RESOLVED
  - Purchase: `createSupplyOrder` writes `completedQty` — commit `76514d1`
  - Receive: `markReceived` Full/Overage branch writes `completedQty` via `completeStepAndAdvance` — commit `04697e1`
- **Decision:** CompletedQty is uniform across all steps, HR9 removed — state_model.md commits
  `750387d`, `e27090f`, `f277d7d`; terminology commit `bd0db4d`.

---

### distributedAt → stagedAt rename *(resolved)*

- **Status:** Done — migration `20260710000001_rename_distributed_to_staged`. All source, tests, and spec docs reconciled.

### State-edit modal is not built *(owed — WS3 Prompt 9)*

- **Spec:** `operations_lens_spec.md` ("handled via the state-edit modal") and BUILD_ROADMAP
  Phase 9 workstream 3 route corrective moves and blocker management through this modal.
- **Build:** no such modal exists yet. "Resolve…" on a Blocked step opens the detail panel at its
  Blocker section.
- **Spec text:** leave it as written; it describes the planned surface.
- **Provenance:** reviewer [Low] on a397a03; owner decision 2026-12-22.

### Definition-change flag resolution is not built *(owed)*

- **Spec:** `definition_change_flag_spec.md` § Resolution Workflows (Dismiss / Accept Change), from
  the detail panel; batch flags resolve atomically for all members (DECISION_LOG Entry 49).
- **Build:** `POST /api/v1/assembly/wos/{id}/dcf/{flagId}/resolve` is a 501 stub and the only
  resolve endpoint. The WO panel shows Dismiss / Accept Change only when the Assemble step is
  active, disabled with a hover reason. Other steps and the batch panel list flags without
  buttons. Cancelling a WO auto-dismisses its flags; nothing else resolves them.
- **Also missing:** Part, BOM, routing and MaterialSpec edits do not create flags yet. The only code that
  writes them is WO split, which copies open flags to the new WO.
- **Scope:** whether this is built in Rev 1 is open: OPEN_DECISIONS.md OD-11, due before Phase 9
  closes.
- **Owed (if built):** the resolve service and endpoint for WOs and batches, then enable the buttons in
  `panel-definition-flags.tsx`. The stub cites `DCF_SEAMS.md`, which does not exist; drop that
  reference when it is replaced.
- **Provenance:** reviewer R2 on 11be6bd; owner decision 2026-12-22.

---

## Doc behind decision (doc owed)

### Sub-status terminology correction

- **Owed:** `terminology_lock.md` Cluster 4 Sub-Status entry (~lines 312–318) says Rev 1 is free
  text with validated dropdown deferred to Rev 2. The validated `ProcessTypeSubStatus`
  dropdown IS Rev 1 (state model + seed). Correct the entry to match built reality.
- **Nature:** Doc misdescribes a built feature. Locked-doc edit when done — deviation-tracked
  at that time (not now).

---

### CompletedQty-reference sweep across lens specs

- **Owed (partial):** `receiving_lens_spec.md` portion **discharged** — the receiving spec fold
  (2026-07-10, commit dab2878) replaced the entire stale spec with a design grounded in the
  uniform CompletedQty rule. No residual stale language in receiving. The Cluster 6
  Receiving Sub-Status table was also corrected in the same cycle (commit 827545b).
- **Still owed:** Grep `purchasing_lens_spec.md` for residual "CompletedQty nullable at
  Purchase" language now retired by HR9 removal. Reconcile any found.
- **Nature:** Locked-doc edit when done — deviation-tracked at that time.

---

### Receiving detail panel — read-only reconciliation *(resolved)*

- **Status:** RESOLVED — 2026-11-28. `spec/receiving_lens_spec.md` "Detail Panel — Process-Specific Section" updated to the read-only 3-sub-group design; editable-control language ("workhorse; management's control point", editable Receipt state/ETA/Staged fields) replaced. Code (ReceivingContent rebuild) landed in the same cycle. OPEN_DECISIONS.md OD-4 added for panel editability in management views (Project View / Operations) — deferred to Phase 9 close.
- **Provenance:** 2026-11-28 receiving panel fold — owner-approved read-only decision.

---

## Receiving surface spec fold — RESOLVED (2026-07-10)

### receiving_lens_spec.md — full rewrite required

- **Status:** RESOLVED — landed 2026-07-10. Commits dab2878 (spec rewrite), dcb530f
  (state_model Exception reclassification), 827545b (terminology sub-status correction).
  `spec/receiving_lens_spec.md` now reflects the staged-gate/1:1/HR7-short design.
  See DEVIATIONS.md entries 2026-07-10 for full rationale.
- **Provenance:** 2026-07-09 session — receiving-surface design pass.

*(Session design notes retired — fold landed 2026-07-10. See spec/receiving_lens_spec.md and DEVIATIONS.md entries 2026-07-10.)*

---

## effectivePlanned — Project View and Operations Lens surfacing *(owed)*

- **Owed:** `effectivePlanned()` is now wired into all eight built execution lenses. The two remaining surfaces that show per-WO quantity — Project View WIP rows and the Operations Lens — are not yet built (deferred to Phase 9). When they land:
  - **Project View:** the Demand column shows `WorkOrder.quantity` (always, for all WOs — batched and standalone). The Planned column (hidden by default) shows `WorkOrder.plannedQuantity` for standalone WOs (blank when null); batched WOs show a blank Planned cell with hover text. `effectivePlanned()` is NOT surfaced on the Demand column in Project View — Demand is always raw demand, never planned. The detail panel continues to show effectivePlanned for all WOs.
  - **Operations Lens:** surface `effectivePlanned(wo, wo.batch)` wherever a production-row quantity is displayed, consistent with every other execution lens.
  - No schema or service work is needed for either surface — it is a UI-only wire-up.
- **Provenance:** feat/planned-per-wo (Phases A/B/C, squash 967dd2a, 2026-12-01); Project View column split clarified in DEVIATIONS.md 2026-12-01 (item 3). See `handoff_brief_2026-12-01_phase9.md` for full Phase 9 handoff context.
- **Status:** Owed — wire when Project View and Operations Lens land in Phase 9.

---

## Assembler Review Flag — Operations Lens surfacing deferred *(owed)*

- **Owed:** When an Assembly WO has an open `AssemblerReviewFlag`, the Operations Lens should surface an indicator on that row (consistent with the Assembly Lens "Review" red dot). This was scoped to Assembly Lens + Project View in Assembly Cycle 3 because the Operations Lens is not yet built.
- **Decision:** Operations Lens surfacing deferred to whenever that lens ships. The flag model and service are complete; the surfacing is a one-line indicator addition once the lens exists.
- **Provenance:** Assembly Cycle 3 scope decision — 2026-11-30.
- **Status:** Owed — wire when Operations Lens lands.

---

## Assembly Lens — indicator color/shape scheme

- Assembly indicators are Red=Blocker / Amber=Review / Yellow=DCF, extending spec §71's Red/Yellow enumeration. Amber is distinguished from Red by shape (Flag icon vs. AlertCircle) — shape distinction confirmed sufficient; no additional color was needed.
- **Provenance:** feat/assembly-lens presentation cycle — 2026-11-30.

---

## Detail panel — no WELD process section *(gap affecting Weld lens and Project View)*

- **Gap:** The detail panel's `SURFACE_PROCESS` map includes `weld: "WELD"` and the `PanelProcessSection` renders a process-specific block when `activeProcessCode` matches a built process type. However, no `WeldContent` component exists and `lib/detail/types.ts` has no `WELD` process data key — the process section silently renders nothing for Weld WOs.
- **Impact:** Weld lens detail panel shows routing/status/batch context but no Weld-specific data block. Project View management surface step-selection will navigate to a Weld step but show an empty process section.
- **Fix plan:** Phase 9 close patch-back pass — add `WeldProcessData` type, fetch weld step data in `wo-detail-service.ts`, and build a `WeldContent` component matching the spec's Weld process block. Same pattern as `MachineContent`, `AssemblyContent`, etc.
- **Status:** Owed — Phase 9 patch-back.

---

## Project page "Open in Project View" button *(owed — Cycle 2c)*

- **Owed:** The Projects list page (`/projects`) shows individual project cards. The design anticipates an "Open in Project View" button that navigates to `/project-view?projectId=<id>` (or equivalent URL param), opening Project View filtered to that single project.
- **Implementation needed:** Add `projectId` URL param support to the Project View page (filter `rawRows` by `projectId` before `shapeRows`; pre-hide all other projects in `shapingState.hiddenProjectIds`). Add the button on the Projects page once the param is wired.
- **Status:** Owed — Cycle 2c.
## Project View — "Open in Project View" Navigation

- **Status:** Done (Cycle 2c-1). The "Open in Project View" button on the
  Project detail page pushes `/project-view?project=<projectId>`, which
  isolates that project in the view.

---

## Project View — Pinned Blocker Area

- **Status:** Owed — Workstream 3.
- The design: blocked rows appear both in their BOM position (PV-22,
  already built) AND in a pinned notification area at the top of the view.
  The pinned area persists until the blocker is resolved. Dismissal
  (removing from the pinned area without resolving) is a future feature.

---

## Operations Lens (Workstream 2)

- **Status:** Grid and toolbar shipped (Phase 9, prompt 2). Remaining owed items below.
- Operations Lens must cover the use cases removed from Project View:
  status filters, flag filters, flat sort (by Priority, Due Date, Readiness
  Deficiency, etc.), and Search Filter mode. These belong in a lens that
  explicitly fragments and re-sorts WOs by operational dimension.
- **Blocked visuals unverified:** Blocked-first sort, red row treatment, and
  group blocked counts are implemented but unverified — no Blocked WOs exist
  in dev data until Workstream 3 wires the blocker creation flow. Verify after
  Workstream 3 ships.
- **Horizontal-space polish pass owed:** Remove column redundancies and narrow
  columns once filters and views settle. Owner will run this pass.

---

## Process Lens Default Sorts (Phase 9 close patch-back pass)

**Status:** Owed — settle exact sort keys during Phase 9 patch-back; record them in each lens spec.

**Owner principles (2026-12-04):** Sorts are per-lens, driven by what governs each queue — NOT one shared rule.

| Lens | Sort driver | Primary sort | Secondary |
|------|-------------|-------------|-----------|
| Machining | Priority-driven (gating process) | Priority ↑ (nulls last) | Due Date |
| Weld, Blacken, Paint, Assembly, Distribution | Readiness-driven (downstream) | Readiness first | Priority (at most secondary) |
| Purchasing | Not priority-driven — orders everything ready, usually at once; timing is lead-time / cash-on-hand, not priority | TBD per patch-back | — |

**What "readiness-driven" means:** items waiting on upstream work sort behind items that are
ready now; within ready items, priority is a secondary tie-breaker at most. The exact field
mapping (e.g. `activeStep.state`, readiness deficiency score, etc.) is settled in the patch-back.

**Purchasing note:** Because purchasing orders everything that is ready (usually at once), a
priority sort would not change the queue in practice. Exact sort TBD per patch-back conversation
with owner.

**Priority column header sort:** wherever a Priority column header is shown, clicking it must
sort by Priority. Decimal priority gets its first end-to-end exercise in Operations Lens
(Workstream 2).

---

## Sub-status Implementation Split (Phase 9 Inline Edits)

- **Status:** Two implementations exist; converge in Phase 9 close patch-back.
- `updateStepSubStatus` in `lib/work-orders/sub-status.ts` is the generic
  management-surface function (takes `workOrderStepId` directly, process-agnostic,
  used by PATCH `/api/v1/work-orders/{id}/steps/{stepId}`).
- Four lens-specific functions also exist: `updateMachiningSubStatus`,
  `updateAssemblySubStatus`, `updateSubStatus` (purchasing), `updateReceiveSubStatus`.
- **Rule differences (inventory — why wrappers were not created):**

  | Lens | Note | Batch cascade | WO status gate | Input type |
  |------|------|---------------|----------------|------------|
  | Machining | ✓ | ✓ | Open only | workOrderId |
  | Assembly | ✓ | ✗ | Open + project Active | workOrderId |
  | Purchasing | ✗ | ✓ | Open + project Active | workOrderId |
  | Receiving | ✓ | ✓ | None | workOrderId (reason enum) |
  | Generic (mgmt) | ✓ | ✓ | Ready/Started/Blocked gate | workOrderStepId |

- **Convergence plan (Phase 9 close patch-back):** lens functions become thin
  wrappers around the generic implementation; the differences in note handling,
  batch behavior, WO status gate, and input type are incidental (not a reason to
  maintain five separate implementations). The generic function's per-step gate
  is intentional and retained as the canonical gate.

---

## Distribution Action: Link vs. Extract (Phase 9 Workstream 2)

- **Decision:** Operations Lens links to `/distribution` for the DIST current step, rather
  than extracting `DistributeDialog` from the Distribution lens.
- **Why:** `DistributeDialog` carries derived logic beyond fields+validation —
  `remainder`, `isShortfall`, conditional `noteRequired` based on `isShortfall` —
  which is non-trivial state that belongs in the Distribution lens, not duplicated.
  The prompt rule: "STOP if dialog carries logic beyond fields+validation."
- **Logged at:** Phase 9 Workstream 2, commit on `feat/operations-lens-actions`.

---

## StepQuantityDialog — Not Refactored into Process Lenses (Phase 9 Workstream 2)

- **Status:** `components/lens/step-quantity-dialog.tsx` is a new Operations-specific
  config-driven dialog for complete/send/receive actions in the grid. The existing
  lens-specific dialogs (Weld's `CompleteDialog`, Assembly's `CompleteDialog`, etc.)
  are NOT yet refactored to use it.
- **Why deferred:** The per-lens dialogs are already built and tested. Refactoring
  them to use the shared component is a convergence task with no Rev 1 deadline.
- **Future convergence:** When the per-lens dialogs and `StepQuantityDialog` are
  sufficiently similar, converge them. The shared component's `complete` variant
  already matches the weld/assembly/machining dialog structure.


---

## Spec owed before WS3 prompts (DECISION_LOG Entry 20)

### batch_editor_spec — unified batch editing + Batch Adjustment surface (owed before WS3 Prompt 8)

- **Owed:** `batch_editor_spec.md` — covers the unified batch editing surface and the
  Batch Adjustment Workspace (the active-batch editing surface resolved by DECISION_LOG
  Entry 20). Must exist and be reviewed before WS3 Prompt 8 begins.
- **Provenance:** DECISION_LOG Entry 20 (OD-6 resolution); BUILD_ALIGNMENT note in
  DECISION_LOG appended 2026-12-06.
- **Status:** **Gate met (decision side, 2026-12-16).** `spec/batch_editor_spec.md`
  written and owner-approved (2026-12-12); OD-6 and OD-5 resolved — DECISION_LOG
  Entries 38–49 (Entry 38 supersedes Entry 20's blocked-batch-only entry). WS3
  Prompt 8 may proceed; the Batch Editor build itself remains owed.

### return_to_stock_detail_spec — Return to Stock detail spec (owed before WS3 Prompt 6)

- **Owed:** `return_to_stock_detail_spec.md` (or equivalent spec section) — covers the
  Return to Stock detail flow referenced in WS3. Must exist and be reviewed before WS3
  Prompt 6 begins.
- **Provenance:** BUILD_ALIGNMENT note in DECISION_LOG appended 2026-12-06.
- **Status:** Spec not yet written. Gate: do not start WS3 Prompt 6 until spec exists
  and is reviewed.

---

## WO Split Draft View Mode — deferred (DECISION_LOG Entry 36)

- **Owed:** WO Split as a grid draft-row view mode (owner preference). Rev 1 ships a modal instead.
- **Provenance:** DECISION_LOG Entry 36 (2026-12-08 owner call).
- **Status:** Deferred. Implement Draft View mode in a future prompt when scope allows.

---

## Close-Gate Patch-Back List

Items discovered during walkthroughs and reviewer findings that must be fixed
before the phase-close gate passes. Each entry records the root cause, the
fix pattern, and its provenance commit.

### Blocker resolution `resolvedAt` race (concurrent double-resolve)

- **Issue:** Two concurrent calls to `resolveCleared` / `resolveWithRollback`
  on the same blocker can both succeed — the first writes `resolvedAt` and the
  second reads the now-resolved blocker but does not check `resolvedAt IS NULL`
  before writing. Result: a blocker can be "resolved" twice, writing two audit
  entries and applying the outcome state transition twice.
- **Fix pattern:** Replace the `findFirst` + `update` pair with a single
  `updateMany({ where: { blockerId, resolvedAt: null } })` and assert
  `count === 1`. Same CAS pattern used for WO Split's quantity guard
  (commit 632c2a2).
- **Provenance:** 2026-12-08 reviewer note on 86ce779; CAS pattern reference 632c2a2.
- **Status:** Owed — fix before phase close.

### Batch lead-member selection is unordered in six services

- **Issue:** `distribute`, `completeAssembly`, `completeMachining`,
  `completeWeld`, `receiveFromBlackener`, and `completePrint3D` all load batch
  members via `findMany` / `include` with no `orderBy`. Postgres returns rows
  in an unspecified order, so `members[0]` (the "lead" for audit and step
  attribution) is non-deterministic across runs.
- **Fix pattern:** Add `orderBy: { workOrderId: "asc" }` to each batch-member
  fetch so lead attribution is stable and testable.
- **Provenance:** 86ce779 (fix for Distribution `LeadStepNotCurrentError`);
  identified as systemic across all six callers during that fix.
- **Status:** Owed — fix before phase close.

### `holdStepWithShortfall` error message reports `currentSteps[0]` as "current"

- **Issue:** After the `.some()` fix (86ce779), `LeadStepNotCurrentError` still
  reports `currentSteps[0].workOrderStepId` as the "actual current step". For
  a batch, `currentSteps[0]` is now an arbitrary member (lowest `workOrderId`),
  not the entity's representative current step. The message misleads debugging.
- **Fix pattern:** Change the error constructor call to pass the full set of
  current step IDs (or omit the "actual" field entirely), so the error message
  reflects that no member matched rather than naming a spurious candidate.
- **Provenance:** 86ce779 reviewer finding [Low]; 2026-12-08.
- **Status:** Owed — fix before phase close.

### Machine history shows member demand, not batch output, for past batches

- **Issue:** `fetchMachineHistory` (`lib/queries/machine-history.ts`) lists completed
  Machine steps per WO. For a past batch, each member row shows that member's
  `completedQty` (its demand attribution), not the batch's counted output, which now
  lives in `ProductionBatchStepRecord`. Display only — no logic reads it.
- **Fix pattern:** For history rows whose WO was batched, show the batch's count for
  that step (one row per batch) via `lib/batching/step-count.ts`. Members removed from
  or dissolved out of a batch need a rule (the record cascades away with the batch).
- **Provenance:** feat/batch-step-count report flag F4 (2026-12-21).
- **Status:** Owed — fix before phase close.

### Batch detail Distribution "produced" falls back to the first member's count

- **Issue:** In `lib/detail/batch-detail-service.ts`, the Distribution section's
  produced count reads the latest batch record before Distribution. When no prior step
  has a record (e.g. Purchase→Receive→Distribution), it falls back to the first
  member's producing-step `completedQty` — one member's demand, not the batch total —
  so the panel can show a false shortfall. Pre-existing; `distribute()` itself falls
  back to the sum of all members correctly.
- **Fix pattern:** Use the same fallback as `deriveBatchProduced` in
  `lib/distribution/service.ts` (sum of members' terminal pre-Distribution
  `completedQty`), ideally by sharing that function.
- **Provenance:** feat/batch-step-count report flag F5 (2026-12-21).
- **Status:** RESOLVED — 2026-12-22, feat/paint-count. The panel and `distribute()` share `deriveProducedCount` (`lib/distribution/produced.ts`).

### WO detail for a batched WO mixes batch counts and member values

- **Issue:** `lib/detail/wo-detail-service.ts` overlays the batch's recorded count on
  `routingSteps` for a batched WO, but the process sections (Machine, Blacken, 3D Print,
  Assembly, Distribution) still pass the member step's own values. A held batch shows its
  partial in the routing steps and nothing in the Machine section. Display only.
- **Fix pattern:** Apply the same batch-count overlay (via `lib/batching/step-count.ts`)
  to the process-section inputs, as `lib/detail/batch-detail-service.ts` does.
- **Provenance:** 42114e9 reviewer finding R4 [Low] (2026-12-21).
- **Status:** Owed — fix before phase close.

### Distribution carried count: two gaps *(resolved)*

- **Was owed:** (1) a second Distribution rollback sent overage to stock twice; (2) a later
  correction to an earlier step was hidden by the carried count. Both were regressions from
  eab27d0 on the same branch, never merged.
- **Landed:** the carried count is replaced by `overageStockedQty` on `WorkOrder` and
  `ProductionBatch` (DECISION_LOG Entry 52), with a test for each gap, standalone and batch.
- **Provenance:** reviewer [High] on eab27d0; owner decision 2026-12-22.
- **Status:** RESOLVED — 2026-12-22, feat/paint-count.

### Merging a distributed, rolled-back WO into a new batch ignored its overageStockedQty *(resolved)*

- **Was owed:** the new batch started at `overageStockedQty` 0 while the WO kept its own value,
  so the batch could send that overage to stock again.
- **Landed:** joining or forming a batch moves the WO's value to the batch and zeroes the WO's,
  audited (DECISION_LOG Entry 52 addendum G2), with tests for all three join paths.
- **Provenance:** reviewer R2 [Medium] on a8ebe5f; owner decision 2026-12-22.
- **Status:** RESOLVED — 2026-12-22, feat/paint-count.

### Clearing a Paint or Distribution blocker to Started strands the step

- **Issue:** the resolve form offers Ready or Started for every process, but
  `completePaint` and `distribute()` accept only Ready, so a step cleared to Started has no
  forward action. The form defaults to the pre-blocker state (Ready).
- **Fix pattern:** offer only Ready for processes with no Started stage, and enforce it in
  `resolveCleared`.
- **Provenance:** fb13a3a reviewer finding [Medium] (2026-12-22); predates that commit.
- **Status:** Owed — fix before phase close.

### Paint count confirmation *(resolved)*

- **Was owed:** good/scrap confirmation on Paint completion, and a batch record once counted.
- **Landed:** `completePaint` takes good and scrap counts with the Weld rules, including the shortfall hold; batch completion writes `ProductionBatchStepRecord`; the Operations Lens and `/paint` use `StepQuantityDialog`; the Paint section of `spec/process_lens_addendum.md` is amended.
- **Provenance:** Owner decision 2026-12-21 (DECISION_LOG Entry 50).
- **Status:** RESOLVED — 2026-12-22, feat/paint-count.

### Test fixtures use process codes that are not in the seed

- **Issue:** fixtures use codes such as `MACH`, so a test can pass on a code the app never sees.
  That is how the hidden Operations Lens actions went unnoticed (fixed in 11be6bd).
- **Where:** `anchor-layout.test.ts` (`PUR`, `RCV`, `MCH`, `WLD`, `ASSM`, `DIST`),
  `detail-service.test.ts` (`MACHINING`), `operations-view-service.test.ts`,
  `operations-view-shaping.test.ts` and `unit/pinned-area-grouping.test.ts` (`MACH`),
  `work-order-sub-status.test.ts` (`DISTRIBUTE`).
- **Fix pattern:** replace with `PROCESS_CODES` from `lib/process-types.ts`. Keep codes that are
  unknown on purpose: `ANNEAL` / `ELECTROLYSIS` in `anchor-layout.test.ts`, and the rejected
  codes in `operations-lens-actions.test.ts`.
- **Provenance:** fix/ops-lens-action-codes report; owner decision 2026-12-22.
- **Status:** Owed — fix before phase close.

### Blacken short return cannot be recorded from Operations or the Blacken lens

- **Issue:** `receiveFromBlackener` requires a shortfall note when received is below **demand**,
  but both dialogs compare received with **sent**:
  - **Operations Lens:** the receive dialog has no note field and rejects a count below sent, so
    no short return can be recorded.
  - **Blacken lens:** it asks for a note only below sent. If fewer than demand were sent (send 8
    of 10, receive 8), no note is requested and the server rejects the receive. If more than
    demand were sent (send 12 for 10, receive 11), the note is required and the button reads
    "Hold with shortfall", but the server completes the step and discards the note. A return
    below both sent and demand is held correctly.
- **Fix pattern:** owner decision pending on the rule (is a return short against demand, against
  sent, or both?). Then apply it in the service and both dialogs, and add a note field to the
  Operations dialog.
- **Spec:** correct `spec/operations_lens_spec.md` lines 239–240 with the fix. They say
  receivedQty defaults to demand and may be 0; the dialog defaults to sent (demand if sent is
  missing) and the API rejects 0.
- **Provenance:** reviewer [Medium] ×2 on a397a03 (2026-12-22); predates that commit. Found by
  reading the code, not reproduced.
- **Status:** Owed — owner decision on the rule, then fix before phase close.
