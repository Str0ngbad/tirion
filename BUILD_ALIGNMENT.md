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

---

## Receiving surface spec fold — OWED, judgment-heavy (2026-07-09)

### receiving_lens_spec.md — full rewrite required

- **Status:** `spec/receiving_lens_spec.md` is **fully stale** — verified 2026-07-09. It describes
  the superseded design in its entirety. This session's surface design was done conversationally
  and never folded into the spec. Until this fold happens the receiving spec actively misleads —
  a window reading it cold would build the wrong surface. **This entry preserves the session
  design so it can drive a spec fold WITHOUT the conversation thread.**
- **Nature:** Tier-2/3 locked-doc rewrite. Do as a focused cycle, not inline. Deviation-tracked
  when landed.
- **Provenance:** 2026-07-09 session — receiving-surface design pass.
- **PREREQUISITE — read before folding:** `state_model.md` (Object 1 Staging, Object 5, Object 6),
  `terminology_lock.md` (Staged, received-to-date, On Hand), and `detail_panel_spec.md`. This
  surface design sits on those; folding without reading them produces internal contradictions.

---

#### WHAT TO REMOVE (superseded — delete from the spec)

- The **Distribution Popup** section and all references to it. It was the old
  receipt-distribution mechanism; replaced entirely by the Staged gate.
- **Workflow 1** (full-line satisfaction) and **Workflow 2** (partial allocation) and **RV-9**.
- The **multi-allocation model**: "Unallocated Available" grid column, SO-modal per-line
  Unallocated Qty field, receiver-decides-which-WOs-to-satisfy, RV-3 and RV-4 as written.
- **Supply Order Exception as an active Rev 1 feature**: Set/Clear Exception modals, RV-5,
  RV-6, exception schema fields. Exception is **deferred** — see OPEN_DECISIONS OD-1 (decide
  at Phase 9 close). Leave the white-flag/exception *structure* described as deferred, not
  active.

---

#### WHAT TO ADD (this session's design)

**1. The 1:1 constraint (foundational — drives everything below)**

In Rev 1 a Supply Order line maps to exactly ONE WorkOrder or Batch. Rationale: same-part
across many WOs is absorbed by batching (the batch is the singular unit); raw-material feeding
many part-numbers needs raw-material handling, which is absent in Rev 1. The SO encodes what
WOs were ordered *for*, not a pool to allocate at receiving time. This constraint collapses all
the multi-allocation machinery being removed above — there is no allocation decision to make at
receipt because the mapping is already encoded.

**2. Two-gate lifecycle**

Receiving has two distinct gates:

- **Gate 1 — Received:** the Receive step goes `Complete` at the moment of receipt. Standard
  step state machine; the next step derives `Ready` per normal HR rules.
- **Gate 2 — Staged:** `stagedAt`, an orthogonal nullable flag on WorkOrderStep. NOT a step
  state; does NOT gate Ready-derivation. Set when material is physically handed off to the next
  process's staging area.

The row **stays on the Receiving worklist until `stagedAt` is set**. It exits the lens on
Staged, not on Receive-Complete. This is the general execution-lens custody pattern (custody +
downstream step); Receiving is first to implement it.

Cross-ref: `state_model.md` Object 1 Staging.

**3. Receive state machine**

Received qty is entered AT mark-received; received is a WRITE, not a read. Four cases:

- **Full** (received qty meets ordered qty): Receive step → `Complete` (Received). Stage action
  appears on the card/panel.
- **Partial** (received qty short, MORE expected): forced Partial/Short choice on any downward
  qty entry → Partial: row stays `Awaiting`, sub-status set to `Partial`, received-to-date
  accrues on the SO line's `receivedQty`. No blocker. `CompletedQty` stays null so HR7 does
  not fire. One state only — a WO is never "half Partial half something else."
- **Short** (received qty short, NOTHING further coming): forced choice → Short:
  `CompletedQty` is written (< Demand) → the standard HR7 automatic under-demand blocker
  fires. Short replaced an earlier receiver-authored-blocker design; Short is now HR7-automatic.
  Receive is NOT HR7-exempt. Confirm against final `state_model.md` Object 6 before
  implementing. Row holds pending blocker resolution.
- **Overage** (received exceeds ordered): Receive step → `Complete` silently; excess routes to
  stock at Distribution per existing over-production handling. No flag, no blocker.
- **Blocked:** reachable from either surface (card/grid or panel), no qty required — the
  general escape hatch for damage, excessive delay, or unmodeled cases.

**CONSTRAINT — one state machine, two entry points:** the card and the detail panel are two
triggers into ONE state machine, never two independent setters. Editable panel state must route
through the mark-received/mark-staged flow — or you could reach Received with no qty recorded,
or Short without the blocker firing.

**4. Card block set**

Left to right:

| Slot | Content |
|------|---------|
| Leading slot | Empty pre-receipt. After Received: **Staged checkbox** — a single-row toggle. NOT Purchasing's multi-select machinery. |
| Part | Part name / part number |
| Material | Stock size / spec (unchanged from Purchasing card) |
| Packing-slip block | Vendor part # · ETA (kept for slip reconciliation at receipt) |
| Project block | Line 1: project chip + qty ordered. Line 2: due date + priority. Qty shows "received/ordered" (e.g. 8/10) ONLY when received ≠ ordered |
| Next-process chip | Process chip only — NO date. ETA does not stack here |
| Status region | Awaiting / Received + sub-status · received qty entered at mark-received |
| Indicators | Standard row indicators |

Dropped from Purchasing's card: Cost block, Proc Type block, the SO-create checkbox.

**5. Grouping and SO group header**

Cards group by Supply Order — a truck arriving IS an SO arriving, so SO is the natural
grouping unit. The SO group header carries shipment-level facts:

- SO reference
- **Vendor** (lives in the header, not on individual rows)
- **Group ETA** (shown on all member rows; editable per-row for partial-shipment divergence)

A lightweight SO-ETA edit on the group header cascades to all non-diverged member rows. This is
the one surviving job of the killed SO modal — the ETA-cascade responsibility moves to the
group header.

**6. Detail panel — 3 sub-groups**

Process-specific section per `detail_panel_spec.md` frame; one section internally sub-grouped.
Panel is per-row, so SO identity must be stated explicitly (no grouping in the panel).

- **Sub-group 1 — Supply Order (read-only):** SO ID · Vendor · Order date · SO status · SO ETA
- **Sub-group 2 — Receipt (workhorse; management's control point):**
  - Ordered qty (read-only)
  - Received to-date (read-only)
  - Receipt state (editable — routes through the mark-received state machine, NOT a naked setter)
  - Receipt sub-status (editable: Delayed / Partial / Requested-update)
  - WO ETA (editable; defaults from SO ETA; divergence flagged)
  - Received at (timestamp, read-only after set)
  - Staged state (Awaiting Staged / Staged — editable; appears only once Received; no Staged-by
    field — single-operator assumption at this shop's scale)
- **Sub-group 3 — Process Notes:** append-only, timestamped, scoped to the Receive step

Dropped: separate Staging-destination sub-group (redundant with the adjacent Routing section —
watch item: if Routing section doesn't make destination clear, it comes back as a deferred
concern). SO modal removed entirely; its ETA-edit job moved to the card group header.

**7. ETA model**

The old spec's two-level Line-ETA-vs-WO-ETA model collapses under the 1:1 constraint to:
- **SO ETA** — shipment default; shown on all member rows via the group header
- **Per-row WO ETA** — editable override; divergence flagged on the row

SO-header ETA edit cascades to non-diverged rows. Per-row edits do not propagate up. The
elaborate propagation machinery in the old spec (RV-7, RV-8) reduces to this two-line rule.

---

#### RELATED DEFERRED / OWED (cross-ref, do NOT fold as active)

- **Exception** → OPEN_DECISIONS OD-1 (decide at Phase 9 close). Describe as deferred in
  spec, not absent.
- **Downstream staging-lag indicator** (next lens shows row Ready + "still in Receiving's
  hands") → Rev 2, bundled with the indicator/exception subsystem.
- **`stagedAt` rename from `distributedAt`** → separate BUILD_ALIGNMENT item (already filed).
- **`CompletedQty` wiring at `markReceived`** → separate BUILD_ALIGNMENT item (already filed).
