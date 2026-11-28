# Tirion — Receiving Lens Spec

## Purpose

The Receiving Lens supports receipt of purchased materials and components
arriving from vendors. The receiver records what physically arrived against
what was ordered, then hands the material off to the next process.

The **Production Row** — a Work Order or Production Batch — is the receiver's
primary object, consistent with every other execution lens. The **Supply
Order** is a reference and grouping construct (a truck arriving is a Supply
Order arriving), but it carries no receiving workflow logic and drives no
automatic state transitions. This reverses the prior spec's "Supply Order is
the primary entity" framing: the SO groups and contextualizes; the Receive
`WorkOrderStep` is the unit of action.

Cross-ref: `state_model.md` Object 5 (Supply Order), Object 6 (Receipt /
Receive WorkOrderStep).

---

## The 1:1 Constraint (Foundational)

In Rev 1 a Supply Order line maps to exactly **one** Work Order or Production
Batch (`state_model.md` Object 5, Rev 1 Constraints).

This is a **front-end operational** simplification, not a backend teardown.
The absence of material handling is the constraint that makes 1:1 the
operational reality: identical parts across many WOs are absorbed by batching
(the batch is the singular ordered unit), and raw material feeding many
different part numbers requires the raw-material handling workflows that Rev 1
does not have. The Supply Order line encodes what was ordered *for* a specific
WO or Batch; it is not an allocation pool to be divided at receiving time.

The backend deliberately retains one-to-many structure. The
`SupplyOrderLineAllocation` junction table exists in the Rev 1 schema and is
**intentionally preserved** as forward accommodation. In Rev 2, material
handling activates multi-allocation partial receipt, where a single physical
entity — one 1"×2"×12' 1018 bar, say — satisfies multiple WOs. Rev 1
simplifies the *surface* (no allocation-decision UI) while the schema stays
ready for Rev 2. Because the Rev 1 mapping is already 1:1, there is no
allocation decision to make at receipt: all of the prior spec's allocation
machinery — Unallocated-Qty columns, per-line allocation sub-lists,
receiver-decides-which-WOs-to-satisfy — is removed from the surface, not from
the schema.

---

## Visibility Rules

A Production Row appears in the Receiving Lens when ALL of the following hold:

- The WO's Receive `WorkOrderStep` is not yet Complete or Skipped, **OR** is
  Complete but `stagedAt IS NULL`
- Parent Project is Active (not Archived)
- WO is not Cancelled

A Production Row **stays** in the lens after the Receive step goes Complete,
as long as `stagedAt` is null — surfaced as "received, awaiting staging." It
**leaves** the lens when:

- `stagedAt` is stamped (physical handoff to the next process acknowledged), OR
- The WO is Cancelled (terminal — excluded from operational visibility)

This is the general execution-lens **custody pattern**: a row remains on the
process worklist until the material is handed off downstream, not merely until
the process step completes. Receiving is the first lens to implement it
(`state_model.md` Object 1, Staging). The exit gate is Staged, not Received.

---

## Two-Gate Lifecycle

Receiving has two distinct gates:

- **Gate 1 — Received.** The Receive step transitions to Complete at the moment
  of receipt, via the standard `WorkOrderStep` state machine. On Complete,
  `CompletedQty` is written (the accepted arrived quantity), and the next
  routing step derives Ready per normal HR rules.
- **Gate 2 — Staged.** `stagedAt` is an orthogonal, nullable timestamp on
  `WorkOrderStep` — **not** a StepState. It does **not** gate Ready-derivation
  (the next step is Ready as soon as Receive is Complete, regardless of
  staging). It is stamped when the receiver acknowledges physical handoff of the
  material to the next process's staging area.

A downstream step may therefore be Ready while the received material is still
physically in Receiving's hands (not yet Staged). That handoff lag is
intentional and visible; a Rev 2 downstream indicator will surface it in the
consuming lens.

Cross-ref: `state_model.md` Object 1 (Staging subsection); `terminology_lock.md`
Staged.

---

## Receive State Machine

Received quantity is entered **at** mark-received — it is a write, not a read
of a pre-existing value. The receiver reconciles the packing slip against the
order and records what arrived. Five outcomes (`state_model.md` Object 6):

> **Input semantics — cumulative, not delta.** `receivedQty` is the
> **cumulative received-to-date** on the Supply Order line, not the qty in
> this shipment alone. A receiver who previously logged 2 of 5 and is now
> logging a second shipment of 2 enters **4**, not 2. When the final entry
> reaches or exceeds `orderedQty`, the Full/Overage branch fires regardless of
> how many partial entries preceded it. Corrections (a downward revision) are
> permitted — the system is permissive; responsible use is a manager concern.
> No monotonicity guard is enforced.

| Outcome | Condition | Receive step | Downstream effect |
|---|---|---|---|
| **Full** | received ≥ ordered | → Complete; `CompletedQty` = accepted arrived qty | HR7 passes (`CompletedQty` ≥ Demand). Stage action becomes available |
| **Partial** | received < ordered; more expected | stays incomplete (Awaiting); receiver is prompted for a **reason** (Split Shipment / Backordered / Contact Vendor) and an optional note; reason stored as sub-status | `CompletedQty` stays null (written only at completion), keeping HR7 dormant. `SupplyOrderLine.receivedQty` accrues the received-to-date total. Row holds. The WO carries ONE state — never split across received/unreceived portions |
| **Short** | received < ordered; nothing further coming | → Complete; `CompletedQty` = accepted arrived qty (< Demand) | HR7 fires automatically: `CompletedQty` < Demand creates the standard under-demand Blocker (Object 4). Row holds in Blocked pending resolution — Cleared, WO Split, or Routing Rollback (Demand Adjustment is Rev 2) |
| **Overage** | received > ordered | → Complete silently; `CompletedQty` = accepted arrived qty (≥ Demand) | HR7 passes. No flag, no blocker. Excess routes to stock at Distribution per existing over-production handling |
| **Blocked** | — | Blocked reachable without any receipt event | Damage, excessive delay, or other unmodeled cases. No quantity required. Standard blocker creation from Ready/Started |

On any downward quantity entry (received < ordered), the receiver is **forced
to choose** Partial (more coming) or Short (nothing further coming) — the
system cannot infer intent. Partial holds the row incomplete; Short completes
it into the HR7 blocker path. Receive is not HR7-exempt.

**Invariant — one state machine, two entry points.** The card and the detail
panel are two *triggers* into a single mark-received / mark-staged state
machine, never two independent setters. Editable panel state routes through the
same flow. Were they independent, a row could reach Received with no quantity
recorded, or Short without the blocker firing.

---

## Card Block Set

Cards group under their Supply Order (see grouping below). Each card, left to
right:

| Slot | Content |
|---|---|
| Leading slot | Empty before receipt. After Received: a **Staged checkbox** — a single-row toggle stamping/clearing `stagedAt`. Not Purchasing's multi-select machinery |
| Part | Part name / part number |
| Material | Stock size / spec |
| Packing-slip block | Vendor part # · ETA — kept for slip reconciliation at the dock |
| Project block | Line 1: project chip + qty ordered. Line 2: due date + priority. Qty renders as "received/ordered" (e.g. 8/10) only when received ≠ ordered |
| Next-process chip | The downstream process chip only — no date (ETA does not stack here) |
| Status region | Awaiting / Partial (amber, with reason + optional note beneath) / Received. On a Partial receive, the receiver is prompted for the reason (Split Shipment / Backordered / Contact Vendor) and an optional note. The Partial badge is clickable to edit reason/note as the situation evolves |
| Indicators | Standard row indicators (see Row Indicators) |

Dropped relative to the Purchasing card: the Cost block, the Proc-Type block,
and the SO-create checkbox.

---

## Supply Order Grouping

Cards group by Supply Order — a truck arriving is a Supply Order arriving, so
the SO is the natural grouping unit. The SO **group header** carries
shipment-level facts that do not belong on individual rows:

- Supply Order reference
- **Vendor** (header, not per-row)
- **Group ETA** — shown on all member rows; editable per-row for
  partial-shipment divergence

A lightweight ETA edit on the group header cascades to all non-diverged member
rows. This is the one surviving responsibility of the removed Supply Order
modal: the ETA-cascade job moves to the group header.

---

## ETA Model

Two levels of ETA, both expressing when material is expected to **arrive**
(distinct from the WO/project **due date** — when work is needed *out*):

- **SO-group ETA** (`SupplyOrder.expectedEta`) — the shipment default, shown on
  the SO group header and inherited by every row under it.
- **Per-row ETA** (`SupplyOrderLine.eta`) — a row may diverge from the group
  default. A row is a single Supply Order line, which under the Rev 1 1:1
  constraint maps to exactly one standalone WO or one Batch. Editing a row's ETA
  sets `SupplyOrderLine.eta` as an override; a row with no override (`line.eta`
  null) inherits the SO-group ETA. A row's effective ETA is
  `line.eta ?? SupplyOrder.expectedEta`, computed at read — it is not materialized
  onto member WOs.

**A Batch carries one ETA.** A batch is one Supply Order line fanned out to its
member WOs as proportional allocations (see Object 5 / `createSupplyOrder`). The
line's ETA is the batch's ETA. `WorkOrder.eta` is **NOT written** by the receiving
ETA flow; it is reserved for a future downstream per-WO arrival contract. Editing
one batch member's ETA in isolation is not an exposed operation.

**What divergence is meaningful.** ETA divergence is **per-row (per-line)**:
different lines in the same shipment legitimately arrive at different times — one
expedited, one backordered — while sharing the SO-group default. This is the only
divergence Rev 1 models, and it needs no batch split because the lines are already
distinct WOs/Batches.

**Retired rationale.** The prior spec justified per-WO ETA divergence with material
"released to WOs in stages" from a single line — a multi-allocation concept where
one line fed several unrelated WOs over time. The 1:1 constraint removes that case.
The old two-level Line-ETA-vs-WO-ETA propagation machinery (old RV-7/RV-8) reduces
to: SO-group ETA → per-row ETA (cascades to the row's member WOs); per-row edits do
not propagate up.

---

## Detail Panel — Process-Specific Section

The Receiving detail lives in the Process-Specific Section of the shared Detail
Panel — item 4, rendered between Routing Detail and Dependency Context per
`detail_panel_spec.md`. The panel is per-row, so the Supply Order identity is
stated explicitly here (no grouping inside the panel). The section is
internally organized into three sub-groups:

**Sub-group 1 — Supply Order (read-only):**
SO ID · Vendor · Order date · SO status · SO ETA

**Sub-group 2 — Receipt (the workhorse; management's control point):**

- Ordered qty (read-only)
- Received to-date (read-only) — `SupplyOrderLine.receivedQty`
- Receipt state (editable — routes through the mark-received state machine,
  never a naked setter)
- Partial reason (read-only: **Split Shipment / Backordered / Contact Vendor**; shown only when row is Partial) + optional note (read-only). Reason/note are editable from the grid, not from the panel
- WO ETA (editable; defaults from SO ETA; divergence flagged)
- Received at (timestamp; read-only once set)
- Staged state (Awaiting Staged / Staged; editable; appears only once Received.
  No "Staged by" field — single-operator assumption at this shop's scale)

**Sub-group 3 — Process Notes:**
Append-only, timestamped, attributed, scoped to the Receive step.

The prior spec's separate staging-destination field is dropped as redundant
with the adjacent Routing Detail section, which already shows the next step and
its destination. *Watch item:* if Routing Detail does not make the staging
destination clear enough in practice, a destination line returns to Sub-group 2
as a deferred concern.

---

## Row Indicators

Per `terminology_lock.md` Cluster 9, display order Red → Yellow → White:

- **Red** — Blocker (includes the HR7 under-demand blocker from a Short receipt)
- **Yellow** — Definition Change Flag
- **White** — Supply Order Exception (`hasException`). Structurally defined;
  operational surfacing in Receiving is **pending OD-1** (see Exception below)

---

## Exception (Deferred, Pending OD-1)

The Supply Order Exception backend — `hasException`, the White row indicator,
and per-lens applicability — is built and structurally present
(`terminology_lock.md` Cluster 9). Whether to surface it operationally in Rev 1
is an open within-Rev-1 timing decision (OD-1), anchored to Phase 9 close, when
the management views that lean on exception visibility most will exist to inform
the call. It is **not** a Rev 2 commitment; it is deferred, not absent.

In the Receive state machine, Short and Overage do **not** auto-create
Exceptions. The standard HR7 blocker carries the operational stop for a Short
receipt; Overage routes silently to stock. Exception, if surfaced, is a manual
procurement-side signal distinct from the operational Blocker — not an automatic
consequence of a quantity mismatch.

> Reconciliation note: `state_model.md` Object 5/6 previously described the
> white-flag / Purchasing-resurfacing overlay as "Rev 2." That language is stale
> and is corrected to "deferred pending OD-1" in the same cycle as this fold.

---

## Putaway

Putaway is the physical act of moving received goods to their destination once
receipt is confirmed. Destination follows routing context
(`terminology_lock.md` Putaway):

- Parts with further processing steps → the next process station for staging
- Finished purchased components with no further steps → project staging
- Excess → stock

**Hard rule:** finished purchased components that require no further processing
have their Distribution step completed at Putaway. They do not appear in the
Distribution Lens. For such a row, stamping `stagedAt` (acknowledging the
handoff to project staging) coincides with that Distribution completion.

---

## Material Substitutions

Out of scope for Rev 1. Receivers cannot substitute received material for the
originally-ordered material. If a vendor ships an alternate spec, the receiver
creates a Blocker on the affected WO and a manager handles the substitution
decision via Definition Change Flag workflows or other deliberate primitives.
(Once Exception surfacing is resolved under OD-1, a Supply Order Exception would
accompany the Blocker as the procurement-side signal.) A structured
substitution mechanism is Rev 2.

---

## Cancelled WO Handling

If a WO is Cancelled while its Receive step is still open:

- The WO disappears from the Receiving Lens immediately (terminal — excluded
  from operational visibility)
- The associated `SupplyOrderLineAllocation` remains in the system for vendor
  and historical records
- Under the 1:1 mapping, a Cancelled WO leaves its Supply Order line with no
  live Production Row. The buyer decides via the Purchasing Lens whether to
  cancel the line with the vendor or re-purpose it; the Receiving Lens does not
  auto-cancel Supply Orders or lines

---

## Definition Change Flag Awareness

If an associated WO carries an open Definition Change Flag (yellow indicator on
the row), the receiver should be aware the WO's definition changed since the
order was placed. Receivers do not resolve flags — that is a Manager/Admin
action — but the indicator is a signal to coordinate with the manager before
staging, especially where a material-spec or vendor change affects whether the
arriving material is still appropriate.

---

## Receipt Tracking (No Receipt Entity in Rev 1)

Rev 1 does not track structured receipt events. There is no active Receipt
workflow object, and the slip/invoice reference is not captured as a structured
field. The audit log captures every change to receive state — received-qty
updates, completion, staging — which provides the historical record without a
separate Receipt entity.

Shipment-level grouping for vendor analytics (e.g. "Vendor X consistently sends
partial shipments") is a Rev 2 concern; a Receipt table exists in the Rev 1
schema as a reference record and activates then.

---

## Hard Rules

| # | Rule |
|---|------|
| RV-1 | The Production Row (WO/Batch) is the receiver's primary object. The Supply Order is reference/grouping and drives no automatic state transitions |
| RV-2 | A Supply Order line maps to exactly one WO or Batch in Rev 1 (front-end 1:1). The backend `SupplyOrderLineAllocation` is retained for Rev 2 multi-allocation |
| RV-3 | A row stays in the lens until `stagedAt` is set; it does not exit on Receive-Complete. The exit gate is Staged |
| RV-4 | `stagedAt` is orthogonal to step state and does not gate Ready-derivation; the next step derives Ready at Receive-Complete regardless of staging |
| RV-5 | Received qty is entered at mark-received. Any downward entry (received < ordered) forces a Partial / Short choice |
| RV-6 | Partial holds the row incomplete with `CompletedQty` null (HR7 dormant); `receivedQty` accrues. The WO holds one state. A reason (Split Shipment / Backordered / Contact Vendor) is captured at Partial and stored as sub-status; reason + optional note are editable from the grid |
| RV-7 | Short completes the step with `CompletedQty` < Demand, firing the standard HR7 under-demand blocker automatically. Receive is not HR7-exempt |
| RV-8 | Overage completes silently; excess routes to stock at Distribution. No flag, no blocker |
| RV-9 | The card and detail panel are two entry points into one mark-received / mark-staged state machine, never independent setters |
| RV-10 | Cards group by Supply Order; the group header carries Vendor and Group ETA. SO-header ETA edits cascade to the SO's other rows; per-row ETA edits do not propagate up |
| RV-11 | Supply Order Exception is deferred pending OD-1 (Phase 9). Short/Overage do not auto-create Exceptions; HR7 carries the operational stop |
| RV-12 | Rev 1 tracks no structured Receipt entity; the audit log is the receipt record. Slip/invoice reference is not a structured field |
| RV-13 | Cancelled WOs are excluded from the lens; their allocations remain attached to historical records |

---

## Schema Implications

Most of this surface is already built; this fold is largely reconciling the
spec to it. Status of each dependency:

- `WorkOrderStep.stagedAt` — **built** (renamed from `distributedAt`)
- `SupplyOrderLine.receivedQty` — **built**, accrues received-to-date via
  `recordPartialReceipt`
- `SupplyOrderLineAllocation` junction table — **retained** (Rev 2
  multi-allocation); no Rev 1 surface use
- `CompletedQty` at `markReceived` — **pending build.** Wiring the
  accepted-arrived-qty at Receive completion (Full writes it; Short writes it
  < Demand to fire HR7; Partial leaves it null) is deferred to the Receiving
  surface rebuild, where the Full/Partial/Short/Overage cases are implemented
- `hasException` and related exception fields — **built**; operational
  surfacing deferred (OD-1)
- Receive `ProcessTypeSubStatus` set — **Split Shipment / Backordered / Contact Vendor**
  — seed (`prisma/seed.ts`) to be updated in step 2. The prior set (Partial / Requested
  Update / Delayed, itself corrected from "Expected / Delayed / Partial" in Cycle 1) is
  superseded by the partial-reasons model. Delay/late-order escalation is explicitly
  **out** of the sub-status model — an overdue ETA is self-evident and resolves into a
  new ETA or a Blocker (see ETA Model / Blocker escalation; deferred detail in DEFERRED.md)
- `AuditAction` `StepStaged` — **built** (renamed from `StepDistributed`)

---

## Design Notes

- Making the Production Row primary (not the Supply Order) aligns Receiving with
  every other execution lens and reflects that the unit of operational action is
  the Receive step, not the shipment. The SO earns its place as the grouping
  header — where shipment-level facts (vendor, ETA) actually live — without
  becoming the action surface.

- The Staged gate is the load-bearing new idea. Separating "the process is done"
  (Complete) from "the material has left my hands" (Staged) gives management
  real handoff-lag visibility and generalizes to every custody-bearing process.
  Keeping it orthogonal to step state — not a seventh StepState — is what lets
  Ready-derivation proceed normally while the row still shows on the worklist.

- Received-as-a-write (qty entered at mark-received) with a forced Partial/Short
  choice is what makes the HR7 wiring honest: the system never guesses whether a
  short arrival is "more coming" or "that's all," because that judgment changes
  whether `CompletedQty` is written and whether a blocker fires.

- Collapsing ETA to SO-header-plus-per-row-override removes the prior spec's
  propagation machinery. Under 1:1 there is no line-to-many-WO fan-out to
  reconcile, so the two-line rule is sufficient.

---

## Rev 2 Wishlist

- **Multi-allocation partial receipt** — one Supply Order line satisfying many
  WOs without batching, activated by material handling (schema foundation
  already present)
- **Supply Order Exception surfacing** — if OD-1 defers rather than includes,
  the white-flag / Purchasing-resurfacing overlay lands here
- **Downstream staging-lag indicator** — a consuming lens showing a row Ready
  but "material still in the prior process's hands," bundled with the Rev 2
  indicator subsystem
- **Receipt entity** for shipment-level tracking and vendor performance
  analytics
- **Material substitution mechanism** allowing receivers to record substitutions
- **Slip / invoice reference capture** as a structured field
