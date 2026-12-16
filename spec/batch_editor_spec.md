# Tirion — Batch Editor Spec

**Status:** Approved (owner, 2026-12-12)
**Supersedes:** `blocker_spec.md` § Batch Adjustment Workspace (Core Design Decisions,
Interaction Model, Workspace Layout, Validation) — that section is reduced to a pointer
to this spec. Unifies the Batch Adjustment Workspace with the Batch Editor (OD-6).
**Amends:** `batching_lens_spec.md` § Quantity Rules (Case 3 narrowed; shared join rule).

---

## Purpose

The Batch Editor is the Manager/Admin workspace for reshaping an Open Production Batch
after Batching Confirm. Batches need reshaping when the calculus of what makes sense to
work through together changes:

- **Urgency changes** — one member must be fast-tracked; others can wait.
- **Production problems** — scrap or shortage leaves the batch short of its demand.
- **Material problems** — a delayed or failed supply means part of the batch can't proceed.

The editor is the batch counterpart to WO Split. It operates on a working draft; nothing
commits until the manager confirms.

---

## Entry Points

One workspace, two ways in:

| Entry | Context | On commit |
|-------|---------|-----------|
| Batch detail panel → Primitives → **Edit Batch** | No blocker required. Used when the person with the information is also the one who decides (e.g., a vendor call taken by the manager) | No blocker effect unless the manager marks a unit as needing a decision |
| Blocker section → Resolve → **Batch Adjustment** | Batch has an open blocker. Used when someone surfaced the problem (typically Purchasing/Receiving) and management decides the response | The blocker stays on the source batch and follows every removed member (see Blockers). Each resulting unit's blocker is resolved only by an explicit manager action |

Manager/Admin only. Not available from operator station views.

### Eligibility

- Batch status Open or Blocked (not Complete, not Dissolved).
- Batch members satisfy the uniform-state invariant (OD-9); the editor refuses to open on
  a batch that fails it (assert-and-fail, same as everywhere else).

---

## Draft Model

- The workspace holds a working draft. Exiting without confirming discards it. No AuditLog
  entries for discarded drafts.
- Interaction reuses the Batching Lens Composition Column model: member WOs are chips;
  containers are the source batch, other eligible batches, new-batch rows, and standalone.
  Bright blue marks draft modifications; ineligible destinations grey out during placement.
- All derived values (demand, priority, due date) recompute live per container.
- Validation is live; Confirm is enabled only when every rule below is satisfied.

---

## Member Actions

Each member WO in the draft can be:

| Action | Result |
|--------|--------|
| **Keep** | Stays in the source batch |
| **Remove** | Leaves the batch to standalone, a new batch, or an existing batch (see Join Rule) |
| **Split shortfall** | When the member is allocated less good quantity than its demand, the difference is split off as a new WO via the WO Split mechanic (start step chosen per `wo_split_spec.md` WS-10). Available inside the editor even though standalone Split refuses batched WOs |

### Stage of a Removed WO

- **Default:** the batch's current state. Member WOs already carry their own step records,
  so a removed WO keeps its real history and continues from where the batch is.
- **Override — later step:** steps between the batch's current step and the chosen step
  become Skipped (inferred), one `InferredStepSkip` audit entry each, with note
  "Not performed on this WO — removed from Batch {id} at {step}".
- **Override — earlier step:** applied as a Routing Rollback on that WO (reopens the chosen
  step Ready; later steps Waiting; quantities and staging cleared per the Rollback
  primitive, including allocation soft-release on Purchase reopen).

A new batch formed in the draft takes the stage of its members, which must be uniform.

---

## Shortage: Allocating Good Quantity

When the batch's current step has recorded good quantity below batch demand (shortfall
held per Entry 23, shortfall model A):

- Every good part must be allocated to a member. Draft allocations must sum **exactly** to
  the recorded good quantity — physical parts cannot disappear in a draft.
- **Default allocation:** fill the most urgent member completely first — lowest priority
  number, then earliest due date, then oldest WO (lowest workOrderId). Remainder goes to
  the next. The manager may edit any allocation.
- A member may be allocated more than its demand (overage → standard Distribution overage
  handling).
- A member allocated less than its demand may be handled in the draft by any of:
  - **Split shortfall** — the difference becomes a new WO with a chosen start step;
  - **Remove** — the member leaves with its allocated parts recorded as its partial, and
    carries the blocker (see Blockers);
  - **Leave it short and blocked** — the manager prefers to wait (more material, a machine
    repair) rather than split. The member's allocation is recorded as its partial and the
    blocker stays on it.
- On commit, if every member remaining in the source batch is fully covered, the held step
  completes for each with its allocated quantity and the batch advances (existing
  step-completion logic, including readiness recompute). If any remaining member is left
  short, the source batch stays held under its blocker with each member's partial recorded;
  nothing advances until the manager resolves it.

Example: Batch 6 = WO-A (10) + WO-B (10); Machining yields 17 good. Default allocation
A = 10, B = 7. B splits off 3 as a new WO starting at an earlier step. Batch continues
17 for 17.

---

## Join Rule (shared with Batching Lens)

One join-eligibility function governs every addition of a WO to an existing Production
Row — new work in the Batching Lens and WIP moves in this editor.

**A joiner must match the host's PartID, routing template, step index and step state.**
New work joining mid-flight gets its prior steps Skipped (inferred), note
"Joined Batch {id} at {step} — covered by batch quantity". This replaces the prior
"administratively treated as complete" wording in `blocker_spec.md`.

**Coverage rule:** after the join, the combined good quantity must be at least the combined
demand. A WIP joiner brings its own good parts into the pool; new work brings none and draws
on the host's surplus. The source of "good quantity" depends on where the host is:

| Host position | Case | Coverage source |
|---------------|------|-----------------|
| No purchasing activity | 1 | None needed. Joins freely; planned rises by joiner demand |
| Purchase or Receive, procurement type **not** Stock Cut | 2 | Supply order line quantity (real units). Joiner receives its own `SupplyOrderLineAllocation` for its demand, drawn from the line's unallocated quantity; insufficient unallocated quantity → join refused |
| **Stock Cut** part, no completed quantity recorded on any step after Receive, first process step at most **Ready** | 3 | Cannot be verified. Manager confirms prompt: "No countable quantity exists yet for this stock-cut material. Verify the material will cover the additional demand before confirming." |
| Any step after Receive has recorded completed quantity | 2 | The most recent completed step's recorded good quantity |
| Stock Cut, first process step **Started**, no count recorded | — | Not joinable until a count is recorded |

Assembly Production Rows: joins follow the existing Batching Lens assembly rules; a WO may
not join a Started assembly batch (Workstream 4).

---

## Planned Quantity

- Editable on every resulting unit in the draft. Rule per unit: planned ≥ demand. No
  conservation across units (consistent with WS-6).
- **Prefill:** a removed WO takes planned = its demand; the overage stays with the source
  batch (30 demand / 35 planned, WO-A (10) leaves → batch 20 / 25, WO-A 10 / 10).
- Once work has started, planned is never used to validate coverage (Batching Lens hard
  rule). Good quantity governs.

---

## Blockers

Blockers serve two purposes: surfacing a disruption, and escalating for a decision.
Making a decision does not necessarily end the first purpose — the manager may want the
work to stay in its exception state (e.g., Pending Resolution) until the underlying issue
is actually resolved. The system is not positioned to determine which continuing portion
is satisfied and which is still blocked; that is the manager's call. Therefore **a blocker
never falls off automatically.**

- **Source batch:** the original blocker stays on the source batch (if it still exists)
  unless the manager explicitly resolves it in the draft.
- **Removed members:** each removed member leaves carrying the blocker. Because one open
  blocker per entity holds, it receives its own blocker created via `createBlockerInTx`,
  carrying the original's category, note (with a reference to the original blocker ID),
  and Pending Resolution status if set. Audit: `BlockerRescoped`. If the batch dissolves,
  the remaining WO's blocker is rescoped the same way.
- **Explicit resolution:** in the draft, the manager may resolve the blocker on any
  resulting unit (`resolutionType = BatchAdjustment`, confirm note), or leave it in place
  to resolve later through the standard blocker workflow.
- **Stage with a blocker:** a removed member's stage (default or override) applies to its
  steps, and its current step is Blocked under its blocker with `preBlockerState` = that
  stage's state. Example: material delay, ambiguous arrival — roll the member back to
  Receive and keep its blocker at Pending Resolution; or return it to Receive Ready and
  resolve the blocker if it is simply waiting.
- **Primitives entry (no blocker):** no blocker is created unless the manager marks a
  resulting unit as needing a decision; on commit it gets a new blocker with the manager's
  note via `createBlockerInTx`.

---

## Supply Order Allocations

- When a WO's Purchase/Receive steps become Skipped (by stage override, join, or inference)
  while it holds an allocation on a supply order line that has not been fully received,
  the allocation is soft-released (`releasedAt`, `releasedByUserId`, `releaseNote`) — the
  same mechanism Rollback uses. Without this, Receiving would distribute incoming quantity
  to a WO that no longer needs it, shorting the members that do.
- The supply order line quantity is not changed. Reducing the order with the vendor is a
  Purchasing decision.

---

## Dissolution and Flags

- A batch whose draft membership drops to one dissolves on commit; the remaining WO becomes
  a standalone Production Row (existing dissolution behavior, `BlockerRescoped` where a
  kept blocker moves from batch to WO).
- Definition Change Flags: removal clears the member flag's `parentFlagId` (BATCH-6);
  dissolution auto-resolves the batch flag (BATCH-5).

**Definition Change Flags — where they are resolved.** Batch flags are resolved from the
batch's detail panel Definition Flags section (`detail_panel_spec.md` § Pending Definition
Changes): Dismiss / Accept Change applies atomically to all members (BATCH-2). The Batch
Editor does not resolve flags; its role is member removal, so a member's flag can be
resolved individually (BATCH-3, BATCH-6).

---

## Confirmation

Confirm opens a summary of every resulting change before commit:
- Each resulting unit: members, demand, planned, stage, allocated good quantity.
- New WOs from split shortfall: demand, start step.
- Blocker outcomes per unit: carried (with status) / rescoped from batch / resolved by
  manager / new (Primitives entry).
- Allocations to be released.
- Required note (applies to the Batch Adjustment record and any resolved blocker).

Commit is one atomic transaction. Compare-and-set on the source batch's member set and
current step state; a concurrent change aborts the commit with a conflict and the draft is
reloaded.

Audit: `BatchAdjustment` on the source batch (before/after membership and quantities);
per-member entries for removal, join, stage override (`InferredStepSkip` /
`RoutingRollback`), split (`WOSplit`, `WOCreatedViaSplit`), `AllocationReleased`,
blocker outcomes; `BatchDissolved` where applicable. Verify each action is seeded; add any
missing (e.g., member removed from / joined to batch) to the AuditAction seed.

---

## Hard Rules

| # | Rule |
|---|------|
| BE-1 | Manager/Admin only. Entry via batch Primitives (no blocker needed) or Blocker → Batch Adjustment |
| BE-2 | Draft-only until Confirm; discard leaves no trace |
| BE-3 | Removed WOs default to the batch's current state; override later = inferred skips, earlier = Routing Rollback |
| BE-4 | Shortage: draft allocations sum exactly to recorded good quantity; default fills most urgent first (priority, due date, oldest WO) |
| BE-5 | A member allocated below demand may split its shortfall, be removed, or stay short under a blocker; a source batch with any short remaining member stays held |
| BE-6 | Split is available on batched members inside the editor only |
| BE-7 | Joins use the shared join rule: same PartID, routing, step index and state; combined good quantity ≥ combined demand, sourced per the Join Rule table |
| BE-8 | Case 3 applies only to Stock Cut parts (`ProcurementCategory` `PO`) with no completed quantity past Receive and the first process step at most Ready. Sheet Metal (`SM`) is ordered in countable units and is not Case 3: at Purchase/Receive it uses supply order line coverage |
| BE-9 | Planned editable per unit, ≥ demand, no cross-unit conservation; prefill keeps overage on the source batch |
| BE-10 | A blocker never falls off automatically: it stays on the source batch and follows each removed member (rescoped via createBlockerInTx, status and note carried); each unit's blocker is resolved only by explicit manager action. From Primitives entry, any unit may be marked as needing a decision |
| BE-11 | Skipping Purchase/Receive while allocated to an unreceived line soft-releases the allocation; SO line quantity unchanged |
| BE-12 | Commit is atomic with CAS on membership and step state |

---

## Assembly Batches (Rev 1 scope)

Assembly members may be removed or joined at the batch's current state only. Split
shortfall and stage override are unavailable for Assembly members (Split excludes
Assemblies, WS-8). Owner-confirmed 2026-12-12.

## Open Items

- **Join to an existing batch from this editor** shares the Batching Lens function. Case 3
  scope is settled (OD-5 resolved — DECISION_LOG Entries 46, 48); no open items remain.

## Reconciliation Required on Adoption

- `blocker_spec.md`: reduce § Batch Adjustment Workspace to a pointer here; replace
  "administratively treated as complete" with inferred skips.
- `batching_lens_spec.md`: Quantity Rules — Case 3 narrowed to Stock Cut per BE-8; supply
  order line coverage for non-Stock-Cut parts at Purchase/Receive; shared join function.
- `wo_split_spec.md`: note Split is available on batched members inside the Batch Editor.
- `definition_change_flag_spec.md` / `batching_lens_spec.md`: "Batch Editor" references
  resolve to this spec.
- DECISION_LOG: entries for the decisions above (owner, 2026-12-08).
- TESTS_BACKLOG: remove "split of batched WOs pending Batch Adjustment" once built.
