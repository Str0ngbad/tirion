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
- **Why deferred:** By close of Phase 9 the user will have full management-view context
  (Project View built) to judge whether the visibility gap justifies the wiring — a judgment
  that can't be made well before the management surfaces exist. If the need forces itself
  earlier during the build, decide then.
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
