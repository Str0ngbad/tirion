# Process Lens Addendum

**Owner decision:** All nine Rev 1 ProcessTypes get dedicated execution lenses.
The original five-lens limit (Purchasing, Receiving, Machining, Assembly,
Distribution) was an org-specific idiosyncrasy — tech-illiterate/manager-operator
rationale — that does not belong in a portfolio build.

This addendum documents the shapes of the four lenses added beyond the original
five. For the five original lenses, see their individual spec files.

---

## Blacken Lens

**Nature:** Outside-vendor process (chemical blackening sent out and returned).

**State flow:**
```
Ready → Sent → Received → Complete
```

- **Ready → Sent:** Operator confirms (and may edit) the outbound qty (`sentQty`).
  A new `sentQty` field is stored on the step or WO (schema TBD at build time).
  _Implementation note: "Sent" is a UI label — the underlying StepState is `Started`
  (`startedAt` = sent timestamp). No new StepState is introduced._
- **Sent → Received:** Operator confirms (and may edit) the returned qty
  (`receivedQty`, which is the same field as `completedQty` on the step).
  _Implementation note: "Received" is a UI label — the underlying StepState advances
  to `Complete` via `completeStepAndAdvance` (`completedAt` = received timestamp)._
- **Received → Complete:** Confirm completion.
- **Scrap:** No scrap qty — abnormal loss is handled via a manual blocker
  (Phase 9). No scrap field on the Blacken step.
- **Raw Material column:** Retained (blank stock is blackened).

**Card/grid shape:** Mirrors Machining where applicable; status region shows the
current sub-state (Ready / Sent / Received) with a single action button advancing
to the next state.

---

## Paint Lens

**Nature:** Single-stage internal process, counted on completion. Paint operators do not
use the tool; completion is entered from the Operations Lens, like Weld. The `/paint`
page offers the same completion.

**State flow:**
```
Ready → Complete
```

- **Ready → Complete:** One action, "Complete", which opens the shared
  `StepQuantityDialog` (good qty, scrap qty), as for Weld. There is no Started stage.
  _Amended 2026-12-21 (owner; DECISION_LOG Entry 50): previously no qty and no scrap._
- **Good ≥ demand:** the step completes. A standalone WO's step stores the real count. On
  a batch, members are credited their demand and the batch's count is recorded in
  `ProductionBatchStepRecord`; scrap goes on the lead member's step and the record.
- **Good < demand:** the step is held Blocked with the partial count and a shortfall
  blocker; a note is required (DECISION_LOG Entry 23). Same for standalone and batch.
- **Raw Material column:** Not applicable (no stock consumed).

**Card/grid shape:** Minimal status region — single completion button when Ready
(opens the count dialog); "Resolve…" when Blocked.

---

## 3D Print Lens

**Nature:** Internal additive manufacturing. Mirrors Machining's cycle but without
raw-material data (no filament tracking in Rev 1).

**State flow:**
```
Ready → Started → Complete
```

- **Ready → Started:** "Start" button.
- **Started → Complete:** Complete dialog (completedQty + scrapQty), same as
  Machining's CompleteDialog.
- **Scrap:** Yes — same completedQty + scrapQty pattern as Machining.
- **Raw Material column:** Omitted (no filament spec data in Rev 1 schema).
  Add when filament/material tracking is scoped.

**Card/grid shape:** Identical to Machining minus the Raw Material and Length
columns.

---

## Weld Lens

**Nature:** Assembly-adjacent; essentially all Weld WOs are child-gated assemblies.

**State flow:** TBD — to be detailed when Assembly Lens is built. The children-gate
behavior (a WO whose child WOs are not complete is blocked from Starting) is shared
base infrastructure, NOT weld-specific. See note below.

**Children gate note:** The children gate is a **WO-level property** — an assembly
WO whose child WOs aren't all complete. It can surface in ANY lens (not just Weld
or Assembly). Weld and Assembly are distinct only in that essentially all their WOs
are assemblies. The gate enforcement must be verified against current step-readiness
logic when Assembly is built (likely a gap in the existing WO state machine).

**Card/grid shape:** Deferred to Assembly build.

---

## Children Gate — Shared Base Behavior

The children gate (block WO start until all child WOs are complete) is a
**WO-level concept**, not tied to any single ProcessType. It will appear in
the Weld and Assembly lenses because those processes are dominated by assembly
WOs, but the gate itself is shared infrastructure. Any WO with children may
exhibit this behavior if the children gate is enforced.

**Open question:** Does the current step-readiness / WO state machine enforce the
children gate? This is likely a gap — flag and verify when Assembly Lens is built.
Document finding in `DEVIATIONS.md` at that time.
