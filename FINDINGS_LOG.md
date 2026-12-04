# Findings Log

Tracks post-mortem investigations of data anomalies, bugs, and root-cause analyses.
Entries are append-only. Reference this log in AuditLog notes and DEVIATIONS.md stubs.

---

## 2026-12-04 — WO 159 step-order violation

**Entity:** WO 159, step 542 (PAINT, stepIndex=2)  
**Discovery:** Dev-data scan (`scripts/dev/scan-step-order.cjs`) revealed step 542 in state
`Ready` while step 541 (MACHINE, stepIndex=1) was still `Waiting`.

**Root cause:** Pre-`d7c7318` Assembly branch of `transitionWorkOrdersToOpen` passed
`nonFirstSteps` (a slice excluding the first step) to `deriveReadyAfterCompletion`.
PAINT (stepIndex=2) had no prerequisites in that truncated slice, so the vacuous-truth
rule promoted it to `Ready` at Open time. Fixing commit `d7c7318`
(`fix(assembly): fix multi-step Assembly vacuous-truth promotion at Open time`, 2026-11-30)
corrected the slice to include all steps.

**WO 159 open date:** 2026-07-01 (before the fix). Only dev data was affected; production
data was never corrupted because the prod branch was cut after `d7c7318` landed.

**Residue scope:** 1 WO in dev data (WO 159, step 542). No production impact.

**Repair:** Step 542 reset to `Waiting` via `scripts/dev/repair-step-order.ts --dev --apply`
(2026-12-04). AuditLog entry written: `StepStateChanged`, note references this log entry.
See `scripts/dev/repair-step-order.ts` for allowlist host guard and transaction safety.

**Guard added:** `StepStateNotActionableError` and `StepOrderViolationError` in
`completeStepAndAdvance` (`lib/work-orders/step-completion.ts`). The function now rejects
any call where the target step is not `Ready` or `Started`, or where any lower-stepIndex
sibling is non-terminal. Tests: `tests/step-completion-guard.test.ts`.

**Panel audit gap closed:** `buildWOAuditLog` (`lib/detail/builders.ts`) now includes
`WorkOrderStep`-scoped AuditLog entries alongside `WorkOrder`-scoped entries, labeled with
the process name. The repair's `StepStateChanged` entry for step 542 is now visible in the
detail panel.

**Note on unaudited system-derived transitions:** `deriveReadyAfterCompletion` and
`recomputeAssemblyFirstStepReadiness` write state changes without AuditLog entries — by
design (see `lib/work-orders/step-completion.ts` comment, step 6). This made the original
vacuous-truth promotion untraceable in the audit trail, since the Ready transition was
system-derived at Open time and left no AuditLog record. The new guard prevents the
situation from recurring, but does not backfill audit history for prior promotions.
