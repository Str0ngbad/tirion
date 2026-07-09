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

## Process doc owed (2026-07-09 session close)

### CLAUDE.md reconciliation — ADD + SUBTRACT pass

- **Owed:** Focused ADD + SUBTRACT pass on CLAUDE.md to sharpen it and align with SOP.
  - **ADD** (three things discovered this session):
    1. Report-back contract per SOP §2.4: every report-back must include files-touched line,
       source-material-consulted blocking requirement, and STOP triggers.
    2. `.claude/**` sandbox-sensitive-path fact: allow-rules in settings.json do NOT override
       the sandbox restriction on `.claude/**` paths — discovered when the review write path
       needed a shell workaround.
    3. Self-review write path: `.review-pending.md` → shell append pattern replaces any
       documented tee-to-log.md path; update CLAUDE.md to reflect the actual working path.
  - **SUBTRACT:** CLAUDE.md is too long; dilutes Code's attention. Redistribute
    process/workflow/rationale content that now belongs in SOP.md into the SOP (or delete if
    stale). CLAUDE.md must retain only what Code needs AT WORK-TIME: conventions, constraints,
    commit format, report-back contract, environment facts.
  - **VERIFY:** After the pass, reconcile every SOP [XREF] marker against the resulting
    CLAUDE.md — the SOP cross-references it for conventions/commit-format/testing; confirm each
    [XREF] still holds after redistribution.
- **Provenance:** 2026-07-09 session — SOP fold, sandbox discovery, report-back SOP §2.4.
- **Nature:** Living doc edit (CLAUDE.md is not a locked spec). No deviation footers.
- **RATIONALE — why length matters and why this is redistribution, not trimming:**
  CLAUDE.md is loaded into every Code session's context window. Length is not a style concern —
  a longer CLAUDE.md dilutes Code's attention span across the file, which makes Code follow its
  instructions *worse*. The goal is signal density, not word count. The SUBTRACT pass cuts for
  signal, not brevity.
  The SOP now exists as the natural relief valve. CLAUDE.md historically bloated because it had
  nowhere else to put process/workflow/rationale. That content now has a home: SOP.md. So this
  is a REDISTRIBUTION between CLAUDE.md and SOP.md — content moves to its right home; nothing
  load-bearing is deleted. The result should be a shorter CLAUDE.md that is *sharper*, not one
  that loses meaning.
- **PER-LINE TEST (the executor's decision rule):** For each paragraph/section in CLAUDE.md,
  ask: "Does Code need this AT WORK-TIME — is it a convention, constraint, commit-format rule,
  report-back contract, or environment fact that Code applies *while doing the task*?" If yes,
  it stays in CLAUDE.md. If it is process narrative, workflow rationale, background history, or
  decision context — it moves to SOP.md (or is deleted if stale and not worth preserving). When
  in doubt, ask: would a new Code window, mid-task, use this line? If no, it does not belong in
  CLAUDE.md.
- **PREREQUISITE — read SOP.md in full before starting this reconciliation.** The task is a
  redistribution between two documents; executing it without knowing what SOP.md already
  contains will produce duplication (content that moved now appears in both) or misplacement
  (content moved to SOP that SOP already covers differently). Read `SOP.md` in full first. Also
  verify every SOP `[XREF]` marker against the resulting CLAUDE.md as a final step — the SOP
  cross-references CLAUDE.md for conventions, commit format, and testing standards; each
  `[XREF]` must still hold after redistribution.

---

### SOP [NEW] mechanisms — standing hygiene implementation work

Not-yet-built mechanisms from the SOP that require code/hook work:

1. **Session-open ritual enforcement** — the checklist (reviewer-status, tracker phase, open
   DEVIATIONS, FINDINGS_LOG) is an SOP obligation but is not yet mechanically enforced; Code
   must remember to run it.
2. **Phase-close downstream-state assertion as an enforced gate** — phase close should assert
   child docs are consistent before the "Done" stamp is accepted; currently advisory only.
3. **Deviation-stub closure enforcement** — open stubs in DEVIATIONS.md surface in the tracker
   but nothing blocks a phase-close commit if stubs remain unclosed.
4. **Test-reconciliation-on-deviation** — when a deviation alters service behavior, a hook or
   checklist item should prompt "update or add tests"; currently informal.
5. **Clean-suite baseline** — `sanity.test.ts` fails when `DATABASE_URL` is absent (the test DB
   connection). It should `skip` cleanly so that suite output of "X failed" retains its signal
   (a real failure, not an environment artifact). Fix: detect missing env var and `it.skip`.
- **Provenance:** SOP fold 2026-07-09; [NEW] markers in SOP §1, §3, §4, §5.
- **Nature:** Mix of hook work (items 1–4) and one-line test fix (item 5).

---

### manifest hook coverage gap — root-level process docs

- **Owed:** `update_manifest.sh` does not index root-level docs: `BUILD_ROADMAP.md`,
  `DEVIATIONS.md`, `FINDINGS_LOG.md`, `BUILD_ALIGNMENT.md`, `OPEN_DECISIONS.md`, `SOP.md`,
  `TESTS_BACKLOG.md`. The session-open ritual points Code at exactly these files, but they
  are invisible to the manifest. Extend `update_manifest.sh` to include a "Process docs"
  section listing each root-level process doc with a one-line description of its role.
- **Provenance:** 2026-07-09 session-open ritual design; gap identified during SOP fold.
- **Nature:** Hook script edit (`update_manifest.sh`); auto-regenerates on next commit after fix.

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
