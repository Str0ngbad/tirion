# BLOCKER_SEAMS.md — Blocker integration points running ledger

Blocker creation is Phase 9. Lenses built before then defer every blocker
interaction behind an explicit guarded seam and record the seam here, so
Phase 9 wires a checklist rather than re-deriving each lens cold.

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
