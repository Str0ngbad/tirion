# Tirion — Machining Lens Spec

## Purpose

The Machining Lens supports execution of machining work orders in a priority-driven
shop environment. It allows machinists and production managers to identify ready work,
execute operations, record completion quantities, and escalate blockers.

Machining operates as a priority-driven queue, not a rigid schedule. Machinists
choose work by balancing part priority, machine availability, setup efficiency,
unattended runtime, and operator bandwidth.

---

## Primary Users

- **Machinist** — executes work and reports completion
- **Lead Machinist** — may adjust machine assignments or time estimates
- **Production Manager** — manages priorities and resolves blockers

---

## Visibility Rules

The Machining Lens operates as a **pipeline view**: rows appear as soon as the
Machine step is in Waiting, Ready, or Started state, so production managers can
see what is coming before it is executable. This differs from lenses that show only
the active step (Purchasing, Receiving).

A Production Row appears in the Machining Lens when ALL of the following are true:
- WOStatus = `Open`
- The WO has a Machine step whose state is `Waiting`, `Ready`, or `Started`
- Parent Project is Active (not Archived)
- WO is not Cancelled

**State meanings in this lens:**
- **Waiting** — upstream steps are not yet complete; material may still be in
  purchasing or receiving. The row is a planning row: all fields are read-only
  (no Start action). Waiting rows are hidden by the "Include Waiting" toolbar toggle
  when operators want to see only executable work.
- **Ready** — all prior steps are complete; the Machine step can begin. Start action
  is available.
- **Started** — machining is in progress. Complete and Block actions are available.

**Toolbar toggle — Include Waiting (default ON):** When ON, Waiting rows are
visible alongside Ready and Started. When OFF, Waiting rows are hidden client-side.
The toggle default is ON because production managers use this lens for queue planning.
Machinists who want only actionable work toggle it OFF.

A Production Row leaves this lens when:
- The Machine step is marked Complete (advances to next step), OR
- The Machine step is Skipped (e.g., cascade-skip from upstream Fulfill from
  Stock — handled in Stock Fulfillment, not here), OR
- The WO is Cancelled (terminal state — excluded from operational visibility)

**Blocked state (Phase 9):** A Blocked Machine step is excluded in Rev 1 because the
blocker subsystem is not yet built. Once Phase 9 lands, Blocked rows will be added
here (see BLOCKER_SEAMS.md Machining section).

Cancelled WOs are excluded from this lens entirely.

---

## Row Model

Each row represents a Work Order (or Production Batch) at the Machining
process step. The Production Batch is the unit when the WO is batched; the
WO is the unit when standalone.

---

## Grid Columns

| Column | Default Visible | Notes |
|--------|-----------------|-------|
| Part Number | Yes | |
| Part Name | Yes | |
| Project ID | Yes | |
| Quantity | Yes | WO demand quantity |
| Raw Material Spec | Yes | Combined: `stockSize materialSpecName` from Part's stockSize + MaterialSpec |
| Length | Yes | Part's blankLength (per-piece blank length) |
| Proc Type | Yes | Part's ProcurementCategory name |
| Next Process | Yes | Process step after Machine in the routing (ProcessTypeChip, xs size) |
| Material Allocated | No | Whether material is reserved for this WO |
| Material ETA | No | If material not yet received |
| Purchasing / Receiving Status | No | Upstream state context |
| Priority | Yes | Global WO priority |
| Due Date | Yes | |
| Process State | Yes | Waiting / Ready / Started / Blocked; actions gated by state (see Operator Actions) |
| Process Sub-Status | No | Operator context within a state |
| Flag Indicator | Yes | Row Indicators per `terminology_lock.md` Cluster 9: Red Flag (Blocker), Yellow Flag (Definition Change Flag). White Flag (Supply Order Exception) does NOT apply in this lens. Display order: Red → Yellow |

**Deferred to Rev 2:** Machine Required, Machine Assignment, Setup Time Estimate (engineering + operator revision), Machining Time Estimate (engineering + operator revision). These machine-scheduling fields require a scheduling subsystem not in Rev 1 scope.

The left-edge crescent color identifies this as a Machining row (consistent
process type color throughout the system).

---

## Process State Model

| State | Meaning |
|-------|---------|
| Waiting | Prior routing steps not yet complete |
| Ready | All prior steps complete; work can begin |
| Started | Machining in progress |
| Complete | Machining step finished; quantity recorded |
| Blocked | Cannot proceed — blocker created |

---

## Operator Actions

**State transitions (in grid or side panel):**
- Waiting → no transition available (read-only planning row; Start is gated to Ready)
- Ready → Started (begin setup/machining)
- Started → Complete (opens completion dialog)
- Started → Blocked (opens blocker creation)

**Sub-status updates:**
- Free text field updated directly in grid or side panel
- Common values: Setup, Running, Complete, Hold for QA, Hold for Next Setup
  (per `seed_data_spec.md` Machine sub-status seed)
- These do not trigger state changes — they are operator context within a state

---

## Completion Dialog

When marking a step Complete, the operator must enter:
- **Quantity Completed** — good parts produced
- **Quantity Scrapped** — defective parts (logged but do not satisfy demand)

**Validation:**
- CompletedQty must meet or exceed WO demand quantity
- ScrapQty cannot satisfy demand — only good parts count
- If production stops mid-run due to issues, use Blocked state instead of Complete

---

## Side Panel — Process-Specific Section

The shared Detail Panel structure (per `detail_panel_spec.md`) handles
Header, Status, Routing Detail, Dependency Context, Batch Context, Pending
Definition Changes, Blocker Section, WO-level Notes, and Actions.

This lens's Process-Specific Section content (rendered between Routing Detail
and Dependency Context per the shared structure):

| Field | Editability | Notes |
|-------|-------------|-------|
| Operator Assignment | Editable | Optional — who's running this WO (WorkOrderStep.assignedUserId) |
| Process Sub-Status | Editable | Per ProcessTypeSubStatus seed |
| Previous Production History (collapsed by default) | Read-only | How many of this Part have been made before, when, by whom |
| Process Notes | Editable, append-only | Free text; timestamped and attributed; newest at top. Scoped to the Machining step |

**Deferred to Rev 2:** Machine Required (read-only from template snapshot), Machine Assignment (editable, specific machine within type), Setup Time Estimate (engineering read-only + operator revision), Machining Time Estimate (engineering read-only + operator revision), Engineering Notes (read-only from template snapshot). These fields require a scheduling subsystem not in Rev 1 scope.

**Revision Information:** dropped from Rev 1. Adds value only alongside features that aren't in Rev 1 scope (formal engineering change control).

---

## Blocker Model

If machining cannot continue due to an external issue (tool failure, material defect,
missing drawing, design issue, etc.), the row enters Blocked state.

Creating a blocker requires:
- A note describing the issue (required)
- Category: Local or Escalated

Clearing a blocker requires a resolution note. See `blocker_spec.md` for full
blocker creation and resolution workflows.

---

## Lens Pattern

The Machining Lens is built after the Purchasing (Phase 6) and Receiving (Phase 7)
lenses and conforms to the execution-lens pattern they established. It does not
introduce a new pattern.

Machining-specific content beyond the shared lens structure (Rev 1 scope):
- Operator Assignment (grid column + side panel)
- Process Sub-Status (grid column + side panel)
- Previous Production History (side panel, read-only, collapsed by default)

Deferred to Rev 2: machine-scheduling fields (Machine Required/Assignment,
Setup/Machining Time Estimates, Engineering Notes) — see Grid Columns and
Side Panel sections above.

---

## Design Notes

- Visual density is a feature. Machinists scan for their next job — the grid
  must be readable at a glance.
- Process state is communicated with icons or colored indicators, not just text.
- Completed rows are greyed out or hidden (toggle available).
- Blocked rows show a clear warning indicator — they should not blend in.
- The routing step indicator (crescent left edge) uses the Machining process
  type color consistently.
- Setup and cycle time estimates serve as planning reference, not enforcement.
  The system captures both original estimates and operator revisions for
  future improvement of estimates over time.
