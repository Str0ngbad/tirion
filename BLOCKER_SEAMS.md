# BLOCKER_SEAMS.md — Blocker integration points running ledger

Blocker creation is Phase 9. Lenses built before then defer every blocker
interaction behind an explicit guarded seam and record the seam here, so
Phase 9 wires a checklist rather than re-deriving each lens cold.

---

## Machining (Phase 8)

- **blockMachining, operator-initiated** (tool failure / material defect / missing
  drawing / design issue / mid-run stop — note + Local/Escalated; preBlockerState=Started):
  must transition Started → Blocked and create a standard blocker record.
  Currently throws the guarded seam error.
  Seam: `lib/machining/service.ts`, `requireMachiningBlocker` via `blockMachining`.
- **completeMachining, standalone WO under-demand** (goodQty < demand → complete-with-
  shortfall + under-production blocker): must write a partial completion and create the
  standard under-production blocker. Currently throws the guarded seam error without writing any state.
  Seam: `lib/machining/service.ts`, `requireMachiningBlocker` via `completeMachining` under-demand branch.
- **completeMachining, batch under-satisfaction** (batch total good < total demand): batch
  blocks as a unit; member-satisfaction allocation and shortfall handling DEFERRED ENTIRELY
  to Phase 9 — resolution needs WO Split + Batch Adjustment.
  Seam: `lib/machining/service.ts`, `requireMachiningBlocker` via `completeMachining` (batch) under-demand branch.
- **UI (Cycle 2):** Block action and under-demand completion surface the seam.
- **Phase 9 wiring:** Also add `Blocked` to `getMachiningViewData` candidacy filter
  (`state: { in: ["Ready", "Started", "Blocked"] }`) once the blocker subsystem lands,
  so blocked machine steps appear in the grid.
- **Trigger:** Phase 9 blocker subsystem lands. Replace `requireMachiningBlocker` body
  with real blocker creation; remove the `BlockerCreationNotAvailableError` throw.

---

## Blacken (Phase 8)

- **blockBlacken, operator-initiated** (damage / contamination / rework needed — note +
  Local/Escalated; preBlockerState=Started): must transition Started → Blocked and create
  a standard blocker record.
  Currently throws the guarded seam error.
  Seam: `lib/blacken/service.ts`, `requireBlackenBlocker` via `blockBlacken`.
- **receiveFromBlackener, abnormal-loss** (receivedQty < sentQty — chemical process loss
  beyond tolerance): must write a partial completion and create an abnormal-loss blocker.
  Currently throws the guarded seam error without writing any state.
  Seam: `lib/blacken/service.ts`, `requireBlackenBlocker` via `receiveFromBlackener` under-demand branch.
- **UI:** Block action and under-demand receive surface the seam.
- **Phase 9 wiring:** Also add `Blocked` to `getBlackenViewData` candidacy filter
  (`state: { in: ["Ready", "Started", "Blocked"] }`) once the blocker subsystem lands.
- **Trigger:** Phase 9 blocker subsystem lands. Replace `requireBlackenBlocker` body
  with real blocker creation; remove the `BlackenBlockerCreationNotAvailableError` throw.

---

## Paint (Phase 8)

- **blockPaint, operator-initiated** (quality issue / surface defect / rework needed — note +
  Local/Escalated; preBlockerState=Ready): must transition Ready → Blocked and create a standard
  blocker record. Currently throws the guarded seam error.
  Seam: `lib/paint/service.ts`, `requirePaintBlocker` via `blockPaint`.
- **Phase 9 wiring:** Also add `Blocked` to `getPaintViewData` candidacy filter
  (`state: { in: ["Waiting", "Ready", "Blocked"] }`) once the blocker subsystem lands.
- **Trigger:** Phase 9 blocker subsystem lands. Replace `requirePaintBlocker` body
  with real blocker creation; remove the `PaintBlockerCreationNotAvailableError` throw.

---

## 3D Print (Phase 8)

- **blockPrint3D, operator-initiated** (print failure / filament jam / dimensional error /
  mid-run stop — note + Local/Escalated; preBlockerState=Started): must transition Started →
  Blocked and create a standard blocker record. Currently throws the guarded seam error.
  Seam: `lib/print-3d/service.ts`, `requirePrint3DBlocker` via `blockPrint3D`.
- **completePrint3D, standalone WO under-demand** (goodQty < demand → complete-with-shortfall
  + under-production blocker): must write a partial completion and create the standard
  under-production blocker. Currently throws the guarded seam error without writing any state.
  Seam: `lib/print-3d/service.ts`, `requirePrint3DBlocker` via `completePrint3D` under-demand branch.
- **completePrint3D, batch under-satisfaction** (batch total good < total demand): batch blocks
  as a unit; member-satisfaction allocation and shortfall handling DEFERRED ENTIRELY to Phase 9.
  Seam: `lib/print-3d/service.ts`, `requirePrint3DBlocker` via `completePrint3D` (batch) under-demand branch.
- **UI:** Block button (Phase 9 tooltip) and under-demand completion surface the seam.
- **Phase 9 wiring:** Also add `Blocked` to `getPrint3DViewData` candidacy filter
  (`state: { in: ["Ready", "Started", "Blocked"] }`) once the blocker subsystem lands,
  so blocked print steps appear in the grid.
- **Trigger:** Phase 9 blocker subsystem lands. Replace `requirePrint3DBlocker` body
  with real blocker creation; remove the `Print3DBlockerCreationNotAvailableError` throw.

---

## Distribution (Phase 8)

- **blockDistribution, operator-initiated** (quality issue / shortfall / rework needed — note +
  Local/Escalated; preBlockerState=Ready): must transition Ready → Blocked and create a standard
  blocker record. Currently throws the guarded seam error.
  Seam: `lib/distribution/service.ts`, `requireDistributionBlocker` via `blockDistribution`.
- **distribute(), shortfall** (totalProduced < totalDemand): must write a partial completion and
  create an under-production blocker. Currently throws the guarded seam error without writing any state.
  Seam: `lib/distribution/service.ts`, `requireDistributionBlocker` via `distribute` shortfall branch.
- **Phase 9 wiring:** Also add `Blocked` to `getDistributionViewData` candidacy filter
  (`state: { in: ["Ready", "Blocked"] }`) once the blocker subsystem lands,
  so blocked distribution steps appear in the grid.
- **Trigger:** Phase 9 blocker subsystem lands. Replace `requireDistributionBlocker` body
  with real blocker creation; remove the `DistributionBlockerCreationNotAvailableError` throw.

---

## Receiving (Phase 7)

- **markReceived, Short branch** (received < ordered, nothing further coming):
  must complete the Receive step with CompletedQty < Demand and create the
  standard HR7 under-demand blocker. Currently throws the guarded seam error.
  Seam: `lib/receiving/service.ts`, `markReceived`.
- **Receive "Blocked" escape-hatch** (damage/delay, no receipt event): must
  create a blocker from Ready/Started with no qty. Not yet surfaced.
  Seam: service + Cycle 4 card/panel action.
- **UI (Cycle 4):** the forced downward-entry choice offers Partial only until
  the Short seam is wired; the Blocked action is absent until then.
- **Trigger:** Phase 9 blocker subsystem lands.

---

## Weld (Phase 8)

- **blockWeld, operator-initiated** (assembly defect / weld failure / mid-run stop — note +
  Local/Escalated; preBlockerState=Started): must transition Started → Blocked and create a
  standard blocker record. Currently throws the guarded seam error.
  Seam: `lib/weld/service.ts`, `WeldBlockerCreationNotAvailableError` via `blockWeld`.
- **completeWeld, standalone WO under-demand** (goodQty < demand → complete-with-shortfall +
  under-production blocker): must write a partial completion and create the standard
  under-production blocker. Currently throws the guarded seam error without writing any state.
  Seam: `lib/weld/service.ts`, `WeldBlockerCreationNotAvailableError` via `completeWeld` under-demand branch.
- **Phase 9 wiring:** `Blocked` state is already included in `getWeldViewData` candidacy
  filter (`state: { in: ["Waiting", "Ready", "Started", "Blocked"] }`), so blocked weld steps
  will appear in the grid once the blocker subsystem lands. (Same pattern as Assembly.)
- **Trigger:** Phase 9 blocker subsystem lands. Replace `blockWeld` body and
  `WeldBlockerCreationNotAvailableError` throw in `completeWeld` with real blocker creation.

---

## Project View cross-lens patch-back (Phase 9)

The Project View `isBlocked` and `blockerSummary` fields are derived from the
`Blocker` table (Phase 9). Until Phase 9 lands and blockers can be created, the
`blockerByWoId` and `blockerByBatchId` maps will always be empty and all rows
will show `isBlocked: false`. No seam guard is needed here because the query
pattern is already correct — there simply won't be any rows.

**Phase 9 patch-back checklist for Project View:**
- Verify `blockerByWoId` and `blockerByBatchId` lookups produce correct
  `isBlocked` / `blockerSummary` values when real blockers exist.
- Add `blockerSummary.note` once `Blocker.note` lands (see Schema gaps below).

---

## Assembly (Phase 8)

- **blockAssembly, operator-initiated** (assembly defect / missing component / rework — note +
  Local/Escalated; preBlockerState=Started): must transition Started → Blocked and create a standard
  blocker record. Currently throws the guarded seam error.
  Seam: `lib/assembly/service.ts`, `blockAssembly`.
- **completeAssembly, under-demand** (completedQty < demand → complete-with-shortfall + under-
  production blocker): must write a partial completion and create the standard under-production
  blocker. Currently throws the guarded seam error without writing any state.
  Seam: `lib/assembly/service.ts`, `completeAssembly` under-demand branch.
- **Phase 9 wiring:** `Blocked` state is already included in `getAssemblyViewData` candidacy
  filter (`state: { in: ["Waiting","Ready","Started","Blocked"] }`), so blocked assembly steps
  will appear in the grid once the blocker subsystem lands.
- **Trigger:** Phase 9 blocker subsystem lands. Replace `blockAssembly` and
  `AssemblyBlockerCreationNotAvailableError` throw in `completeAssembly` with real blocker creation.

---

## Schema gaps (Phase 9 prerequisites)

### Blocker.note — creation note column missing

**Spec requirement (BLK-1):** Blocker creation requires a creation note (the
reason the operator is raising the blocker).

**Current schema:** `Blocker` has only `resolutionNote: String?` — there is no
creation note column. The `blockerSummary.note` field on `ProjectViewRow` was
removed (Cycle 2a fix-up) because it cannot be populated without this column.

**Resolution required at start of Workstream 3:** either add `Blocker.note`
via a migration, or decide to source the creation note from the AuditLog entry
created at blocker-creation time. Owner decision pending.

**Impact:** `blockerSummary` will not include a note field until this gap is
resolved. No seam guard is active; this is a spec/schema discrepancy to resolve
before the blocker creation endpoints are built.
