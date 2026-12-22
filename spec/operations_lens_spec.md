# Tirion — Operations Lens Spec (Foreman View)

**Owner decisions applied 2026-12-05.** See DECISION_LOG.md Entry 11.

## Purpose

The Operations Lens provides a real-time, high-level view of production flow across
the shop. It is the manager's primary action surface for processes whose operators
don't use the tool (Weld, Paint, Blacken) and for sorting out cross-process issues.
It enables foreman-level decisions about load balancing, bottlenecks, and
coordination without requiring deep navigation into individual process lenses.

This view shows reality, not a schedule. The default sort, not a filter, surfaces
what needs attention. Filters exist to narrow on demand.
The system does not enforce a concept of "today."

---

## Visibility Rules

A Production Row appears in the Operations Lens when ALL of the following
are true:
- WOStatus IN (`Open`, `Complete`)
- Parent Project is Active or Complete (not Archived)
- WO is not Cancelled
- WO is not Unreleased

**Open WOs** are the operational focus — work that's in flight. **Complete WOs**
remain in the lens until their project is Archived. They are hidden by default
(Show Complete toggle, default off) and shown when the toggle is on.

A Production Row leaves this lens when:
- The WO is Cancelled (terminal state — excluded from operational visibility), OR
- The WO is Unreleased (not yet entered execution), OR
- The parent Project is Archived

Cancelled and Unreleased WOs are excluded from this lens entirely.

---

## Row Model

Each row represents a **Production Batch** (primary) or a lone **Work Order**
(fallback when unbatched). Batches are the primary execution unit.
Cancelled batch members are excluded from batch aggregates.

Default grouping: **Current Process** (see Grouping section).
Default sort within groups (and flat view): **Blocked → Ready → Priority (ascending,
nulls last) → Due Date (ascending, nulls last) → Reference ID ascending**.

---

## Grid Columns

| Column | Notes |
|--------|-------|
| Reference ID | Batch ID or WO ID |
| Part / Assembly Name | |
| Priority | Decimal(6,1); lower = more urgent; null = no priority |
| Due Date | |
| Project Due Date | Earliest due date among projects contributing to this batch/WO |
| Planned Quantity | `effectivePlanned` — same function used by all process lenses |
| Demand Quantity | Sum of non-Cancelled member WO.quantity |
| Current State | Ready, Started, Blocked, etc. |
| Sub-State | Sub-status dropdown value + note |
| Last Activity Date | Most recent state change across members |
| Routing Grid | Full path; uses Project View routing display (compact/expanded modes, shared step-state vocabulary in `lib/routing/step-visual.ts`). Consistent with AF-6 |
| Indicators | Row Indicators per `terminology_lock.md` Cluster 9: Red Flag (Blocker), Yellow Flag (Definition Change Flag), White Flag (Supply Order Exception). Display order: Red → Yellow → White |
| Assembler Review Flag Indicator | Distinct icon if Assembly WO has open Assembler Review Flag (Assembly WOs only) |

---

## Routing Grid

The routing grid is the signature feature of this view. It provides forward-looking
visibility of where work is going without requiring navigation to individual lenses.

**Rules (AF-6):**
- Full routing path always displayed (no forward-only or maximum-column limit)
- Uses the same compact/expanded mode toggle as Project View
- Each step uses the shared step-state vocabulary from `lib/routing/step-visual.ts`
- Each cell is color-coded by ProcessType (same color palette throughout the system)
- Anchor alignment works identically to Project View when an anchor is selected

The crescent left-edge color pattern identifies the current process type on each row.

---

## Filtering

### Default Mode (Global Operations)

By default, **no filters are active**. The lens shows all visible rows (per visibility
rules above, with Show Complete defaulting to off). The default sort (Blocked → Ready
→ Priority → Due Date) surfaces what needs attention without filtering anything out.

Priority and Due Date filters exist as user-set filters whose default is None (no
filtering). Activating them narrows the visible set; they are not on by default.

### Project Focus Mode

Activated by selecting a Project ID. When set, **overrides priority and due-date
filters only** — shows rows whose projectIds include the selected project, regardless
of priority or date, but showComplete and anchor filters still apply.
Used for delivery readiness checks and project-specific coordination sweeps.

### Available Filters (all off by default)

- **Show Complete** — toggle, default off. Reveals Complete rows.
- **Filter by Current Process** — multi-select of process codes
- **Filter by State** — Blocked | Ready | Started | Waiting | null
- **Priority ≤ N** — user-set threshold; null = no filtering. Rows with null
  priority are excluded when this filter is active.
- **Due within N days** — user-set window; null = no filtering. Rows with null
  due date are excluded when this filter is active.
- **Pending Definition Changes** — show only rows with open Definition Change Flags
- **Open Supply Order Exceptions** — show only rows with active Supply Order Line Exceptions
- **Open Assembler Review Flags** — show only Assembly rows with open Assembler Review Flags.
  Useful for manager review sweeps before project archival or routine quality oversight.
- **Search** — case-insensitive substring filter over refId, partNumber, partName,
  projectNumbers. FILTER mode: non-matching rows are removed (not dimmed).

### Sort Options

The default sort is Blocked → Ready → Priority → Due Date as noted under Row
Model. Additional sort options available via column header click:

- **Priority** — sorts by decimal priority value (1.5 sorts between 1 and 2)
- **Due Date** — ascending (nulls last)
- **Project Due Date** — groups work by delivery commitment
- **Readiness Deficiency** — sorts Assembly rows by the magnitude of their readiness
  gap (descending = most deficient first). Non-Assembly rows are neutral (sort after).
  Useful for identifying which assemblies are furthest from readiness.
- **Last Activity Date** — surfaces stale work (rows that haven't moved recently)
- **Part Number** — alphabetical
- **Reference ID** — alphanumeric

---

## Anchor and Filter

Operations Lens supports the Anchor + Filter system per
`anchor_filter_spec.md`. The anchor selector is in the view-shaping controls
section.

**Selections:** None + 9 process anchors (Purchase, Receive, Machine, Weld,
Blacken, Paint, 3D Print, Assemble, Distribution). All Rev 1 ProcessTypes
are anchor-eligible.

**Filter options when anchor is active** (mutually exclusive):
- None
- Anchor Pending
- Ready for Anchor
- Waiting for Anchor
- Includes Anchor

See `anchor_filter_spec.md` for full filter taxonomy.

**Row treatment (flat view):**
- Anchor active, filter None: all rows shown; rows where the anchored process
  doesn't appear in routing are de-emphasized (isAnchorDimmed flag). No BOM
  ancestor logic — Operations Lens rows are flat.
- Anchor active, filter set: rows where the filter doesn't match are excluded.

**Interaction with default sort:**
The Operations Lens default sort (Blocked → Ready → Priority → Due Date)
continues to apply when an anchor is active. Anchor changes the visual
layout of the routing column but not the row ordering. Combined with the
"Ready for Anchor" filter, this surfaces the most-actionable work for the
anchored process at the top of the list.

**Interaction with grouping:**
When an anchor is selected, the group containing the anchored process expands
by default; other groups display per their normal collapsed/expanded state.

**Anchor + filter as the manager's working surface for all processes:**
The Operations Lens is the primary action surface for processes whose operators
don't use the tool (Weld, Blacken, Paint). All 9 Rev 1 ProcessTypes have
dedicated execution lenses (built in Phase 7–8). For non-lens-operator processes,
the Operations Lens with anchor + filter serves as the coordination surface —
managers anchor on the relevant process, filter to "Ready for Anchor" to see
actionable work, and update state via inline edits as work happens (based on
verbal updates from Weld/Paint operators or vendor knowledge for Blacken).

---

## Grouping

**Group-by toggle:** Current Process | None. Default: **Current Process**.

When grouped by Current Process:
- One group per currentProcessCode in process-type display order
- "Complete" group last (for rows with no active step)
- Each group header shows: process name, row count, blocked count
- Groups are collapsible
- Column sorts apply within groups

When groupBy = None:
- Flat list; sorts apply across all rows

---

## Side Panel

Selecting a row opens the shared detail side panel (see `detail_panel_spec.md`).
The Operations Lens is the **manager's primary action surface**, not a read-only
context view. From this panel, managers can:

**Inline edits (direct, without modal):**
- Priority — decimal value, lower = more urgent
- Sub-status — dropdown of process-specific values + note field
- Vendor — vendor override dropdown

**Current-step forward action:**
- When the active step is a process with a dedicated lens (Machine, Weld, Blacken,
  Paint, 3D Print, Assemble), the panel dispatches a step-complete action to the
  same service the process lens uses. No duplicate service logic.
- Purchase and Receive steps: link to their respective lenses (state there is driven
  by supply-order and receipt records; not directly actionable from here).
- Distribution step: opens the Distribution lens allocation flow or links there.

### Current-Step Action Table (as built, Phase 9 Workstream 2)

Action control is rendered inside the Current Step cell. Dispatch is by
`currentStep.processCode × currentStep.state`.

| processCode | state=Ready | state=Started | state=Waiting | state=Blocked |
|-------------|-------------|---------------|-----------------------|---------------|
| MACHINE     | Start (1-click) | Complete (dialog: goodQty, scrapQty) | — | Resolve… |
| PRINT_3D    | Start (1-click) | Complete (dialog: goodQty, scrapQty) | — | Resolve… |
| ASSEMBLE    | Start (1-click) | Complete (dialog: goodQty, scrapQty) | — | Resolve… |
| WELD        | Start (1-click) | Complete (dialog: goodQty, scrapQty) | — | Resolve… |
| PAINT       | Complete (dialog: goodQty, scrapQty) | — | — | Resolve… |
| BLACKEN     | Send (dialog: sentQty) | Receive (dialog: receivedQty) | — | Resolve… |
| DISTRIBUTION | Link → /distribution | — | — | Resolve… |
| PURCHASE    | Link → /purchasing | — | — | Resolve… |
| RECEIVE     | Link → /receiving | — | — | Resolve… |

Dialog defaults: goodQty = demand, scrapQty = 0, sentQty = demand, receivedQty = demand.
Validation: goodQty ≥ 0; sentQty > 0; receivedQty ≥ 0.

**Shortfall hold (Complete dialogs):** when goodQty is below demand, the dialog requires a
note (category optional) and the confirm button reads "Hold with shortfall". The step is not
completed: the good and scrap counts are recorded as a partial, the step is held in Blocked
under a shortfall blocker, and downstream steps stay Waiting (DECISION_LOG Entry 23). For a
batch, the partial is recorded in `ProductionBatchStepRecord`, not on a member's step
(DECISION_LOG Entry 50). Paint follows the same rule (Entry 50).

**Blocked steps:** "Resolve…" shows for every process and opens the detail panel at its Blocker
section. When the blocker is cleared, the user picks the step's state, with its state before the
blocker pre-selected (DECISION_LOG Entry 15).

Shared `StepQuantityDialog` (`components/lens/step-quantity-dialog.tsx`) is config-driven
with three variants: `complete`, `send`, `receive`.

Batch rows: `memberWorkOrderIds[0]` passed as `workOrderId`; server cascades to all batch members.

Refresh: OV wrapper hooks in `lib/api/operations-view.ts` invalidate `operationsViewData`
and `projectViewData` after each mutation.

**Corrective / backward moves** (Rollback, Loss, un-complete) and **blocker
management** are handled via the state-edit modal (Workstream 3).

Per the Detail Panel spec, routing steps in the Routing Detail section are
clickable — the manager can click any step to swap the Process-Specific Section
to that step's view, enabling cross-process visibility (e.g., looking at a WO
in Machining and clicking the Purchasing step to review what was ordered).

Editability follows the standard rules per the Detail Panel spec — Complete
steps are read-only (historical preservation); active and future steps are
editable subject to permission.

---

## Key Outcomes

- Immediate visibility of shop load by process
- Identification of bottlenecks and blocked work
- Awareness of downstream pressure (upcoming steps)
- Keep state current for processes whose operators don't use the tool
- Support for rapid manager decision-making without deep navigation

---

## Design Notes

- Must remain scannable at 200+ rows. Row density is a feature, not a problem.
- Routing columns must not visually dominate the primary state reading.
  State and priority are the most important columns — routing provides context.
- Color key for process types should be accessible from this view (legend or
  hover tooltip).
- The view should feel like a live production board, not a report.
