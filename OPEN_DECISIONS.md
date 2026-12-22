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

## ~~OD-9~~ RESOLVED — createBlocker batch fan-out: assert-and-fail on member divergence

**Resolved 2026-12-06 — commit 84953d1 — DECISION_LOG Entry 22.**

Option 3 (assert-and-fail) was chosen: `createBlocker` and `resolveCleared` now verify every
non-cancelled member has the same `stepIndex` and `state` as the triggering WO's target step
before any fan-out write. Divergence throws `409 BATCH_MEMBERS_DIVERGED`.
Integration tests cover uniform batch (passes) and deliberately diverged batch (throws, no writes).

---

## OD-11 — Definition Change Flag system scope for Rev 1

- **Trigger:** Before Phase 9 closes (BUILD_ROADMAP.md numbering).
- **What's being decided:** How much of the Definition Change Flag system
  (`spec/definition_change_flag_spec.md`) ships in Rev 1:
  1. **Build per spec:** flag creation from Part, BOM, Routing Template and MaterialSpec
     (`materialName`, `form`) edits, plus Dismiss / Accept Change for WOs and batches.
  2. **Build a reduced scope:** which parts to keep is part of the decision.
  3. **Defer to Rev 2.**
- **What's already true:**
  - **Creation is unbuilt.** No definition edit creates a flag. The only code that adds flags
    is WO Split, which copies open flags to the new WO.
  - **Edit-time dialogs exist in part, but create no flags.** The Part form warns about
    downstream impact, then saves. The Routing Template dialog says open Work Orders "will be
    flagged for review", but its count is hardcoded to 0. The BOM Editor and the
    MaterialSpec sheet have no such dialog.
  - **Resolution is unbuilt.** The one resolve endpoint is a 501 stub
    (`POST /api/v1/assembly/wos/{id}/dcf/{flagId}/resolve`). Auto-dismiss when a WO is
    cancelled is the only way a flag is resolved.
  - **Display exists.** Detail panels list open flags, with Dismiss / Accept Change disabled,
    and the Assembly, Weld, Project View and Operations grids mark flagged rows.
- **If deferred:** the Routing Template dialog's "will be flagged" wording needs correcting, and
  the disabled buttons need a keep-or-remove call.
- **Related:** BUILD_ALIGNMENT.md § "Definition-change flag resolution is not built" (owed work).
  The stub cites `DCF_SEAMS.md`, which does not exist; remove or replace that reference
  whichever option is chosen.
- **Roadmap anchor:** BUILD_ROADMAP.md Phase 9 close (reciprocal note added there).
- **Numbering:** OD-10 is skipped because DEVIATIONS.md already uses it (priority Decimal).
- **Provenance:** owner decision 2026-12-22, fix/ops-lens-action-codes.
