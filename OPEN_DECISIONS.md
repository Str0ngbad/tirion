# OPEN_DECISIONS.md

Decisions deliberately deferred, not yet made. Each carries a reactivation trigger so it
surfaces for decision at the right moment rather than being silently forgotten. When a
decision is MADE, it graduates to DECISION_LOG.md with its receipt; the entry here is then
marked resolved and removed.

---

## OD-1 — Supply Order Exception visibility: Rev 1 or defer further

- **Trigger:** Close of Phase 9 (roadmap numbering — Project View / WIP + Batching Open Row
  + Blocker workflows), before moving to Phase 10. NOTE: "Phase 9" here = BUILD_ROADMAP.md
  numbering; project_tracker.md currently numbers phases differently (see FINDINGS_LOG
  2026-07-08). Anchor is the roadmap's Phase 9.
- **What's being decided:** Whether to wire Supply Order Exception visibility (white-flag
  surfacing, Purchasing/Receiving/Operations/Project View re-surfacing) into Rev 1, or defer
  it further. Not a Rev 2 commitment — a within-Rev-1 timing decision.
- **What's already true:** `hasException` field, White Flag Row Indicator, and per-lens
  applicability are all speced and structurally present (`terminology_lock.md` Cluster 9).
  The Supply Order Line exception SERVICE functions (`setLineException`, `clearLineException`)
  and their endpoint (`app/api/v1/receiving/lines/[id]/exception`) already exist. The
  resolution is UI-surfacing only — not a backend build. White Flag terminology was
  deliberately left intact during the receiving fold, not stripped — so folding it into
  Rev 1 is a wiring task, not a re-spec.
- **Partial decision (2026-12-01):** Project View portion DECIDED — implement White Flag
  indicator and "Open Supply Order Exceptions" filter in Project View as part of Phase 9
  workstream 1. Surfacing in Purchasing, Receiving, and Operations Lens is deferred to the
  Phase 9 close patch-back pass (workstream 3 / 6).
- **Why remaining portion deferred:** Purchasing/Receiving/Operations Lens surfacing is
  naturally part of the Phase 9 close patch-back pass that pushes all cross-cutting
  capabilities back into execution lenses at once.
- **Roadmap anchor:** BUILD_ROADMAP.md Phase 9 (reciprocal note added there).

---

## OD-2 — Per-commit reviewer: paid API key vs. free terminal re-login

- **Trigger:** Change in circumstances — user returning to active development after a gap,
  OR API cost per commit-review characterized and deemed acceptable. Condition-triggered;
  no phase anchor.
- **What's being decided:** Whether to switch the per-commit self-reviewer from the free
  OAuth path to a paid Anthropic API key (`ANTHROPIC_API_KEY` in `.claude/settings.local.json`
  `env` block). The API key removes the ~30-day terminal re-login chore; it bills separately
  from the Max subscription at an uncharacterized per-review cost.
- **What's already true:** All hook plumbing is done (relay note, persistence-aware
  reviewer-status.md, `.review-pending.md` sandbox workaround). The reviewer is functional.
  The free terminal re-login is the current standing approach; reviewer-status.md signals FAIL
  when re-login is needed, which is the prompt to run `claude auth login` in a terminal.
- **Why deferred:** Per-review API cost is unknown; until the user is in an active commit
  cadence and can judge whether the cost is acceptable, the free path is the correct default.
  This is a deferred upgrade, not a blocker — the reviewer works now.

---

## OD-3 — Batch overage: how excess routes to stock at Distribution

- **Trigger:** Phase 8 Distribution Lens build.
- **What's being decided:** For a BATCHED supply line received with overage (received >
  ordered), each member's Receive step completes with `CompletedQty` = member demand, so
  there is no per-member over-production signal; the batch-level excess lives only on
  `SupplyOrderLine.receivedQty`. Decide how Distribution detects and routes that excess
  to stock.
- **What's already true:** Standalone overage writes `CompletedQty` = received (> demand),
  which Distribution's per-step over-production handling catches directly. `markReceived`
  (cumulative model) writes `member.quantity` per batch member deliberately — the batch
  is the singular ordered unit.
- **Why deferred:** Distribution owns over-production→stock routing; decide the batch-excess
  attribution when that lens is built.
- **Provenance:** Cycle 1 Receiving rebuild review, 2026-11-26.

---

## OD-4 — Receiving panel process-section editability in management views (Project View / Operations)

- **Trigger:** Close of Phase 9 (BUILD_ROADMAP.md numbering), when Project View and Operations Lens exist and can inform the call.
- **What's being decided:** Whether the Receiving process-section in management-view detail panels (Project View, Operations Lens) should expose editable controls — receipt state, staged state, WO ETA — or remain read-only as it does in the Receiving lens today.
- **What's already true:** The Receiving-lens detail panel is **read-only**; the grid is its sole control surface. Rationale at time of decision (2026-11-28): "Receiving is light enough operationally that the grid adequately provides for all management at this stage. Elsewhere the panel is more functional; here its purpose is largely limited to cross-functional context visibility."
- **Why deferred:** The management views (Project View, Operations) do not exist yet. Whether receipt should be editable when surfaced in those cross-functional contexts — where a user may not be in the Receiving lens — cannot be judged until those surfaces exist and their operational patterns are understood.
- **Roadmap anchor:** BUILD_ROADMAP.md Phase 9.

---

## OD-6 — Batch Adjustment Workspace definition ✅ RESOLVED

- **Resolved:** 2026-12-06 — DECISION_LOG Entry 20.
- **Decision location:** `DECISION_LOG.md` Entry 20 — Batch Adjustment Workspace is the
  active-batch editing surface (unified batch editing); `batch_editor_spec.md` owed before
  WS3 Prompt 8; `return_to_stock_detail_spec.md` owed before WS3 Prompt 6.
- **Build gate:** See `BUILD_ALIGNMENT.md` — "Spec owed before WS3 prompts."

---

## OD-5 — Batching Open Row Case 3 re-derivation

- **Trigger:** Start of the Phase 9 Batching Open Row validation workstream (workstream 4 of 6 per BUILD_ROADMAP.md Phase 9). Must be resolved before that build begins — do NOT start the workstream before this decision is made.
- **What's being decided:** Whether Open Production Row Case 3 ("activity started, CompletedQty null") still exists as a valid production state under the current HR9-removed, uniform CompletedQty model; and if not, whether Case 2 headroom on purchased rows is effectively ~0 under the 1:1 SO-line constraint.
- **Context:** Case 3 was written before HR9 removal (DEVIATIONS.md 2026-07-08). Under uniform CompletedQty, Purchase completion writes `completedQty` = ordered quantity as coverage. This means:
  - A row that was "activity started, CompletedQty null" (Case 3) may no longer exist — Purchase completion always writes a non-null CompletedQty.
  - Case 2 headroom on purchased rows may be ~0 under the 1:1 SO-line constraint (each line maps to exactly one standalone WO or one batch, so there is no headroom from multiple partial allocations).
  - The batching_lens_spec Case 1/2/3 logic must be re-derived against the current schema and service behavior before the headroom-enforcement code is written.
- **What's already true:** The UI renders Open rows and shows headroom, but chip-drop acceptance onto Open rows is not yet enforced. The `effectivePlanned()` helper and `plannedQuantity` are stable.
- **Why deferred to its trigger:** Re-deriving requires examining the actual production state data (or tracing service code) against the current HR9-removed state model. This work must precede the build, not happen during it.
- **Workstream 4 constraint (2026-12-05):** Adding a WO to an Open Assembly batch whose first step is already Started or Complete would admit a member with unready components into an in-progress batch, violating DECISION_LOG Entry 13 (batch moves as a unit). Open Row validation must reject or route this case. This constraint is a hard precondition for Workstream 4 — the validation logic cannot be written until OD-5's Case 1/2/3 re-derivation is complete, since the rejection predicate depends on knowing which production states are live.

---

## OD-7 — Anchor Step Filter Design in Project View

- **Trigger:** Cycle 2c-2b — after anchor alignment (Cycle 2c-2a) is built
  and visible.
- **What's being decided:** How anchor filters interact with BOM structure in
  Project View. Two options:
  1. **Dim-in-place:** rows without the anchor step are dimmed in their BOM
     position (BOM structure preserved; non-anchor rows remain visible but
     de-emphasized). Already built for the no-filter case in Cycle 2c-2a —
     unaligned rows render at `opacity-40`.
  2. **BOM-preserving filter:** anchor filter matches plus their ancestors
     and children are shown (a subtree view rather than a flat filtered list),
     OR anchor filters are removed from Project View entirely and belong only
     in Operations Lens.
- **Context:** Project View's design principle is "never fragment BOM structure."
  The original anchor-filter spec included anchor-relative filters (Anchor
  Pending, Ready for Anchor, etc.) that narrow the row list to anchor matches.
  Those filters are tree-fragmenting if implemented naively. The question is
  whether a BOM-preserving anchor filter (show match + ancestors + children)
  satisfies the use case, or whether the use case belongs in Operations Lens.
- **Owner use case (Blackening example):** Anchor Blacken across selected
  projects to see what still needs blackening — load planning for an outside
  vendor. Read the Machine pills before the anchor to see which of those still
  need machining. This is a cross-WO grouping and planning question, not a
  step-focused drill-down.
- **Rev 2 compound-anchor wishlist:** "Needs Blacken AND still needs Machine"
  as a compound filter is the natural next step (find all WOs that still need
  both a named pre-step and the anchor). That is a Rev 2 feature; note here as
  context for the filter-design decision.
- **Why deferred:** Anchor alignment (Cycle 2c-2a) built dim-in-place for the
  unfiltered case. The decision about filter-narrowing (which approach, or
  Operations Lens only) is deferred until the owner has seen the built
  alignment and can evaluate whether dim-in-place fully satisfies the use case.

---

## OD-8 — Card-only Purchasing / Receiving lenses

- **Trigger:** Owner review of grid column usage; also blocks deep-link row
  focus from Operations Lens (`?wo=` / `?batch=` params, hidden-by-filter
  warning — design agreed).
- **What's being decided:** Whether Purchasing and Receiving lenses should
  drop the grid view entirely and become permanent-detail-panel (card-only)
  surfaces, with no column-selection options.
- **Owner leaning:** Yes (2026-12-05).
- **Open question:** Whether grid column-selection options are needed for any
  use case that card-only cannot serve.
- **Why deferred:** Owner review of grid column usage needed before committing
  to removing the grid surface.

---

## OD-9 — createBlocker batch fan-out: guard member step states or trust Entry 13

- **Trigger:** Next touch of `lib/blockers/service.ts` — either adding a guard or formally
  documenting why none is needed. Reviewer concern surfaced on commit `3698a5a` (2026-12-06).
- **What's being decided:** Whether `createBlocker`'s batch fan-out should validate each
  member's target step state before forcing it to `Blocked`, or whether the DECISION_LOG
  Entry 13 invariant ("batch moves as a unit") is sufficient assurance that all members are
  in lockstep and no guard is needed.
- **Code path in question:** `lib/blockers/service.ts` lines 151–168. The function validates
  only the *triggering* WO's target step (must be Ready/Started at lines 118–120). The fan-out
  then sets every non-cancelled member's lowest non-Complete/non-Skipped step to `Blocked`
  without checking its state. A member whose target step is `Waiting` would be forced to
  `Blocked`, then advanced to the user-chosen `Ready/Started` on Cleared resolution — promoting
  a step that never reached actionable state.
- **Scenario that triggers it:** A batch member gets out of lockstep with its peers before
  `createBlocker` runs. DECISION_LOG Entry 13 says the batch moves as a unit; if that
  invariant is faithfully maintained everywhere, all members should be in Ready/Started when
  the triggering member is. The [Medium] reviewer finding notes the spec is silent on
  member-state divergence and the invariant is not checked inside `createBlocker` itself.
- **Known past gap:** The 2026-12-05 FINDINGS_LOG records that `startWeld`/`startAssembly`
  and `recomputeAssemblyFirstStepReadiness` were originally standalone-only (no batch cascade),
  which could have created divergent member step states before those gaps were fixed. If a
  batch was blocked while one of those gaps was live, a Waiting member could exist.
- **Options:**
  1. Add a guard: skip (or throw) for members whose target step is not Ready/Started. Strictly
     correct; adds a small runtime check; may mask a deeper lockstep violation rather than
     catching it cleanly.
  2. Trust Entry 13: add a comment citing the invariant; no code change. Simpler; relies on
     Entry 13 being maintained across all future touch-points.
  3. Assert and fail fast: throw if any member target step is not in {Ready, Started, Blocked}.
     The strictest option; makes lockstep violations observable.
- **Why deferred:** No active bug is confirmed (all known gap sources were fixed 2026-12-05).
  The decision is architectural (guard vs. trust invariant), not a time-critical correctness fix.
  The right answer depends on how much belt-and-suspenders trust the codebase warrants at this
  stage. Owner decision needed.
