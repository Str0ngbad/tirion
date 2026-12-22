# BLOCKER_SEAMS.md — Blocker integration points running ledger

Blocker creation is Phase 9. Lenses built before then defer every blocker
interaction behind an explicit guarded seam and record the seam here, so
Phase 9 wires a checklist rather than re-deriving each lens cold.

---

## Machining (Phase 8 → Phase 9 ✅)

- **blockMachining, operator-initiated** ✅ WIRED (WS3 Prompt 3a): Block button in Machining
  lens calls shared `BlockDialog` → `POST /api/v1/blockers`. `blockMachining` function and
  per-lens `/block` route deleted.
- **completeMachining, standalone WO under-demand** ✅ WIRED (WS3 Prompt 4): `holdStepWithShortfall`
  called; step stays Blocked with partial `completedQty`; `requireMachiningBlocker` removed.
- **completeMachining, batch under-satisfaction** ✅ WIRED (WS3 Prompt 4): batch-level shortfall
  blocker; quantities off lead member; `requireMachiningBlocker` removed.
- **candidacy filter** ✅ WIRED (WS3 Prompt 3a): `Blocked` added to `PIPELINE_STEP_STATES`.

---

## Blacken (Phase 8 → Phase 9 ✅)

- **blockBlacken, operator-initiated** ✅ WIRED (WS3 Prompt 3a): Block button in Blacken
  lens calls shared `BlockDialog` → `POST /api/v1/blockers`. `blockBlacken` and per-lens
  `/block` route deleted.
- **receiveFromBlackener, abnormal-loss** ✅ WIRED (WS3 Prompt 4): `holdStepWithShortfall` called
  when receivedQty < sentQty; `requireBlackenBlocker` removed. No scrap qty for blacken.
- **candidacy filter** ✅ WIRED (WS3 Prompt 3a): `Blocked` added to `PIPELINE_STEP_STATES`.

---

## Paint (Phase 8 → Phase 9 ✅)

- **blockPaint, operator-initiated** ✅ WIRED (WS3 Prompt 3a): Block button added to Paint
  lens in Ready state (paint has no Start step); calls shared `BlockDialog` → `POST /api/v1/blockers`.
  `blockPaint` and per-lens `/block` route deleted.
- **shortfall** ✅ WIRED (feat/paint-count): `completePaint` below demand calls `holdStepWithShortfall`.
- **candidacy filter** ✅ WIRED (WS3 Prompt 3a): `Blocked` added to `PIPELINE_STEP_STATES`.

---

## 3D Print (Phase 8 → Phase 9 ✅)

- **blockPrint3D, operator-initiated** ✅ WIRED (WS3 Prompt 3a): Block button in 3D Print
  lens calls shared `BlockDialog` → `POST /api/v1/blockers`. `blockPrint3D` and per-lens
  `/block` route deleted.
- **completePrint3D, standalone WO under-demand** ✅ WIRED (WS3 Prompt 4): `holdStepWithShortfall`
  called; step stays Blocked with partial `completedQty`; `requirePrint3DBlocker` removed.
- **completePrint3D, batch under-satisfaction** ✅ WIRED (WS3 Prompt 4): batch-level shortfall
  blocker; quantities off lead member; `requirePrint3DBlocker` removed.
- **candidacy filter** ✅ WIRED (WS3 Prompt 3a): `Blocked` added to `PIPELINE_STEP_STATES`.

---

## Distribution (Phase 8 → Phase 9 ✅)

- **distribute(), shortfall** ✅ WIRED (WS3 Prompt 4): `holdStepWithShortfall` called when
  totalProduced < totalDemand; `requireDistributionBlocker` removed. Shortfall button enabled
  in UI (amber button "Distribute (shortfall)"); shortfall note required; block button hidden
  for shortfall rows (operator-initiated block not applicable for distribution shortfall).
- **candidacy filter** ✅ WIRED (WS3 Prompt 3a): `Blocked` added to candidacy filter
  (`state: { in: ["Ready", "Blocked"] }`).

---

## Receiving (Phase 7 → Phase 9 ✅)

- **markReceived, Short branch** ✅ WIRED (WS3 Prompt 4): `holdStepWithShortfall` called;
  step stays Blocked with partial `completedQty`; note required. `BlockerCreationNotAvailableError` removed.
- **Receive "Blocked" escape-hatch** (damage/delay, no receipt event): must
  create a blocker from Ready/Started with no qty. Not yet surfaced — deferred.
- **UI (Cycle 4):** Short seam is now wired; note field enabled for Short intent.

---

## Weld (Phase 8 → Phase 9 ✅)

- **blockWeld, operator-initiated** ✅ WIRED (WS3 Prompt 3a): Block button in Weld lens
  calls shared `BlockDialog` → `POST /api/v1/blockers`. `blockWeld` and per-lens `/block`
  route deleted.
- **completeWeld, standalone WO + batch under-demand** ✅ WIRED (WS3 Prompt 4):
  `holdStepWithShortfall` called; step stays Blocked; `WeldBlockerCreationNotAvailableError` removed.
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
  `/block` route deleted.
- **completeAssembly, standalone WO + batch under-demand** ✅ WIRED (WS3 Prompt 4):
  `holdStepWithShortfall` called; step stays Blocked; `AssemblyBlockerCreationNotAvailableError` removed.
- **candidacy filter**: `Blocked` was already included in `getAssemblyViewData` from Phase 8.

---

## Schema gaps (Phase 9 prerequisites)

### Blocker.note — ✅ RESOLVED (WS3 Prompt 2)

**Spec requirement (BLK-1):** Blocker creation requires a creation note (the
reason the operator is raising the blocker).

**Resolution:** `Blocker.note String` added via migration `20261206191008_add_blocker_note`.
The `blockerSummary.note` field can now be populated from `Blocker.note` when
wiring the Project View patch-back in Phase 9.
