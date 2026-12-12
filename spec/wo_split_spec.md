# Tirion — WO Split Spec

## Purpose

WO Split is a Manager/Admin primitive that divides one Work Order into two WOs.
The original WO continues with reduced demand and its existing state intact;
a new WO is created with the carved-off demand and fresh routing progress.

WO Split is the system's mechanism for desynchronizing state across a portion
of work — when a manager needs to handle some units of a WO differently than
others. The split is permissive about the resulting state (managers shape it
within bounds), but the system enforces conservation rules so that no demand
or completed quantity is created or destroyed by the act of splitting.

The original WO continues with reduced demand and its existing production
state intact. The remaining demand transfers to the new WO, which starts
fresh and proceeds through normal execution.

---

## Where Split Lives

WO Split is one of five Manager/Admin edit primitives (Loss, Rollback,
Return to Stock, WO Split, Cancel). It is also one of four Resolution
Types for Blockers (per `blocker_spec.md`).

**As a primitive:** triggered from the Manager/Admin Primitives section of
the side panel (per `detail_panel_spec.md`). Available from any management
view (Project View, Operations Lens) where the side panel is active.

**As a Blocker resolution:** triggered from the Blocker Section of the side
panel when resolving a Blocker on a WO with a quantity issue. The split
mechanic is identical; the Blocker is auto-resolved when the split commits.

---

## Eligibility Rules

A WO is eligible for Split when ALL of the following are true:

| Condition | Reason |
|-----------|--------|
| WOStatus = `Open` | Unreleased WOs have no progress to split around; Cancelled is terminal |
| WO is not an Assembly | Splitting Assembly WOs has cascading implications on child WOs that are out of scope for Rev 1 |
| WO is not in a Batch | Batched WOs share state; splitting a member would desync the batch. Manager must remove from batch first |
| User has Manager or Admin role | Split is a management action |

A WO is NOT eligible for Split when:

- WOStatus = `Unreleased` — no progress to split around. The manager has
  other tools for adjusting Unreleased WOs (cancel + reissue, edit demand
  pre-release).
- WOStatus = `Complete` — Complete WOs cannot be split directly. The manager must
  first apply a Routing Rollback to return the WO to Open state, then split.
  (Supersedes earlier Blocker-first rule; see DECISION_LOG Entry 37 / DEVIATIONS.md.)
- WOStatus = `Cancelled` — terminal state.
- WO is an Assembly (`partType = Assembly`) — see Rev 2 Backlog.
- WO is a member of a Batch — standalone Split refuses batched WOs; manager
  must unbatch first via the Batch Editor (`batch_editor_spec.md`).
  **Exception (BE-6):** inside the Batch Editor, Split is available on batched
  members as **Split shortfall** — a member allocated less good quantity than
  its demand splits the difference off as a new WO (start step per WS-10).
  This is the only path to split a batched WO.

When eligibility fails, the Split action surfaces an explanatory message
indicating which condition blocks the action and (where applicable) the path
to resolve (e.g., "Apply a Blocker first" or "Remove from Batch [ID] first").

---

## Validation Rules (Hard Constraints)

The split modal enforces these constraints. The Confirm button is disabled
when any constraint is violated, with explanatory text indicating which rule
is unsatisfied.

| # | Rule | Reason |
|---|------|--------|
| WS-1 | New WO Demand > 0 | Split must carve off at least one unit |
| WS-2 | New WO Demand + Adjusted Demand on Original = Original pre-split Demand | Demand is conserved — the split does not create or destroy demand |
| WS-3 | Adjusted Demand on Original > 0 | Split must leave demand on the original; otherwise it's effectively a deletion, which uses the Cancel primitive |
| ~~WS-4~~ | ~~Adjusted Demand on Original ≤ Adjusted CompletedQty on Original~~ | **Superseded (Entry 37 / DECISION_LOG):** original is no longer "closed out" at split time; original continues with reduced demand and its existing state. This rule is not enforced. |
| ~~WS-5~~ | ~~New WO CompletedQty + Adjusted CompletedQty on Original = Original pre-split CompletedQty~~ | **Superseded (Entry 37 / DECISION_LOG):** new WO records no completed qty at creation; original completedQty is not modified during the split. Conservation of completedQty across the split is not enforced. |
| WS-6 | Both WOs: Planned Quantity ≥ Demand | Standard PQ rule; PQ is independently set per WO with no conservation requirement across the split |
| WS-7 | Note has been entered | Required for all primitives — captures the rationale for the split |

**Note on WS-4 / WS-5 (superseded):** These rules were written when the original
design called for "closing out" the original WO at split time — distributing
CompletedQty between both WOs so the original ended up at or below its
completed work. That design was superseded by Entry 37: the split is now a
demand-carve operation only. The original retains its completedQty and
continues executing. The new WO starts with completedQty = 0 and fresh
routing progress. Under-production conditions on either WO are handled by
the existing Blocker system post-split.

**Note on the New WO:** the new WO starts with completedQty = 0 and all
routing steps fresh (or Skipped/Ready per the manager-chosen start step rule).
No Blocker is auto-created at split commit. If the original had an open
Blocker and the split was initiated as a Blocker resolution, that Blocker is
resolved as part of the split (see "Blocker Auto-Resolution" section).

---

## Inheritance Rules

The new WO inherits the following from the original:

| Field | Inherited | Notes |
|-------|-----------|-------|
| `partId` | Yes | Same Part — split is for same-Part WOs only |
| `projectId` | Yes | Same Project |
| `parentWoId` | Yes | If original is a child component, new WO is also a child of the same parent Assembly. If original is top-level, new WO is also top-level (with new topLevelIndex — see below) |
| `topLevelIndex` | NO — fresh assignment | If original is top-level, new WO gets next available topLevelIndex per existing Add Top-Level Item logic |
| `routingTemplateDefinitionId` | Yes | Same routing template snapshot |
| `priority` | Yes | New WO inherits original's priority; manager can adjust post-split via standard inline edit |
| `dueDate` | Yes | Denormalized from Project; same Project means same due date |
| `WOStatus` | Always Open | New WO is always Open at creation, regardless of any other state inheritance — the new WO has fresh routing progress |
| `stockFulfillmentReviewedAt` | Yes (current timestamp if not already set) | Logically the new WO has been reviewed at the moment of split |
| `batchId` | NO | Split is blocked while batched; new WO is unbatched |

The new WO does NOT inherit:

- **Routing step progress** — new WO's WorkOrderSteps are created fresh.
  First step transitions to Ready immediately; all others are Waiting.
- **CompletedQty** — defaults to 0 unless manager explicitly assigns during
  the draft (subject to WS-5 conservation rule)
- **ScrapQty** — always starts at 0 for the new WO
- **Blockers** — new WO has no blockers at creation. If a blocker condition
  exists on the new WO post-commit (e.g., manually assigned CompletedQty
  creates inconsistency), the existing Blocker triggers fire normally
- **SupplyOrderLineAllocations** — new WO has no allocations. Material
  allocations remain attached to the original WO. If the new WO needs
  procurement, manager handles separately via Purchasing Lens / Supply Order
  management

The new WO inherits the following from any parent context (consistent with
inheritance from original):

- **Definition Change Flags** — if the original WO had open Definition
  Change Flags at split time, the new WO inherits a copy of each flag (same
  `changeType`, `changedEntityType`, `changedEntityId`, `changeAuditLogId`,
  `changeDescription`, `parentFlagId`). The original's flags remain attached
  to the original. Per `definition_change_flag_spec.md` BATCH-7.

---

## The Split Workflow

### Initiation

Manager clicks the Split action in the Manager/Admin Primitives section of
the WO's side panel. This is available from Project View, Operations Lens, and
any other management view that surfaces the side panel.

If triggered from a Blocker resolution context (Blocker Section in the side
panel, Resolution Type = WO Split), the workflow is the same except the
Blocker is auto-resolved when split commits.

The system performs eligibility checks. If the WO is ineligible, the modal
explains why and offers no further action.

If eligible, the system enters Draft View Mode.

### Modal Dialog (Rev 1)

> **Rev 1 simplification (DECISION_LOG Entry 36 / BUILD_ALIGNMENT.md):**
> The full Draft View Mode (inline grid editing with greyed-out rows, bright
> blue signaling, live validation) is deferred to Rev 2. Rev 1 uses a modal
> dialog from the side panel.

The Rev 1 Split modal collects three inputs:

| Field | Default | Required | Validation |
|-------|---------|----------|-----------|
| **Split quantity** (demand for the new WO) | — when from Primitives; `demand − partial` when from Blocker resolution | Yes | Per WS-1 and WS-2: must be > 0 and < original demand |
| **New WO start step** | First non-Complete, non-Skipped step on the original | Yes | Must be a step belonging to this WO's routing template |
| **Note** | — | Yes | WS-7: rationale for split |

Computed live and shown in the dialog:
- **Remaining demand** on original = original demand − split quantity
- **Steps to be inferred-skipped** = count of steps before chosen start step
- When in Blocker resolution context: "Also resolves the open blocker via WO Split" indicator; if partial recorded: displays the partial qty the held step will complete with

Validation feedback:
- Confirm ("Split WO") button is disabled when any constraint is violated
- Inline error text below the offending field

### Draft View Mode (Rev 2 Backlog)

The full inline draft view — greyed-out rows, bright blue signaling, two
emphasized rows as a paired unit, live re-computation of Adjusted Demand —
is deferred. See Rev 2 Backlog section below.

### Confirm

Clicking Confirm initiates an atomic transaction:

1. Original WO's `quantity` field reduced by `splitQty`
2. New WO record created with all inherited fields + `quantity = splitQty`,
   `completedQty = 0`, `batchId = null`, `stockFulfillmentReviewedAt = now`
3. New WO's WorkOrderStep records generated fresh from the routing template,
   starting at the manager-chosen start step (DECISION_LOG Entry 37):
   - Steps before chosen start step → Skipped (inferred), each with an auto-note
     "Not performed on this WO — created via split from WO-{id} at step {N}";
     one `InferredStepSkip` AuditLog entry per skipped step.
   - Chosen start step → Ready.
   - Steps after chosen start step → Waiting.
4. New WO's `topLevelIndex` atomically allocated from the project counter if
   the original is top-level; `null` if the original is a child component.
5. Definition Change Flags on original WO copied to new WO (per BATCH-7)
6. AuditLog entries written:
   - `WOSplit` action on original WO
   - `WOQuantityAdjusted` on original WO
   - `WOCreatedViaSplit` for new WO
   - `DefinitionChangeFlagInheritedViaWOSplit` for any flags copied to new WO
7. If `resolvesBlockerId` is set (split initiated as Blocker resolution):
   Blocker resolved per "Blocker Auto-Resolution" section above, including
   held-step handling (partial complete or preBlockerState restore) and
   `BlockerResolved` AuditLog entry.

After commit:
- Draft View Mode exits
- View refreshes to show both WOs in their post-split state
- Other rows return to full visibility
- Toast confirms: "Split complete. Original WO [ID] adjusted to Demand [X];
  new WO [ID] created with Demand [Y]."

### Cancel

Clicking Cancel discards the draft. No state changes occur. Draft View Mode
exits and the original view returns to normal. No AuditLog entries are
written for cancelled splits.

---

## Post-Split State Considerations

Both WOs proceed through normal execution after the split. The following
behaviors apply naturally without special handling:

### Original WO Post-Split

- Continues with its existing state (current step state, batch membership
  if applicable... wait, batched is blocked — disregard, no batch)
- Existing Blockers continue (split does not auto-resolve unrelated Blockers
  on the original)
- Existing Definition Change Flags continue
- Existing SupplyOrderLineAllocations continue
- Continues to be visible in whatever execution lens is appropriate to its
  current step

If the original's Adjusted Demand equals its CompletedQty exactly, the
manager can mark the WO Complete via standard step completion. The system
does not auto-Complete the WO — that's a manager decision via existing
workflow.

If the original's Adjusted Demand is less than its CompletedQty, the WO
will surface overage at Distribution per the standard overage handling.

### New WO Post-Split

- Appears in execution lenses immediately (WOStatus = Open, start step Ready)
- Steps before the chosen start step are Skipped; operator begins at the start step
- Operator can begin work on the start step using standard execution flow
- If manager assigned CompletedQty during the draft, the new WO's recorded
  CompletedQty is non-zero but routing steps are all fresh — this is an
  inconsistency the existing system handles via Blocker triggers if applicable
- Definition Change Flags inherited from original need separate resolution
  (manager treats them as new flags requiring decision)
- No SupplyOrderLineAllocations — manager handles procurement separately if
  needed

### Top-Level WO Split

If the original WO is top-level (`parentWoId = null`, `topLevelIndex` set):
- New WO is also top-level
- New WO gets next available topLevelIndex per existing Add Top-Level Item
  logic (the next sequentially available number, not reusing prior suffixes)
- Top-Level Reference display shows them as distinct items (e.g., original
  is "98324.02", new is "98324.07" if .07 is next available)
- Project Status auto-transition logic counts both as separate non-Cancelled
  WOs that must complete before Project transitions to Complete

### Child Component WO Split

If the original WO is a child component (`parentWoId` set):
- New WO is also a child of the same parent Assembly (same `parentWoId`)
- The parent Assembly's child WO count increases by one
- The parent Assembly's readiness math denominator increases by one (was
  N/M, becomes N/(M+1))
- This may change the parent Assembly's readiness state (if it was Ready
  with the original about to complete, it may now need both the original
  AND the new WO to complete before being Ready)

This is operationally honest — the parent Assembly literally needs both
produced pieces to make sense. The manager should be aware that splitting a
component creates a new dependency on the parent.

---

## Blocker Auto-Resolution When Split Initiated as Resolution

Split auto-resolves a Blocker **only** when it is explicitly invoked as a
Blocker resolution (the UI passes `resolvesBlockerId` to the primitive). A
plain split from the Primitives section — with no `resolvesBlockerId` — never
touches any Blocker on the WO, even if one is open.

### When resolvesBlockerId is passed

The API validates that `resolvesBlockerId` matches the WO's actual open
Blocker (409 Conflict if mismatched or no open Blocker exists).

The held step's outcome depends on whether the Blocker recorded a partial
CompletedQty:

**Partial recorded (`completedQty` is non-null on the Blocked step):**
- The held step is restored to `Ready` state.
- `completeStepAndAdvance` is called with the recorded partial qty.
- If the Blocked step was the WO's last step, the original WO transitions to
  `Complete` as part of the split commit.
- The parent Assembly's first step readiness is recomputed (child completion
  may promote it from Waiting → Ready per the standard cascade).

**No partial (`completedQty` is null on the Blocked step):**
- The held step is restored to `preBlockerState` (the state it held before
  the Blocker was raised, e.g. `Ready` or `Started`).
- No step completion fires; original WO status is unchanged.

In both cases:
- The Blocker is resolved with `resolutionType = WOSplit`, `resolutionNote` =
  the split note, `resolvedAt` = commit timestamp, `resolvedByUserId` = acting user.
- One `BlockerResolved` AuditLog entry is written (entity-scoped to the
  Blocker's entity, same as all Blocker resolutions).
- The new WO does **not** inherit the Blocker.

### Unrelated Blockers

If the original WO has other open Blockers beyond the one identified by
`resolvesBlockerId`, they remain open and require separate resolution. Split
never auto-resolves more than the one Blocker explicitly named.

---

## Permissions

| Action | Operator | Lead | Manager | Admin |
|--------|----------|------|---------|-------|
| See Split action in side panel | — | — | ✓ | ✓ |
| Initiate Split | — | — | ✓ | ✓ |
| Confirm Split | — | — | ✓ | ✓ |
| Cancel Split (during draft) | — | — | ✓ | ✓ |

Operators and Leads do not see the Split action. If they encounter a
situation requiring split, they escalate to a Manager.

---

## Hard Rules Summary

| # | Rule |
|---|------|
| WS-1 | New WO Demand > 0 |
| WS-2 | New WO Demand + Adjusted Demand on Original = Original pre-split Demand (Demand conservation) |
| WS-3 | Adjusted Demand on Original > 0 (split must leave demand on original) |
| ~~WS-4~~ | ~~Adjusted Demand on Original ≤ Adjusted CompletedQty on Original~~ — **superseded (Entry 37)**: split is demand-carve only; original retains its completedQty |
| ~~WS-5~~ | ~~New WO CompletedQty + Adjusted CompletedQty on Original = Original pre-split CompletedQty~~ — **superseded (Entry 37)**: new WO starts with completedQty = 0; no conservation rule enforced |
| WS-6 | Both WOs: Planned Quantity ≥ Demand (no conservation rule for PQ across split) |
| WS-7 | Note required for split commit |
| WS-8 | Split is blocked on Unreleased, Complete, Cancelled, Assembly, and Batched WOs. Exception: batched members may be split inside the Batch Editor only (`batch_editor_spec.md` BE-6) |
| WS-9 | Complete WOs are rejected; manager must Roll Back to Open first (via Routing Rollback) before splitting. Supersedes earlier rule requiring a Blocker first. |
| WS-10 | New WO is Open with fresh routing progress. Manager chooses the start step (DECISION_LOG Entry 37); steps before chosen start step are Skipped (inferred); start step is Ready; later steps are Waiting. |
| WS-11 | New WO inherits Definition Change Flags as copies; original retains its own flags |
| WS-12 | New WO does NOT inherit Blockers, SupplyOrderLineAllocations, or routing progress |
| WS-13 | Split commits are atomic: original adjustments, new WO creation, step generation, flag copying, audit logging, and Blocker auto-resolution (if applicable) all in one transaction |
| WS-14 | Top-level WO split: new WO gets next available topLevelIndex; appears as a new top-level item |
| WS-15 | Child component WO split: new WO inherits same parentWoId, increasing parent Assembly's child count and modifying readiness math |

---

## Schema Implications

This spec does not require new schema fields beyond what already exists. WO
Split uses existing fields:
- `WorkOrder.quantity` (modified on original, set on new WO)
- `WorkOrder.completedQty` (potentially modified on both)
- `WorkOrder.plannedQuantity` (potentially modified on both)
- `WorkOrder.parentWoId` (inherited)
- `WorkOrder.topLevelIndex` (fresh on new WO if top-level)
- `WorkOrder.routingTemplateDefinitionId` (inherited snapshot)
- `WorkOrder.stockFulfillmentReviewedAt` (set on new WO)

New AuditAction seed entries needed (additions to existing AuditAction lookup):
- `WOSplit` — the split action on the original WO
- `WOCreatedViaSplit` — distinguishes split-created WOs from compile-created
  WOs in audit trail
- (`WOQuantityAdjusted` and `DefinitionChangeFlagInheritedViaWOSplit` already
  exist or are part of the reconciliation pass schema additions)

These should be added to `schema.md` AuditAction seed table.

---

## Design Notes

- The split is intentionally narrow in scope. The system enforces conservation
  (Demand and CompletedQty totals preserved) and protects the original WO
  from split-induced Blocker state. Everything else is the manager's decision,
  with downstream rules (under-production Blocker, Distribution overage)
  handling consequences naturally

- The "permissive system, thoughtful manager" principle applies. The system
  doesn't try to validate every possible inconsistency the manager might
  create. If the manager assigns CompletedQty to the new WO that creates a
  Blocker condition, the system flags it post-commit via existing rules

- The Draft View Mode reuses the visual conventions established in Batching
  Lens (other rows greyed, focused rows fully emphasized, bright blue for
  modified values). This keeps the interaction model consistent across
  manager surfaces

- Splitting requires an Open WO with progress. The exclusion of Unreleased,
  Complete, and Cancelled WOs reflects the use cases: split is for taking a
  WO that's mid-execution and dividing it. WOs without progress (Unreleased)
  or with terminal status (Complete, Cancelled) require different tools

- The Complete-WO-via-Blocker requirement is intentional. It forces an
  explicit "I'm reverting this Complete WO into operational state because of
  [issue]" record before the split. Without the Blocker requirement, splits
  could be applied to Complete WOs silently, losing the audit context

- Assembly WO split exclusion is significant. Splitting an Assembly mid-
  flight has implications for child WOs (do they re-allocate? does the new
  Assembly need new child WOs generated?) that exceed Rev 1 scope. Managers
  who need to handle Assembly modifications use other primitives (Component
  Added flag resolution, Cancel + Component Added) per `definition_change_flag_spec.md`

- Batched WO split exclusion (manager must unbatch first) reflects the
  underlying principle that batches share state. Splitting a batched member
  would desynchronize the batch — and the only reason to split is to
  desynchronize state. So the system requires explicit unbatching first

- The new WO's WOStatus = Open is the only valid initial state. The new WO
  has fresh routing progress; it's by definition past planning (Stock
  Fulfillment, Batching Confirm). Treating it as anything other than Open
  creates inconsistency with its routing state

---

## Rev 2 Backlog

- **Draft View Mode** — Inline grid editing with greyed-out rows, bright blue
  signaling for changed values, live Adjusted Demand / Adjusted CompletedQty
  computation. Rev 1 uses the modal dialog. See DECISION_LOG Entry 36.
- **Assembly WO Split** — Splitting an Assembly mid-flight requires handling
  child WO implications (re-allocation? auto-generation of child WOs for the
  new Assembly?). Out of scope for Rev 1
- **Add WIP WO to Existing Batch** — currently batched WOs are formed only
  via Batching Lens Confirm or Batch Editor restructuring. Allowing a WIP
  WO (post-Batching-Confirm) to join an existing batch would smooth some
  workflows but adds complexity. Worth considering as a Rev 2 enhancement
- **SupplyOrderLineAllocation splitting** — Rev 1 allocations stay attached
  to the original WO. Rev 2 material handling improvements may include
  proportional or user-specified splitting of allocations
- **Split with state inheritance** — currently new WO always starts fresh.
  Future enhancement could allow the new WO to inherit specific routing
  progress states from the original (proportional inheritance, or user-
  specified state per step)

---

## Open Items for Reconciliation

- **Schema:** add `WOSplit` and `WOCreatedViaSplit` to AuditAction seed
- **Detail Panel spec:** Cancel and WO Split are both listed as Manager
  primitives; verify ordering and presentation
- **Blocker spec:** ensure WO Split as Resolution Type cross-references this
  spec (currently references "the WO Split workflow" which is now defined here)
- **Project View spec:** add WO Split to the State Edits triggers list
  (currently lists Cancel but not Split)
