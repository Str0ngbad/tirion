# BLOCKER_SEAMS.md — Blocker integration points running ledger

Blocker creation is Phase 9. Lenses built before then defer every blocker
interaction behind an explicit guarded seam and record the seam here, so
Phase 9 wires a checklist rather than re-deriving each lens cold.

---

## Machining (Phase 8 → Phase 9 ✅)

- **blockMachining, operator-initiated** ✅ WIRED (WS3 Prompt 3a): Block button in Machining
  lens calls shared `BlockDialog` → `POST /api/v1/blockers`. `blockMachining` function and
  per-lens `/block` route deleted; `requireMachiningBlocker` seam retained for shortfall.
- **completeMachining, standalone WO under-demand** (goodQty < demand → complete-with-
  shortfall + under-production blocker): must write a partial completion and create the
  standard under-production blocker. Currently throws the guarded seam error without writing any state.
  Seam: `lib/machining/service.ts`, `requireMachiningBlocker` via `completeMachining` under-demand branch.
- **completeMachining, batch under-satisfaction** (batch total good < total demand): batch
  blocks as a unit; member-satisfaction allocation and shortfall handling DEFERRED ENTIRELY
  to Phase 9 — resolution needs WO Split + Batch Adjustment.
  Seam: `lib/machining/service.ts`, `requireMachiningBlocker` via `completeMachining` (batch) under-demand branch.
- **candidacy filter** ✅ WIRED (WS3 Prompt 3a): `Blocked` added to `PIPELINE_STEP_STATES`.

---

## Blacken (Phase 8 → Phase 9 ✅)

- **blockBlacken, operator-initiated** ✅ WIRED (WS3 Prompt 3a): Block button in Blacken
  lens calls shared `BlockDialog` → `POST /api/v1/blockers`. `blockBlacken` and per-lens
  `/block` route deleted; `requireBlackenBlocker` retained for abnormal-loss path.
- **receiveFromBlackener, abnormal-loss** (receivedQty < sentQty — chemical process loss
  beyond tolerance): must write a partial completion and create an abnormal-loss blocker.
  Currently throws the guarded seam error without writing any state.
  Seam: `lib/blacken/service.ts`, `requireBlackenBlocker` via `receiveFromBlackener` under-demand branch.
- **candidacy filter** ✅ WIRED (WS3 Prompt 3a): `Blocked` added to `PIPELINE_STEP_STATES`.

---

## Paint (Phase 8 → Phase 9 ✅)

- **blockPaint, operator-initiated** ✅ WIRED (WS3 Prompt 3a): Block button added to Paint
  lens in Ready state (paint has no Start step); calls shared `BlockDialog` → `POST /api/v1/blockers`.
  `blockPaint` and per-lens `/block` route deleted; `requirePaintBlocker` retained for future shortfall.
- **candidacy filter** ✅ WIRED (WS3 Prompt 3a): `Blocked` added to `PIPELINE_STEP_STATES`.

---

## 3D Print (Phase 8 → Phase 9 ✅)

- **blockPrint3D, operator-initiated** ✅ WIRED (WS3 Prompt 3a): Block button in 3D Print
  lens calls shared `BlockDialog` → `POST /api/v1/blockers`. `blockPrint3D` and per-lens
  `/block` route deleted; `requirePrint3DBlocker` retained for shortfall paths.
- **completePrint3D, standalone WO under-demand** (goodQty < demand → complete-with-shortfall
  + under-production blocker): must write a partial completion and create the standard
  under-production blocker. Currently throws the guarded seam error without writing any state.
  Seam: `lib/print-3d/service.ts`, `requirePrint3DBlocker` via `completePrint3D` under-demand branch.
- **completePrint3D, batch under-satisfaction** (batch total good < total demand): batch blocks
  as a unit; member-satisfaction allocation and shortfall handling DEFERRED ENTIRELY to Phase 9.
  Seam: `lib/print-3d/service.ts`, `requirePrint3DBlocker` via `completePrint3D` (batch) under-demand branch.
- **candidacy filter** ✅ WIRED (WS3 Prompt 3a): `Blocked` added to `PIPELINE_STEP_STATES`.

---

## Distribution (Phase 8 → Phase 9 ✅)

- **blockDistribution, operator-initiated** (shortfall seam — not an operator-initiated block):
  Distribution Block button remains disabled (tooltip: "Shortfall — blocker creation available
  in Phase 9"). The distribution Block is triggered by the shortfall path in `distribute()`,
  not by an operator button. `requireDistributionBlocker` retained as seam.
- **distribute(), shortfall** (totalProduced < totalDemand): must write a partial completion and
  create an under-production blocker. Currently throws the guarded seam error without writing any state.
  Seam: `lib/distribution/service.ts`, `requireDistributionBlocker` via `distribute` shortfall branch.
- **candidacy filter** ✅ WIRED (WS3 Prompt 3a): `Blocked` added to candidacy filter
  (`state: { in: ["Ready", "Blocked"] }`).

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

## Weld (Phase 8 → Phase 9 ✅)

- **blockWeld, operator-initiated** ✅ WIRED (WS3 Prompt 3a): Block button in Weld lens
  calls shared `BlockDialog` → `POST /api/v1/blockers`. `blockWeld` and per-lens `/block`
  route deleted; `WeldBlockerCreationNotAvailableError` throw in `completeWeld` retained for shortfall.
- **completeWeld, standalone WO under-demand** (goodQty < demand → complete-with-shortfall +
  under-production blocker): must write a partial completion and create the standard
  under-production blocker. Currently throws the guarded seam error without writing any state.
  Seam: `lib/weld/service.ts`, `WeldBlockerCreationNotAvailableError` via `completeWeld` under-demand branch.
- **candidacy filter**: `Blocked` was already included in `getWeldViewData` from Phase 8.

---

## Project View cross-lens patch-back (Phase 9)

The Project View `isBlocked` and `blockerSummary` fields are derived from the
`Blocker` table (Phase 9). Until Phase 9 lands and blockers can be created, the
`blockerByWoId` and `blockerByBatchId` maps will always be empty and all rows
will show `isBlocked: false`. No seam guard is needed here because the query
pattern is already correct — there simply won't be any rows.

**Phase 9 patch-back checklist for Project View:** ✅ COMPLETE (WS3 Prompt 3a)
- `blockerByWoId` / `blockerByBatchId` produce correct `isBlocked` / `blockerSummary` (covered by integration tests).
- `blockerSummary.note` wired from `Blocker.note` in `loadManagementWoRows` select and all callers.

---

## Assembly (Phase 8 → Phase 9 ✅)

- **blockAssembly, operator-initiated** ✅ WIRED (WS3 Prompt 3a): Block button in Assembly
  lens calls shared `BlockDialog` → `POST /api/v1/blockers`. `blockAssembly` and per-lens
  `/block` route deleted; `AssemblyBlockerCreationNotAvailableError` throw in `completeAssembly` retained for shortfall.
- **completeAssembly, under-demand** (completedQty < demand → complete-with-shortfall + under-
  production blocker): must write a partial completion and create the standard under-production
  blocker. Currently throws the guarded seam error without writing any state.
  Seam: `lib/assembly/service.ts`, `completeAssembly` under-demand branch.
- **candidacy filter**: `Blocked` was already included in `getAssemblyViewData` from Phase 8.

---

## Schema gaps (Phase 9 prerequisites)

### Blocker.note — ✅ RESOLVED (WS3 Prompt 2)

**Spec requirement (BLK-1):** Blocker creation requires a creation note (the
reason the operator is raising the blocker).

**Resolution:** `Blocker.note String` added via migration `20261206191008_add_blocker_note`.
The `blockerSummary.note` field can now be populated from `Blocker.note` when
wiring the Project View patch-back in Phase 9.
