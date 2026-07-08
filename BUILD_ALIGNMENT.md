# BUILD_ALIGNMENT.md

Owed work from decisions made in spec/state-model reconciliation. Distinct from:
- FINDINGS_LOG.md — test-surfaced discoveries
- DEVIATIONS.md — spec-divergence records
- OPEN_DECISIONS.md — decisions deferred, not yet made

Each item names the decision that created it (provenance) so resolution = make the
artifact match the decision.

---

## Build behind spec (code owed)

### CompletedQty wiring at Purchase and Receive completion

- **Owed:** `createSupplyOrder` (Purchase step) and `markReceived` (Receive step) must write
  `CompletedQty` on completion. Both leave it null today.
- **Decision:** CompletedQty is uniform across all steps, HR9 removed — state_model.md commits
  `750387d`, `e27090f`, `f277d7d`; terminology commit `bd0db4d`.
- **Files:** `lib/purchasing/service.ts` (`createSupplyOrder`), `lib/receiving/service.ts` (`markReceived`)
- **Bundle with:** `stagedAt` rename (same two services).
- **Trigger:** Next build cycle touching these services (bundled below). Not phase-gated.

---

### distributedAt → stagedAt rename

- **Owed:** Rename `WorkOrderStep.distributedAt` → `stagedAt`; `StepDistributed` → `StepStaged`
  (AuditAction); `markDistributed` → `markStaged`; hooks/UI references.
- **Decision:** Staged locked as term of record — terminology commit `2bf8320`.
- **Files:** `prisma/schema.prisma`, distribution/receiving services, audit seed, UI.
- **Bundle with:** CompletedQty wiring. One cycle, once stock-fulfillment test is cleared.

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

- **Owed:** Grep `purchasing_lens_spec.md`, `receiving_lens_spec.md` (and any other lens specs) for
  residual "CompletedQty nullable at Purchase/Receive" language now retired by HR9 removal.
  A stale line was already found in terminology's Cluster 6 Receiving entry; siblings likely
  carry the same. Reconcile any found.
- **Nature:** Locked-doc edits when done — deviation-tracked at that time.
