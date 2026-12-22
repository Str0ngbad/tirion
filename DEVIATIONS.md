# Tirion — Build-Time Deviations from Spec

This document tracks discoveries made during the build that diverge from the
locked Rev 1 spec. The spec is the source of truth, but no spec is perfect —
implementation reveals gaps, contradictions, and edge cases the spec didn't
anticipate.

When a deviation is discovered:

1. **Pause implementation.** Don't silently work around the spec.
2. **Document the deviation here** using the entry template below.
3. **Surface to the user** for direction.
4. **Update the spec** if appropriate (with user approval).
5. **Resume implementation** with the deviation either resolved (spec updated)
   or accepted (deviation logged and approved).

---

## Entry Template

For entries created by the deviations hook (via `Deviates-From:` /
`Deviation-Summary:` commit footer tags), **Commit:** is auto-populated
from the triggering commit. For hand-authored entries, backfill
**Commit:** with the hash of the commit that landed the change.

When adding a deviation, copy this template and fill it in:

```markdown
## YYYY-MM-DD — Short Title

**Phase:** [which build phase]
**Spec section:** [which spec document and section]
**Discovered by:** [Claude Code / user / consultant]
**Status:** [Open | Resolved-Spec-Updated | Resolved-Accepted | Resolved-Reverted]
**Commit:** [commit hash where the deviation was resolved]

### What the spec says

[Quote or paraphrase the relevant spec text]

### What was discovered

[Describe the gap, contradiction, or unanticipated case]

### Resolution

[What was decided. If the spec was updated, note which section.
If accepted as a deviation, explain why.
If reverted (the deviation turned out to be wrong), explain.]

### Files affected

[List files that touch this deviation]
```

---

## Deviations

## 2026-12-01 — Project View pre-build clarifications

**Phase:** Phase 9
**Spec section:** spec/project_view_spec.md
**Discovered by:** Owner decision, 2026-12-01
**Status:** Resolved-Spec-Updated
**Commit:** ef6cf00

### Items reconciled

Eight clarifications made before Phase 9 Project View build begins. Sources
are owner decisions unless otherwise noted.

| # | Item | Source |
|---|------|--------|
| 1 | Anchor section — removed stale claim that Weld/Blacken/Paint/3D Print lack execution lenses | Reconciliation with DEVIATIONS.md 2026-11-29 (all nine ProcessTypes get lenses) |
| 2 | Inline Edits — Rev 1 set narrowed to Priority, Sub-status (dropdown+note), Vendor override; machine assignment / operator assignment / time estimates removed | Owner decision; DEVIATIONS.md 2026-11-28 (machine-scheduling deferred) |
| 3 | Columns table — Demand/Planned split, CompletedQty source, Cumulative Demand scope, Material ETA source, Vendor source, Last Activity Date batch scope | Owner decision; DEVIATIONS.md 2026-11-27 (ETA inheritance), 2026-12-01 (planned-per-wo) |
| 4 | Assembly readiness fraction — immediate children only, Cancelled excluded, Complete-only numerator (not Skipped) | Owner decision (immediate children only); Complete-only numerator reconciled with existing Assembly Lens computation (lib/assembly/service.ts) |
| 5 | Blocked rows — PV-22 added; rows with Open/Pending Resolution blocker bypass every filter | Owner decision |
| 6 | Project Key — now explicitly non-Archived, non-Draft | Owner decision |
| 7 | Batches — "Open in Batch Editor" link removed from Project View scope; deferred pending OD-6 | Owner decision; reconciliation with OD-6 |
| 8 | White Flag indicator + "Open Supply Order Exceptions" filter — confirmed Rev 1 scope (no spec text change required; already present) | Owner decision (OD-1 partial decision) |

### Detail on item 3 (Columns)

- **"WO Quantity" → "Demand"**: renamed; source WorkOrder.quantity for ALL WOs (batched and standalone). Never effectivePlanned on this column.
- **"Planned" column added** (hidden by default): standalone = WorkOrder.plannedQuantity (blank when null); batched = blank cell with hover text "Planned is set at batch level — see Batch Context." Detail panel continues to show planned for all WOs.
- **CompletedQty source corrected**: completedQty of the WO's most recent Complete step (highest stepIndex with state=Complete). Blank when no step is Complete. WorkOrder has no completedQty field.
- **Cumulative Demand**: scope changed from "visible Open WOs" to ALL WOs with status=Open for the PartID, independent of view filters. Excludes Unreleased, Complete, Cancelled.
- **Material ETA source**: SupplyOrderLine.eta ?? SupplyOrder.expectedEta via SupplyOrderLineAllocation (DEVIATIONS.md 2026-11-27). Never WorkOrder.eta. "Received" = WO's Receive step is Complete.
- **Vendor**: WorkOrder.vendorOverrideId ?? Part.defaultVendor.
- **Last Activity Date**: latest AuditLog timestamp across the WO, its steps, and its ProductionBatch when batched (batch actions log batch-scoped only).

### Files affected

- spec/project_view_spec.md

---

## 2026-11-30 — Children-gate cascade covers WELD-first WOs via generic first-step logic

**Phase:** Phase 6 (Weld Lens — Commit 1)
**Spec section:** spec/process_lens_addendum.md §106 — Children Gate ("likely a gap — verify when Assembly built")
**Discovered by:** Claude Code (confirmed during Assembly build, documented during Weld build)
**Status:** Resolved-Accepted
**Commit:** 4727685

### What the spec says

`process_lens_addendum.md` §106 flags the children gate as a "likely gap" requiring verification:
"Does the current step-readiness / WO state machine enforce the children gate for Assembly
(and later WELD) WOs? Likely a gap — verify when Assembly is built."

The addendum asks that the finding be documented once Assembly (and by extension WELD) is built.

### What was discovered

The children gate IS enforced server-side by the generic first-step readiness cascade in
`lib/work-orders/step-completion.ts` → `recomputeAssemblyFirstStepReadiness`. The function:

1. Finds the lowest `stepIndex` step on the assembly WO.
2. Queries all non-cancelled child WOs.
3. If all children are Complete → promotes the first step Waiting → Ready.
4. If any child is not Complete and the first step is Ready → reverts it to Waiting.

**The key finding:** `recomputeAssemblyFirstStepReadiness` keys on `partType=Assembly` (it is
called by `completeStepAndAdvance` only when the completing WO has a non-null `parentWoId`
pointing to an Assembly WO). It does NOT key on `processCode=ASSEMBLE`. Therefore, a WELD-first
Assembly WO (stepIndex=0 is a WELD step) is automatically child-gated by this same cascade —
no WELD-specific cascade code is needed.

For WELD steps that are NOT at stepIndex=0 (e.g. a [ASSEMBLE(0), WELD(1)] routing), the
cascade does not re-fire for the WELD step — `deriveReadyAfterCompletion` handles normal
sequence readiness (all lower-index steps Complete → next step Ready).

### Resolution

No spec change required. The addendum open question is closed by this finding:
- `recomputeAssemblyFirstStepReadiness` in `lib/work-orders/step-completion.ts` is the
  enforcement point. The cascade is covered by `tests/assembly-cascade.test.ts`
  (invariants #5/#6 test suite).
- Weld-first WOs are child-gated without any WELD-specific cascade code.
- Weld-after-other-step WOs use standard sequential readiness (`deriveReadyAfterCompletion`).

### Files affected

- `lib/work-orders/step-completion.ts` — `recomputeAssemblyFirstStepReadiness` (enforcement)
- `tests/assembly-cascade.test.ts` — test coverage for invariants #5/#6

---

## 2026-11-29 — Distribution ancestry depth: one-level breadcrumb only

**Phase:** Phase 5 (Distribution lens — Cycle 2)
**Spec section:** spec/distribution_lens_spec.md — Detail Panel → Parent Ancestry
**Discovered by:** Claude Code
**Status:** Resolved-Interim (Rev-1 scope; full recursive ancestry chain OWED — see BUILD_ALIGNMENT.md)
**Commit:** (populated by commit hook)

### What the spec says

The Distribution detail panel should show a "Parent Ancestry" breadcrumb
tracing the full multi-level WO ancestry chain (e.g. Project → Assembly WO
→ Sub-assembly WO → THIS WO).

### What was discovered

The `WorkOrder` model exposes only `parentWO` (a single immediate-parent
relation), not a recursive ancestry chain. Fetching full ancestry would
require a recursive CTE or multiple round-trips — neither of which the
existing detail service (`wo-detail-service.ts`) is structured to perform.

As a result, the breadcrumb can only show one level up: the immediate parent
WO. For the most common cases in Rev 1 (top-level WOs with no parent, and
first-child WOs with one parent), this displays correctly. Only deeper
hierarchies (depth ≥ 3) are misrepresented.

### Resolution

Interim for Rev 1. One-level breadcrumb implemented using the available
`parentWO` relation. A comment in `lib/detail/types.ts`
(`DistributionProcessData.parentWO`) cross-references this entry.

This is not a permanent design choice — it is a Rev-1 implementation shortcut.
Full recursive ancestry is OWED work tracked in BUILD_ALIGNMENT.md. When added,
it requires a recursive CTE in the detail service and an updated breadcrumb
component.

### Files affected

- `lib/detail/types.ts` — `DistributionProcessData.parentWO` comment
- `lib/detail/process-builders/distribution.ts` — `parentWO` field
- `lib/detail/wo-detail-service.ts` — `parentWO` query and pass-through
- `components/detail-panel/sections/panel-process-section.tsx` — one-level breadcrumb render

---

## 2026-05-27 — Vendor detail panel: Active Work summary added

**Phase:** Mockup track (Vendor Configuration Grid)
**Spec section:** configuration_management_spec.md — Vendor Management → Detail Modal Fields
**Discovered by:** User, during mockup review
**Status:** Resolved-Spec-Updated
**Commit:** e2a363d

### What the spec said

The Vendor Detail Modal Fields section listed Notes, Audit log, and a
Reference list of Parts using this vendor as Default Vendor. The two
stat tiles (Default Vendor For, Open Supply Orders) covered configuration
counts but did not surface WIP impact.

### What was discovered

During mockup review, the user identified that an admin considering vendor
deactivation or Default-Vendor reassignment needs awareness of WIP impact
to make an informed decision — not as a blocker (spec is explicit that WIP
doesn't block these actions), but as operational context. Specifically:
how many active WOs depend on this vendor, and of those how many are in
the purchasing queue vs. awaiting material receipt.

Open Supply Orders gave partial information (transactions in flight) but
missed WOs in the purchasing queue and didn't communicate the count of WOs
affected.

### Resolution

- Added a third stat tile "Active Work" to the Vendor Detail panel with
  three counts: total active WOs, awaiting receipt, awaiting purchase.
- Counts are disjoint subsets of total; per the state model, every WO is
  in exactly one purchasing state at a time. The sum of awaiting receipt
  and awaiting purchase will often be less than total, with the remainder
  representing WOs past both gates but still active in routing.
- Added a link to the Operations Lens filtered by vendor for the full
  breakdown — the Active Work summary is a high-level signal, not a
  detailed list.
- configuration_management_spec.md Vendor Management section updated to
  document the new field and its semantics.
- Same pattern may apply to Part Form Default Vendor changes; deferred
  pending separate review when Part Form mockup work begins.

### Files affected

- spec/configuration_management_spec.md (Detail Modal Fields section)
- app/mockups/vendors/_data.ts (three new fields on MockVendor)
- app/mockups/vendors/_components/vendor-detail-modal.tsx (new tile)

---

## 2026-05-09 — schema.md missing UserProcessTypeAssignment model

**Phase:** 0
**Spec section:** schema.md ProcessType model; configuration_management_spec.md UserProcessTypeAssignment definition
**Discovered by:** Claude Code (during schema extraction in Phase 0)
**Status:** Resolved-Spec-Updated

### What the spec says

`schema.md` line 272 declares a relation on `ProcessType`:
`userAssignments UserProcessTypeAssignment[]`

But the `UserProcessTypeAssignment` model itself was not defined in `schema.md`. It IS defined in `configuration_management_spec.md` (line 356) along with related relations on `User` and `ProcessType`.

### What was discovered

`schema.md` was not fully synced with `configuration_management_spec.md` when the `UserProcessTypeAssignment` junction table was added there. The relation references survived in `schema.md`, but the model definition and the User-side relation were never copied over. Result: `npx prisma validate` failed with "Type 'UserProcessTypeAssignment' is neither a built-in type, nor refers to another model, composite type, or enum."

### Resolution

`schema.md` updated to include the `UserProcessTypeAssignment` model definition and the corresponding `assignedProcessTypes` relation on the User model, copied from `configuration_management_spec.md`.

### Files affected

- `spec/schema.md` (added UserProcessTypeAssignment model and User-side relation)
- `prisma/schema.prisma` (will be regenerated by Claude Code from updated schema.md in next commit)

---

## 2026-05-09 — schema.md SupplyOrder retains orphaned Receipt relation

**Phase:** 0
**Spec section:** schema.md SupplyOrder model; "Receipt and ReceiptLine — REMOVED in Rev 1" section
**Discovered by:** Claude Code (during schema extraction in Phase 0)
**Status:** Resolved-Spec-Updated

### What the spec says

`schema.md` line 761 declares a relation on `SupplyOrder`:
`receipts  Receipt[]`

But the `Receipt` and `ReceiptLine` models were explicitly removed in Rev 1 per the Receiving Design Session (RD1, RD2). The analogous `SupplyOrderLine.receiptLines` relation was correctly removed (RD12), but `SupplyOrder.receipts` was missed in the cleanup pass.

### What was discovered

`npx prisma validate` failed with "Type 'Receipt' is neither a built-in type, nor refers to another model, composite type, or enum." The relation is genuinely orphaned — nothing else in the schema defines or references a Receipt model.

### Resolution

`receipts Receipt[]` line removed from the `SupplyOrder` model in `schema.md`.

### Files affected

- `spec/schema.md` (removed orphaned Receipt relation from SupplyOrder)
- `prisma/schema.prisma` (will be regenerated by Claude Code from updated schema.md in next commit)

## 2026-05-09 — schema.md missing four inverse relations and minor drift

**Phase:** 0
**Spec section:** schema.md — Part, MaterialSpec, AuditLog models; misc cleanup
**Discovered by:** Claude Code (during second schema extraction in Phase 0)
**Status:** Resolved-Spec-Updated

### What the spec says

`schema.md` declared forward foreign-key relations on four fields without declaring the inverse (back-reference) relations on the parent models:

- `ProductionBatch.part Part` — no `productionBatches ProductionBatch[]` on Part
- `DefinitionChangeFlag.changeAuditLog AuditLog` — no `definitionChangeFlags DefinitionChangeFlag[]` on AuditLog
- `SupplyOrderLine.part Part?` — no `supplyOrderLines SupplyOrderLine[]` on Part
- `SupplyOrderLine.materialSpec MaterialSpec?` — no `supplyOrderLines SupplyOrderLine[]` on MaterialSpec

Additionally, three minor inconsistencies remained from the Receipt removal pass:

- Overview line referenced "23 tables" — actual count after Receipt/ReceiptLine removal is 21
- `AuditAction.category` comment listed `'Receipt'` as a valid category
- Table Creation Order list still numbered Receipt and ReceiptLine as steps 19 and 20

### What was discovered

Prisma requires both sides of every relation to be declared in the schema for the type-safe client to navigate the relation in either direction. Forward declarations alone fail validation with "missing opposite relation field." All four cases were structurally consistent at the database FK level but incomplete at the Prisma schema level.

The minor inconsistencies were leftovers from the Receiving Design Session's Receipt entity removal — references in prose that the structural cleanup pass missed.

### Resolution

`schema.md` updated to add the four inverse relation declarations on the appropriate parent models, plus the three minor cleanups (corrected table count, Receipt removed from category list, table creation order renumbered).

### Files affected

- `spec/schema.md` (added four inverse relations on Part, MaterialSpec, AuditLog; corrected table count and creation order; removed Receipt from AuditAction category list)
- `prisma/schema.prisma` (will be regenerated by Claude Code from updated schema.md in next commit)
---

## Index of Common Deviation Categories

When a pattern of deviations emerges, add it here so future discoveries can
reference prior decisions.

*(Empty — no patterns established yet.)*

---

## Review Cadence

The user reviews this document:
- At the end of each phase (during phase exit criteria check)
- When considering whether to update the spec
- During the Phase 10 reconciliation pass

The consultant references this document:
- Before answering questions about features that have prior deviations
- When drafting Claude Code prompts for areas with known deviations
- When reviewing Claude Code outputs to catch silent re-introduction of resolved
  deviations

---

## Pre-Build Spec Items Identified During Audit

These items were identified during the post-reconciliation audit and should be
resolved before Phase 1A build begins. Tracked here so they don't get lost.

### Side Panel Process-Specific Section Pattern
**Status:** ✅ RESOLVED — see `detail_panel_spec.md` Process-Specific Section
**Scope:** Was small targeted update to `detail_panel_spec.md`; ended up as
substantial update to detail_panel_spec.md plus slim-down of all six lens
specs' Side Panel sections to delegate shared content and define only their
process-specific content. Includes click-to-swap routing step behavior in
management views and editability rules.

### Configuration Management Spec
**Status:** ✅ RESOLVED — see `configuration_management_spec.md`
**Scope:** Consolidated spec covering Vendors, MaterialSpecs, Users,
ProcessTypes, ProcessTypeSubStatus. Also documents the in-context creation
pattern (Pattern B) for Vendors/MaterialSpecs from the Part Form versus
dedicated surface creation (Pattern A) for Users/ProcessTypeSubStatus.
ProcessTypes locked in Rev 1 (view-only).


### Receiving Workflow Focused Design Session
**Status:** ✅ RESOLVED — see `receiving_lens_spec.md` (rewritten)
**Scope:** Validated the dual-surface approach. Outcome: Supply Order modal
is the primary action surface; WO side panel section is intentionally
minimal (navigation point + status display). Receiving Lens grid serves as
the WO-context surface for partial-allocation decisions.
**Key decisions captured:**
- Two distinct workflows: full-line satisfaction (one click) vs. partial
  allocation (manual WO-by-WO satisfaction from the lens grid)
- Supply Order Line Exception mechanism added (procurement-side signal
  separate from WO Blockers)
- Per-WO ETA + per-Line ETA, with Line ETA propagation to member WOs
- Receipt and ReceiptLine entities REMOVED from Rev 1 schema (audit log
  provides historical record)
- Refusal mechanism removed (quality issues become Blockers + Line Exceptions)
- Slip/invoice reference dropped from Rev 1
**Schema impact:** 15 changes applied — see schema.md Receiving Design
Session Change Summary

## 2026-05-09 — Local dev uses Neon dev branch instead of Docker Compose

**Phase:** 0
**Spec section:** BUILD_ROADMAP.md Phase 0 — "Set up Docker Compose for local PostgreSQL"
**Discovered by:** Project owner (during environment setup)
**Status:** Resolved-Deviation-Accepted

### What the spec says

The build roadmap lists Docker Compose for local PostgreSQL as a Phase 0
task. The intent is a self-contained local database that lives in repo
config and can be spun up identically by anyone cloning the repo.

### What was discovered

The build machine is running Windows 10 Enterprise 21H2. Docker Desktop
requires Windows 10 Pro/Home 22H2 or higher. The Enterprise edition is
managed by the project owner's former employer and cannot be upgraded
through consumer Windows Update channels. A future Pro license upgrade
is planned but is not scheduled for the Rev 1 build window.

### Resolution

Local development uses a dedicated `development` branch of the Neon project
in place of Docker Compose. Tests use a third `test` branch, also on Neon.
Both branches are isolated from the `production` branch.

Pros of this approach:
- No local install or OS-level dependency
- Schema state is reproducible from `prisma/schema.prisma` + migrations
- Matches the production database engine exactly (no SQLite-in-dev,
  Postgres-in-prod mismatch)

Cons:
- Requires network connectivity for any database operation in dev
- Slight added latency on each query (vs. local Docker)
- Anyone cloning the repo needs their own Neon account or alternative
  Postgres setup

The `.env.example` file documents the `DATABASE_URL` requirement; new
developers cloning the repo can either follow the Neon path or set up
their own local Postgres if preferred.

### Migration path

When the build machine is upgraded to Windows 11 Pro, Docker can be
installed and a `docker-compose.yml` added to the repo. The Neon branches
remain valuable regardless (production database, separate test isolation),
so this is additive rather than a replacement.

### Files affected

- No code changes; this is an environment-level decision
- `.env.example` already documents `DATABASE_URL` correctly for either path

## 2026-05-21 — AuditAction count corrected from 49 to 59

**Phase:** 1A
**Spec section:** seed_data_spec.md Section 3 (AuditAction Lookup) and the Verification section
**Discovered by:** Claude Code (during Phase 1A seed implementation)
**Status:** Resolved-Spec-Updated
**Commit:** 1ec1d1b

### What the spec says

"**Total AuditAction seed entries:** 49" — but the actual table in the same section listed 59 distinct entries.

### What was discovered

The declared count was not updated after the Reconciliation Pass added 10 entries (WOCancelled, four flag actions, RoutingResetByFlagResolution, WOAttributeUpdatedByFlagResolution, BOMComponentAddedViaFlagResolution, BatchMemberRemovedForFlagResolution) and the Receiving Design Session added 7 SupplyOrder action entries. The table was correct; the count line was stale metadata.

### Resolution

Count line updated from 49 to 59 in both Section 3 and the Verification section of seed_data_spec.md. Seed implements all 59 listed entries.

### Files affected

- spec/seed_data_spec.md (count corrected in two places)
- prisma/seed.ts (implements all 59 entries)

---

## 2026-05-21 — Added Configuration AuditAction category for Vendor lifecycle events

**Phase:** 1A
**Spec section:** seed_data_spec.md Section 3 (AuditAction Lookup)
**Discovered by:** Phase 1A consultant (during Vendor API design)
**Status:** Resolved-Spec-Updated
**Commit:** 3fbfde4c9fad595e3ec4593c84da0bb2ea638b17

### What the spec said

The AuditAction seed list did not include configuration-management
actions. The Configuration Management spec implies generic config
actions (CREATE, EDIT, DEACTIVATE) would be sufficient, but neither
generic nor entity-specific configuration actions appear in the
AuditAction seed.

### What was discovered

Building the Vendor API requires AuditAction entries for the four
Vendor lifecycle events (created, updated, deactivated, reactivated)
to write AuditLog entries with meaningful action identifiers. Generic
CRUD actions would be less useful for audit trail filtering than
entity-specific names, and the existing AuditAction conventions in
the seed favor explicit domain-meaningful names (StockReconciliation,
ProjectArchived) over generic CRUD.

### Resolution

Added a new "Configuration" AuditAction category to the seed with four
entries: VendorCreated, VendorUpdated, VendorDeactivated,
VendorReactivated. seed_data_spec.md Section 3 updated to document the
new category and the new total of 63 entries. The same pattern will
be extended in subsequent Phase 1A work for MaterialSpec, User, and
ProcessTypeSubStatus lifecycle events.

### Files affected

- prisma/seed.ts (4 new entries in seedAuditActions)
- spec/seed_data_spec.md (new Configuration Actions subsection, count
  updated from 59 to 63 in two places)

---

## 2026-05-21 — Vendor schema reconciliation: leadTimeDays and vendorName uniqueness

**Phase:** 1A
**Spec section:** schema.md (Vendor model) vs configuration_management_spec.md (Vendor Management section)
**Discovered by:** Claude Code (during Phase 1A Vendor service layer foundation)
**Status:** Resolved-Spec-Updated
**Commit:** c9ed3b8f9efbe3f9ab0069fa30594fc5adbf2878

### What the spec said

schema.md described the Vendor model without leadTimeDays and without
@unique on vendorName. configuration_management_spec.md's Vendor
Management section cited "Existing schema per schema.md" but then
described a Vendor model that included leadTimeDays (Int?) and
vendorName uniqueness — describing fields that schema.md did not
actually contain.

### What was discovered

The two specs disagreed on the Vendor model. The configuration spec
treats leadTimeDays as a first-class grid column ("Lead Time (Days) |
Reference for buyer planning") and treats vendorName uniqueness as
required ("Vendor Name | Required, unique"). Both are functionally
necessary: leadTimeDays for buyer planning workflows, and vendorName
uniqueness to prevent ambiguous vendor identification in the
configuration grid and to support the seed file's upsert pattern.

Per developer confirmation, these fields were intended to be in the
Vendor model. They were missed when schema.md was updated to reflect
decisions made during the configuration management spec work. The
configuration spec is the more recently-revised document and reflects
the intended state.

### Resolution

- schema.md updated to add leadTimeDays Int? and @unique vendorName to
  the Vendor model.
- prisma/schema.prisma updated to match.
- Migration generated and applied to the dev branch:
  20260521175345_add_vendor_lead_time_and_unique_name
- Seed re-ran cleanly with the updated schema.

### Files affected

- spec/schema.md (Vendor model definition updated)
- prisma/schema.prisma (Vendor model updated to match)
- prisma/migrations/20260521175345_add_vendor_lead_time_and_unique_name/
  migration.sql (new migration file)

---

## 2026-05-21 — MaterialSpec model reconciliation: simplified to alloy + form, stockSize moved to Part

**Phase:** 1A
**Spec section:** schema.md (MaterialSpec model) and
  configuration_management_spec.md (MaterialSpec Management section)
**Discovered by:** Phase 1A consultant (during MaterialSpec service layer planning)
**Status:** Resolved-Spec-Updated
**Commit:** 26e4e4cad7fda676d2445eb53b968d3b322a784b

### What the spec said

schema.md described MaterialSpec with fields including materialName,
form, stockSize, unitOfMeasure, and isActive — a model that conflated
material identity (what kind of material) with material handling
(specific stockable dimensional items). configuration_management_spec.md
described a different MaterialSpec model with materialName, description,
defaultVendorId, and isActive — closer to material identity alone but
adding fields not present in schema.md. Neither was internally
consistent across the spec corpus, and the Parts Master spec actively
referenced MaterialSpec.stockSize as a grid column source.

### What was discovered

The model conflated two related but distinct concerns: material
identity (alloy + form: "1018 Steel + Flat Bar") and material
handling (specific stockable dimensions and quantities). Material
handling proper is Rev 2 work and depends on tracking on-hand
quantities, allocations, and locations. In Rev 1, the dimensional
information is captured per Part because two Parts using the same
generic material can have different stock sizes.

Per developer resolution in a dedicated spec window: MaterialSpec is
scoped to generic material identity (alloy + form) for Rev 1.
Dimensional information moves to the Part record. Default vendor
remains at the Part level (no MaterialSpec-level default vendor in
Rev 1). isActive stays on MaterialSpec for typo/duplicate cleanup.

### Resolution

- spec/schema.md MaterialSpec: dropped stockSize, unitOfMeasure;
  added composite @@unique([materialName, form])
- spec/schema.md Part: added stockSize String? (required at
  application layer when materialSpecId is populated, enforced via
  Zod not via database constraint)
- spec/configuration_management_spec.md: updated MaterialSpec model
  block, grid columns, creation path; added three Rev 1 scope notes
  (Default Vendor in Rev 1, Dimensional Information in Rev 1, Rev 2)
- spec/parts_master_spec.md: updated Stock Size column and filter
  sources to Part.stockSize; added stockSize as a Part Form field
  with conditional-required behavior; added stockSize to the
  Definition Change Flag triggers; removed stale "stock size is a
  property of MaterialSpec" language
- spec/definition_change_flag_spec.md: added MaterialSpec field-
  trigger rules (materialName and form trigger flags; isActive does
  not)
- prisma/schema.prisma: synced with schema.md changes
- Migration 20260521180000_material_spec_reconciliation applied to
  dev branch (DROP COLUMN on stockSize and unitOfMeasure with
  IF EXISTS guards, CREATE UNIQUE INDEX on composite key, ADD COLUMN
  on Part.stockSize)
- Seed re-ran cleanly with updated schema
- Vendor service verification re-ran cleanly (no regressions)

### Files affected

- spec/schema.md
- spec/configuration_management_spec.md
- spec/parts_master_spec.md
- spec/definition_change_flag_spec.md
- prisma/schema.prisma
- prisma/migrations/20260521180000_material_spec_reconciliation/migration.sql

---

## 2026-05-27 — Deviation footer convention made explicit in CLAUDE.md

**Phase:** 1A
**Spec section:** CLAUDE.md (Hooks and Project Maintenance section)
**Discovered by:** Phase 1A consultant (during Vendor mockup commit retrospective)
**Status:** Resolved-Spec-Updated
**Commit:** c8625b7

### What the spec said

CLAUDE.md's Hooks and Project Maintenance section described the
deviations hook's behavior — appends a structured stub to DEVIATIONS.md
when the commit message contains both `Deviates-From:` and
`Deviation-Summary:` footers — but did not explicitly direct consultant-
authored prompts to include those footers when proposing commits that
modify the spec corpus.

### What was discovered

During the Vendor mockup work (commit e2a363d), a consultant in a
separate conversation window drafted a Claude Code prompt that updated
the configuration_management_spec but omitted the deviation footers
from the commit message. The deviations hook correctly did nothing
(no footers, no trigger), and the deviation entry had to be authored
by hand directly in DEVIATIONS.md. This bypassed the hook's
auto-population of the commit hash, which then required backfilling
in commit c8625b7.

The convention existed structurally but was implicit in CLAUDE.md.
Other Claude.ai conversation windows working on this project don't
inherit context from this conversation — each one reads CLAUDE.md
fresh. If the convention isn't documented there, it has to be
re-established in every conversation.

### Resolution

CLAUDE.md's Hooks and Project Maintenance section now explicitly
documents that any commit which changes the spec corpus should
include `Deviates-From:` and `Deviation-Summary:` footers, with the
expected format and the consequence of omitting them. This convention
is now discoverable by any consultant agent reading CLAUDE.md without
requiring out-of-band knowledge transfer.

This is the inverse of the convention/decision distinction discussed
earlier in the build: a convention that was being followed informally
in one workstream got bypassed in another because it wasn't formalized.
Formalizing it in CLAUDE.md prevents the same bypass from recurring
in future mockup work or contributor onboarding.

### Files affected

- CLAUDE.md (Hooks and Project Maintenance section expanded with
  explicit footer-convention guidance)

---

## 2026-05-28 — Vendor gains location and website fields surfaced during mockup work

**Phase:** 1A
**Spec section:** schema.md (Vendor model) and configuration_management_spec.md (Vendor Management section)
**Discovered by:** User, during Vendor configuration grid mockup work
**Status:** Resolved-Spec-Updated
**Commit:** 3ce979cc03f84aacfed2dfff8d28447cf555b3dd

### What the spec said

The Vendor model in schema.md defined six fields: vendorId, vendorName,
contactInfo, leadTimeDays, notes, and isActive. The
configuration_management_spec listed the corresponding columns in the
Vendor grid. Neither spec referenced location or website as Vendor
attributes.

### What was discovered

During Vendor configuration grid mockup work, the user referenced the
predecessor spreadsheet system and identified that Location (city,
state) and Website were fields that had earned operational value
through years of real use. Both fields support distinct workflows:
location for shipping context and regional awareness, website for
direct navigation to vendor catalogs and ordering portals. Neither
maps cleanly into the existing contactInfo free-text field.

The discovery also surfaced that contactInfo itself is a free-text
blob that would benefit from decomposition into structured fields
(contactName, phone, email). That decomposition is deferred to Rev
1.5+ to keep Rev 1 scope tight; location and website were treated as
additive changes rather than folded into a contactInfo restructuring.

### Resolution

- schema.md Vendor model: added location String? and website String?
  adjacent to contactInfo. Both nullable; both displayed in grid and
  detail modal.
- configuration_management_spec.md Vendor Management: updated grid
  columns table, updated detail modal fields list, added a note
  documenting the contactInfo decomposition deferral with rationale.
- prisma/schema.prisma synced.
- Migration 20260528143003_vendor_location_website applied to dev
  branch (two ALTER TABLE ADD COLUMN statements; both columns
  nullable, no risk to existing data).
- Vendor service layer updated to handle both fields in create,
  update, audit logging, and response shaping.
- Vendor Zod schemas updated: light URL validation on website via
  .url() in CreateVendorSchema and UpdateVendorSchema; bare nullable
  in VendorWithCountsSchema.
- Verification script updated to exercise both fields; all 15 steps
  still pass.
- TESTS_BACKLOG.md gained an entry for the contactInfo decomposition
  Rev 1.5+ work (commit f72761c).

### Files affected

- spec/schema.md
- spec/configuration_management_spec.md
- prisma/schema.prisma
- prisma/migrations/20260528143003_vendor_location_website/migration.sql
- lib/vendors/schemas.ts
- lib/vendors/service.ts
- scripts/verify-vendor-service.ts

---

## 2026-05-28 — edit-distance autocomplete in cascade modal anticipates Rev 1.5+

**Phase:** Mockup track (Material Spec Configuration surface)
**Spec section:** spec/configuration_management_spec.md
**Discovered by:** Claude Code, during Material Spec mockup implementation
**Status:** Resolved-Accepted (mockup-scoped; no production impact)
**Commit:** 0cc28d3fb7fc0fa87cea66b0b925e4037815d034

### What was discovered

The material spec cascade create modal implemented edit-distance (Levenshtein ≤ 2)
autocomplete to surface near-match suggestions at selection time, anticipating the
"Did you mean X?" feature from Rev 1.5+. The spec (`configuration_management_spec.md`)
does not describe near-match autocomplete for material spec selection — standard
substring/contains matching is implied. This feature was added during mockup work
under `/app/mockups/`.

The reviewer flagged this as [Medium]: "deliberately implements a Rev 1.5+ deferred
feature shipped without prior sign-off."

### Resolution

Accepted. The edit-distance helper and autocomplete are confined entirely to the
mockup path (`app/mockups/material-specs/_lib/edit-distance.ts`). No production
endpoint, AuditLog, state machine, or service change was made. The near-match
suggestions are exploratory material for Rev 1.5+ design — the scope boundary is
`app/mockups/`.

### Files affected

- `app/mockups/material-specs/_lib/edit-distance.ts` — Levenshtein distance implementation (mockup only)
- `app/mockups/material-specs/_components/material-spec-create-modal.tsx` — cascade modal using near-match (mockup only)
- `app/mockups/material-specs/page.tsx` — wires modal (mockup only)
- `components/ui/command.tsx`, `components/ui/popover.tsx`, `components/ui/input-group.tsx` — shared UI primitives added in same commit

---

## 2026-05-28 — modal edit path replaces inline field editing implied by spec

**Phase:** Mockup track (Material Spec Configuration surface)
**Spec section:** spec/configuration_management_spec.md
**Discovered by:** Claude Code, during Material Spec mockup refinement
**Status:** Resolved-Accepted (mockup-scoped; no production impact)
**Commit:** 0dc56e640db251df69ad65662b5958ccb658ec15

### What was discovered

The material spec detail Sheet in the mockup was updated to remove click-to-edit
inline fields (Material Name and Form) and replace them with a dedicated "Edit
MaterialSpec" footer button that opens a modal. The spec (`configuration_management_spec.md`)
implies inline editing in the detail Sheet for configuration surfaces; the modal-edit
path diverges from that treatment.

### Resolution

Accepted. Modal-edit is a UX pattern decision in the mockup. No production Sheet
uses this pattern — `app/mockups/material-specs/` is exploratory pre-design work. The
modal-edit consolidation (create/edit in one modal with discriminated mode union) aligns
with the Create-via-Sheet pattern from CLAUDE.md Design Vocabulary but adapts it to a
dialog, driven by the cascade-create requirement that already lived in a modal. When the
production Materials Spec surface is built, the design should be validated against the
spec at that time.

### Files affected

- `app/mockups/material-specs/_components/material-spec-cascade-modal.tsx` — extended with edit mode (mockup only)
- `app/mockups/material-specs/_components/material-spec-detail-modal.tsx` — footer button added, inline edit removed (mockup only)
- `app/mockups/material-specs/page.tsx` — wires edit modal (mockup only)

---

## 2026-05-29 — dialog redesigned as count cards with 3 expandable panels; not spec sections

**Phase:** Mockup track (Routing Template Editor surface)
**Spec section:** spec/routing_template_editor_spec.md
**Discovered by:** Claude Code, during Routing Template Editor mockup implementation
**Status:** Resolved-Accepted (mockup-scoped; count-card pattern is the intended production design)
**Commit:** 0784aca85333dcd9dbfbd8665b1ae658528f1d5e

### What was discovered

The routing template edit-time confirmation dialog was redesigned away from the spec's
three-sequential-section layout. The spec (`routing_template_editor_spec.md`) describes
three sections in a linear dialog: (1) impacted parts, (2) open WOs, (3) stock. The
mockup implementation uses three clickable count cards at the top (Parts, Open WOs,
Stock) with expandable panels below — the user clicks a card to show the detail view
for that category.

### Resolution

Accepted. The count-card layout is a UX improvement over three sequential sections for
the same content. The spec describes what information to surface, not the precise visual
treatment. As a mockup-only commit, no production routing template dialog exists — this
deviation documents the intended design pattern for the production Routing Template Editor
(Phase 2+). The count-card pattern (3 clickable cards + expandable area) should be followed
at build time rather than the sequential-section layout in the original spec.

### Files affected

- `app/mockups/routing-templates/[id]/_components/edit-time-dialog.tsx` — count-card dialog (mockup only)
- `app/mockups/routing-templates/[id]/_components/edit-time-parts-view.tsx`, `edit-time-stock-view.tsx`, `edit-time-wos-view.tsx` — expandable panel content (mockup only)
- `app/mockups/routing-templates/[id]/page.tsx` — mockup page wiring (mockup only)

---

## 2026-05-31 — Nine additive Part fields and DCF trigger clarification surfaced during mockup work

**Phase:** 1A
**Spec section:** schema.md (Part model) and parts_master_spec.md (Part Form, Definition Change Flag triggers, Grid Columns sections)
**Discovered by:** User, during Part Form mockup work
**Status:** Resolved-Spec-Updated
**Commit:** fc67c29

### What the spec said

The Part model in schema.md defined the core operational fields
required for Phase 1A's Parts Master: identifiers, type, procurement,
material/vendor relations, routing, BOM linkage, inventory location,
stock count, and lifecycle. Neither schema.md nor parts_master_spec
included vendor part numbers, inventory thresholds, CAD documentation
links, pricing data, or manufacturing metrics — fields the user's
predecessor spreadsheet system had accumulated as operationally
meaningful over years of real use.

### What was discovered

During Part Form mockup work, the user referenced the predecessor
system and identified nine fields with proven operational value that
were missing from the Rev 1 spec:

- vendorPartNumber: required for buyer workflow (the SKU to identify
  when ordering from a vendor)
- binMin and binMax: inventory threshold data that allows users to
  begin populating the values now in preparation for the Stock
  Fulfillment lens (Phase 4) consumption
- modelLink and drawingLink: light CAD integration enabling a Part
  to reference its model file and engineering drawing directly
- partCost and partCostUpdatedAt: pricing data with a service-managed
  timestamp that records when the cost was last recorded
- machineCycleTime and numberOfSetups: manufacturing metrics that
  inform routing decisions and capacity planning

The fields are reference, inventory threshold, pricing, and operational
metric data — not Part identity. As such, they do not trigger the
Definition Change Flag system; this clarification was added to the
spec to prevent future confusion about flag scope.

The discovery also surfaced that several additional fields explored in
the mockup (vendor part number, model link, drawing link, part cost,
cost last updated, machine cycle time, number of setups) had originally
been considered Rev 2 work. The user's evaluation was that the
operational cost of populating these fields was minimal and the value
of having the data structure in place justified adding them as
additive Rev 1 fields rather than deferring.

### Resolution

- schema.md Part model: added nine nullable fields in logical groupings
  (identification, vendor, manufacturing, inventory, cost).
- parts_master_spec.md updated:
  - Material & Vendor section: vendorPartNumber documented with
    conditional display rule
  - New Documentation subsection: modelLink and drawingLink with URL
    validation and clickable-link display rules
  - New Manufacturing subsection: machineCycleTime and numberOfSetups
  - Inventory section: binMin and binMax with warn-not-block rule for
    binMax < binMin
  - New Cost subsection: partCost with Decimal precision rationale,
    partCostUpdatedAt as read-only auto-managed field
  - Definition Change Flag triggers section: explicit clarification
    that the nine new fields do not trigger flags
  - Grid Columns section: new fields documented as available columns
- prisma/schema.prisma synced; partCost uses @db.Decimal(10, 2)
- Migration 20260531125555_part_field_additions applied to dev branch
  (nine ALTER TABLE ADD COLUMN statements; all columns nullable, no
  risk to existing data)
- Seed re-ran cleanly with the updated schema
- Vendor service verification re-ran cleanly (no regressions)
- /lib/parts/ does not yet exist; Phase 1B Part service will be built
  against the updated schema from the start

### Files affected

- spec/schema.md (Part model, Mockup Work Change Summary)
- spec/parts_master_spec.md (multiple sections)
- prisma/schema.prisma (Part model)
- prisma/migrations/20260531125555_part_field_additions/migration.sql

---

## 2026-05-31 — Part Form design decisions from mockup track operationalized in spec

**Phase:** 1A
**Spec section:** parts_master_spec.md (Part Form section and subsections)
**Discovered by:** User, during Part Form mockup work
**Status:** Resolved-Spec-Updated
**Commit:** 12c1179

### What the spec said

The parts_master_spec described the Part Form at a higher level of
abstraction: it noted the form's existence, its sections, the fields
within them, the Definition Change Flag system as a concept, and the
in-context creation pattern for MaterialSpec and Vendor. But it did
not specify the form's surface pattern (modal vs side panel),
click-to-section navigation behavior, bidirectional BOM traversal
mechanics, in-context creation modal field boundaries, the specific
gating logic for the Definition Change Flag dialog, or the inline
sync between grid edits and form panel edits.

### What was discovered

During Part Form mockup work, six concrete design decisions emerged
that the spec had not pinned down. Each was a clarification or
operationalization of patterns the spec implied but did not specify:

1. The Part Form uses a side panel pattern at ~33% width with grid
   push, distinct from the modal-overlay pattern used by configuration
   surfaces. The side panel is a long-lived navigation surface
   supporting cross-Part navigation, scroll-to-section workflows,
   and cross-surface modal navigation per ADR-013.

2. Clicking a specific column in the grid scrolls the open panel to
   the form section corresponding to that column. The column-to-
   section mapping enables "I want to look at this specific aspect of
   this Part" workflows without manual scrolling.

3. The Part Form supports bidirectional BOM traversal: Parent
   Assemblies on all Parts (Parts and Assemblies alike), Child Parts
   on Assemblies only. Both sections render clickable rows that
   navigate the panel.

4. The in-context creation modals in the Part Form have specific
   boundaries: the MaterialSpec cascade modal is create-only (edit
   happens in MaterialSpec Management); the Vendor create modal is
   minimal (name, contact, lead time, notes — website and location
   deferred to Vendors surface). Both paths create real database
   records via standard API endpoints.

5. The Definition Change Flag dialog fires when BOTH conditions are
   true at Save time: a definition field changed (materialSpecId,
   defaultVendorId, routingTemplateDefinitionId, stockSize,
   blankLength) AND the Part has downstream impact (BOM child
   references, open WOs, or stock > 0). Otherwise Save commits
   silently. The dialog parallels the Routing Template Editor's
   Edit-Time Dialog; implementation is encouraged to share a
   component.

6. Inventory fields (stockCount, inventoryLocation, binMin, binMax)
   sync bidirectionally between the grid's inline editing and the
   form panel's Inventory section. Both surfaces operate on the same
   record in memory.

### Resolution

- parts_master_spec.md updated with six new or expanded subsections:
  - Surface Pattern (side panel + grid push, with rationale and
    contrast against configuration surfaces' modal pattern)
  - Click-to-Section Navigation (column-to-section mapping table)
  - Bidirectional BOM Traversal (Parents on all, Children on
    Assemblies, both clickable)
  - In-Context Creation (Material & Vendor) (modal boundaries and
    field subsets per workflow)
  - Definition Change Flag Dialog (firing conditions, count cards,
    cancel/acknowledge flow, shared-component recommendation)
  - Inventory inline sync (bidirectional sync between grid and panel)

- No schema changes, no migrations, no code changes required.

- The spec changes reference ADR-013 for the cross-surface navigation
  pattern that the in-context creation flows depend on.

### Files affected

- spec/parts_master_spec.md (multiple subsections added or expanded
  in the Part Form section)

---

## 2026-05-31 — ProcurementType enum replaced by ProcurementCategory configurable lookup

**Phase:** 1A
**Spec section:** schema.md (Part model, ProcurementCategory model);
  configuration_management_spec.md (new ProcurementCategory Management
  section); seed_data_spec.md (new Section 3, AuditAction count update)
**Discovered by:** User, during Parts Master Grid spec drafting
**Status:** Resolved-Spec-Updated
**Commit:** c98ac7e

### What the spec said

schema.md defined Part.procurementType as a three-value enum:
ProcurementType { Make, Buy, MakeBuy }. The grid spec's column
inventory drafting referenced this field as a categorical column for
the Parts Master Grid.

### What was discovered

The three-value enum was operationally insufficient. The user's
predecessor system used five categories that distinguish how a Part
is procured at meaningful granularity:

- CTL (Cut to Length): material cut to length by a vendor specifically
  for this Part
- PO (Part Off): material cut in-house from stocked material
- P (Purchased): finished purchased component
- SM (Sheet Metal): sheet metal stock
- HW (Hardware): fasteners, fittings, off-the-shelf components

These distinctions matter operationally. "Cut to Length" and "Part Off"
look similar to a generic Make/Buy enum but have different vendor and
inventory implications. "Purchased" is genuinely different from
hardware purchasing because hardware tends to be standardized and
ordered in bulk. The enum collapsed these distinctions and forced
operational workflows to lose information.

Making the categorization admin-configurable rather than enum-fixed
also accommodates future evolution. If the shop's procurement
patterns shift, admins can add categories without requiring a schema
migration. This matches the broader pattern in Tirion of moving
business categorization out of enums and into lookup tables (the
prior MaterialSpec reconciliation followed a similar shape, replacing
implicit material categorization with a configurable model).

### Resolution

- schema.md: new ProcurementCategory model with categoryCode (unique),
  categoryName (unique), description, displayOrder, isActive. Part
  model gains procurementCategoryId Int? with relation. The
  ProcurementType enum is removed.
- configuration_management_spec.md: new ProcurementCategory Management
  section documenting Purpose, Schema, Grid Columns, Detail Modal
  Fields, Creation, Editing, Deactivation Rules, and Initial Seed.
  Configuration surfaces count updated from five to six. Permissions
  table extended.
- prisma/schema.prisma: synced with schema.md changes.
- Migration 20260531145717_introduce_procurement_category applied to
  dev branch. Creates ProcurementCategory table with seed-friendly
  structure; adds procurementCategoryId column to Part with foreign
  key; drops procurementType column from Part; drops ProcurementType
  enum type. All DROP statements use IF EXISTS for idempotency.
- No Part records existed in the database, so the procurementType
  column drop required no data migration.
- prisma/seed.ts: new seedProcurementCategories function upserts the
  five starting categories keyed on categoryCode. Four new AuditActions
  added to the Configuration category. The main seed entry point
  calls seedProcurementCategories alongside the other seed functions.
  Verification log updated.
- seed_data_spec.md: new Section 3 documents ProcurementCategory seed
  values (the five categories with their codes, names, descriptions,
  and displayOrder). AuditAction total updated from 63 to 67 in two
  places. Section numbering for downstream sections (AuditAction,
  Initial Admin, What Is NOT Seeded) shifted by one.
- Two stale references to procurementType in scripts/verify-vendor-
  service.ts and scripts/verify-vendor-actions.ts were removed during
  the type-check step. These were test fixture artifacts; the field is
  now absent from Part creation in test code, which works correctly
  since procurementCategoryId is nullable.
- All verification passes: tsc clean, 15-step Vendor service
  verification clean, seed produces expected counts (9 ProcessTypes,
  16 sub-statuses, 67 AuditActions, 5 ProcurementCategories, 1 admin).

The ProcurementCategory backend (service, routes, verification script,
configuration management surface implementation) follows in a separate
commit, applying the established pattern from Vendor and MaterialSpec
work.

### Files affected

- spec/schema.md
- spec/configuration_management_spec.md
- spec/seed_data_spec.md
- prisma/schema.prisma
- prisma/migrations/20260531145717_introduce_procurement_category/migration.sql
- prisma/seed.ts
- scripts/verify-vendor-service.ts
- scripts/verify-vendor-actions.ts

---

## 2026-05-31 — Views System foundation added to grid spec, with new AuditAction category

**Phase:** 1A
**Spec section:** parts_master_grid_spec.md (Views System section); seed_data_spec.md (View section, AuditAction Views category)
**Discovered by:** User, during Parts Master Grid spec drafting
**Status:** Resolved-Spec-Updated
**Commit:** f29b65d4ffeba61244e3b568a539aad30da7d316

### What the spec said

The grid spec described the columns, sort behavior, filters, and
column-header menu but did not yet document the Views system — the
named saved configurations of column visibility, ordering, sort,
and filters that compose those primitives into reusable
operational tools.

MOCKUP_TRACK.md's Pattern E exploration described the Views system
design with recommendations for the data model, the Views switcher,
and the bootstrap. Those recommendations needed to be lifted into
the spec with the design refinements made during this consultation.

### What was discovered

The Views system design as captured during mockup track exploration
needed three substantive refinements before landing in the spec:

1. The Master View needs to be locked. The original mockup track
   notes described Views with a default flag but did not separate
   "default" (loads on first open) from "locked" (cannot be deleted
   or saved over). A locked Master View with full column visibility
   provides a reliable starting point for building derived Views,
   prevents accidental loss of the canonical baseline, and
   simplifies the Rev 1 invariants.

2. Audit metadata on the View model itself (createdAt, updatedAt,
   createdByUserId, updatedByUserId) was deferred. The columns are
   inexpensive but not yet operationally needed. Adding them
   speculatively conflicts with the "build what's needed when it's
   needed" principle. They can be added additively if operational
   need emerges.

3. The audit action set was scoped to three actions (ViewCreated,
   ViewUpdated, ViewDeleted). The originally-considered
   ViewDefaultChanged action is deferred because the default View
   does not change in Rev 1 (Master is permanently default). The
   ViewModified action was rejected as overlapping with ViewUpdated.

### Resolution

- parts_master_grid_spec.md: new Views System section after the
  Filter System section. Covers the View data model (viewId, name,
  isDefault, isLocked, three Json columns), the Filter Object
  Shape with value-shape variation by operator type, naming
  constraints (1-30 chars, unique, free text), the Master View
  concept and its invariants, the View switcher UI (dropdown with
  default View at top, others alphabetical), the bootstrap with
  five seeded Views (Master View, Material Audit, Inventory Check,
  No Routing Flagged, Part Identification), and the audit logging
  scope.

- seed_data_spec.md: new Section 4: View documenting the five
  seeded Views with their key fields and the upsert-on-name
  seeding pattern. New Views AuditAction category with three
  entries. AuditAction total updated from 67 to 70. Subsequent
  sections renumbered. Verification log expectations updated.
  Seeding order updated to include Views.

- The schema migration for the View model is deferred to Phase 1B
  when the Parts Master backend is built. This follows the
  established pattern from the nine Part field additions earlier —
  spec describes the model, migration follows when there's a
  consumer for the table.

The View Modification Model (Save / Save as new / Revert flows),
Columns Picker, Active Filters chrome, and View Management Modal
follow in subsequent commits as separate concerns.

### Files affected

- spec/parts_master_grid_spec.md
- spec/seed_data_spec.md

---

## 2026-05-31 — View Modification Model added with Save / Save as new / Revert flows

**Phase:** 1A
**Spec section:** parts_master_grid_spec.md (View Modification Model section)
**Discovered by:** User, during Parts Master Grid spec drafting
**Status:** Resolved-Spec-Updated
**Commit:** dcb11083f98c134edbab0966a76ef9ba4e1bb767

### What the spec said

The Views System foundation (commit f29b65d) documented the View
data model, the View switcher, and the bootstrap with five seeded
Views. It did not yet document how the grid handles divergence
between a View's session state and its saved state — the dirty
state concept, the resolution actions (Save, Save as new, Revert),
or the Master View's special modification rules.

### What was discovered

The modification model needed several design decisions confirmed
before landing in the spec:

1. Dirty state detection by field-by-field comparison rather than
   mutation tracking. This produces the intuitive behavior where
   applying and clearing a change returns to clean state. Mutation
   tracking would have left the user marked dirty even with state
   matching the saved View.

2. The Save action requires a confirmation dialog because Views
   are shared resources — saving over a View affects everyone who
   uses it. The confirmation explicitly notes the shared-resource
   impact rather than just acting on the user's local state.

3. Save as new uses an inline interaction: the View switcher's
   name display transforms into a text input where the user types
   the new name and presses Enter. This is lower-friction than a
   modal dialog while still providing validation feedback.

4. Revert does not require a confirmation in Rev 1. This is a
   deliberate friction-vs-safety tradeoff — the user can re-apply
   discarded changes with little overhead, and confirmation
   dialogs on every Revert would slow the interrogation workflow
   the grid is designed to support. The tradeoff is documented
   explicitly so it can be revisited if accidental Reverts become
   a real problem.

5. Switching Views always loads the destination's saved state,
   discarding ad-hoc modifications to the previous View. This is
   documented as a deliberate design choice (each View represents
   a defined frame for a question; carrying state across switches
   would produce confusing behavior).

6. The Master View has specific modification behavior captured in
   a summary table: it can be modified in session, but Save is
   disabled (can't overwrite the locked baseline), Save as new is
   the primary path for deriving new Views, Revert restores the
   baseline (every column, partNumber asc, no filters).

### Resolution

- parts_master_grid_spec.md: new View Modification Model section
  added after the Views System section. Documents Dirty State
  Detection (by field comparison), Modified Indicator (small dot
  on View switcher trigger), Save (with confirmation dialog and
  Master View exception), Save as new (inline text input
  transformation with validation), Revert (no confirmation),
  Switching Views behavior, and Master View Specific Behavior
  summary table.

- The Save confirmation dialog copy is specified with a [View
  Name] substitution token: "Overwrite '[View Name]'? This will
  replace the saved columns, sort, and filters with your current
  view state. Other users will see this change next time they
  load this view."

- The Save as new interaction is specified concretely: the View
  switcher's name display becomes a text input; Enter creates the
  View with validation (1-30 chars, unique, free text); Escape
  cancels.

No schema or seed changes. No new AuditActions — the three from
the Views foundation commit (ViewCreated, ViewUpdated, ViewDeleted)
cover the modification flows: Save fires ViewUpdated, Save as new
fires ViewCreated, Revert is session-only so does not log.

### Files affected

- spec/parts_master_grid_spec.md

---

## 2026-05-31 — Columns Picker section added documenting visibility, reorder, and Master View interaction

**Phase:** 1A
**Spec section:** parts_master_grid_spec.md (Columns Picker section)
**Discovered by:** User, during Parts Master Grid spec drafting
**Status:** Resolved-Spec-Updated
**Commit:** f2b162b

### What the spec said

The column system foundation (commit 60bf5a8) documented columns
by ID and type but did not document the user-facing control for
managing column visibility and ordering. The column-header menu
(commit 750831b) exposed a "Hide column" option as part of each
column's per-column menu but did not document where users go to
restore hidden columns or to reorder columns comprehensively.

### What was discovered

The Columns Picker is the comprehensive control surface for
column visibility and ordering. Several design decisions needed
to be confirmed before landing in the spec:

1. Single-list layout (not two-section). Hidden columns remain
   at their position in the picker's row list rather than moving
   to a separate section. This produces stable row positions
   that users learn over time, building muscle memory for where
   each column lives in the picker. The alternative (two
   sections, visible and hidden) would have forced columns to
   relocate every time their visibility changed, breaking that
   muscle memory and adding cognitive overhead.

2. Drag-to-reorder works on any row regardless of visibility.
   Reordering a hidden column changes where it would appear if
   made visible later. The picker is the single source of truth
   for column order; both visible and hidden columns participate.

3. Visibility toggles take effect immediately. There is no
   batched "apply" step — clicking a checkbox updates the grid
   in real time.

4. All picker changes flow through the View Modification Model.
   Toggling visibility or reordering marks the View as modified;
   the changes persist into the View definition only when the
   user explicitly saves via Save or Save as new (or are
   discarded via Revert or View switch).

5. Master View interaction is consistent with user-created
   Views. Users can hide columns or reorder them in session on
   Master, which marks Master as modified. Save remains disabled
   on Master; Save as new captures the modified column set into
   a new derived View; Revert restores Master to its baseline
   (every column visible in inventory order).

6. No "Show all" or "Hide all" bulk actions. Master View serves
   the "show everything" need (Revert on Master restores all
   columns); there is no operational need that justifies a
   "Hide all" action.

7. Dismissal by clicking outside the popover, matching the
   filter popover convention. No explicit close button.

8. The picker is the required path for restoring a hidden
   column. The column-header menu has no unhide option because
   the hidden column's header is not rendered in the grid.

### Resolution

- parts_master_grid_spec.md: new Columns Picker section added
  after the View Modification Model section. Covers Button and
  Popover (icon + "Columns" text, popover with ~11 visible rows
  and scroll for the rest), Row Layout (checkbox, drag handle,
  display name), List Order (single list reflecting active View's
  column order with stable row positions regardless of visibility
  state), Drag-to-Reorder (standard vertical drag-and-drop with
  the picker and grid order updating simultaneously), Visibility
  Toggle (immediate effect), Master View Interaction (consistent
  with user-created Views), Dismissal (click outside), and
  Restoring Hidden Columns (picker is the required path).

No schema, seed, or AuditAction changes. The picker is a session-
state surface; the existing ViewUpdated audit action covers any
ultimate persistence of picker-driven modifications when the user
saves the modified View.

### Files affected

- spec/parts_master_grid_spec.md

---

## 2026-05-31 — Active Filters chrome added; surfaces active filters even when columns are hidden

**Phase:** 1A
**Spec section:** parts_master_grid_spec.md (Active Filters Chrome section)
**Discovered by:** User, during Parts Master Grid spec drafting
**Status:** Resolved-Spec-Updated
**Commit:** 7e8488a9d0a5f87964b5c41bf5d222c201139bbf

### What the spec said

The filter system (commit 761cf89) documented how filters are
applied and surfaced via the column-header funnel icon. That
indicator works when the filtered column is visible: a small
funnel appears on the header, the column-header menu allows
modification, and the hover tooltip describes the filter in plain
language.

What was not documented: what happens to filter visibility when
the filtered column is hidden. With only the column-header funnel
icon as the surface, hiding a filtered column removes the only
visual indicator that the filter is active. The user sees a
filtered result set without an obvious indication of why certain
rows are absent.

### What was discovered

The operational problem surfaced during spec design: a user can
filter a column (e.g., Material contains 'alum'), then hide that
column via the column-header menu or the Columns picker. The
filter remains active and continues to constrain the result set,
but the user has no visual representation that filtering is
happening. They may think the missing rows do not exist.

This is a real concern in a tool that emphasizes "interrogate
freely" — users will explore by filtering then changing column
visibility, and the system needs to keep them oriented to current
state regardless of which columns are on screen.

The chosen solution: an Active Filters chrome area in the toolbar
that persists regardless of column visibility, scroll position,
or Part Form panel state. Each active filter renders as a pill
showing the plain-language description, with an X to remove the
filter and click-to-open the filter popover for editing.

The chrome mirrors the existing Active Sorts pattern (also visible
in the toolbar, also persistent regardless of column visibility),
extending the same approach to filters where the same operational
problem applies.

### Resolution

- parts_master_grid_spec.md: new Active Filters Chrome section
  added after the Columns Picker section. Covers Visibility
  (appears when at least one filter is active, hidden otherwise),
  Layout (positioned before Active Sorts in the toolbar), Pill
  Content (plain-language description matching the column-header
  funnel tooltip), Pill Affordance (X to remove, click-to-edit
  on the description), the Routing Filter Pill's threshold-based
  description (verbose for 2 or fewer rules, compact count for
  3 or more), and the Interaction with Modified State (all chrome
  modifications flow through the View Modification Model).

- The chrome's existence is explained with the operational
  problem it solves rather than as a standalone feature. This
  framing helps future readers understand why the section exists,
  not just what it documents.

No schema, seed, or AuditAction changes — this is a UI surface
that operates on existing View state.

### Files affected

- spec/parts_master_grid_spec.md

---

## 2026-05-31 — View Management Modal documents rename and delete with Master View informational

**Phase:** 1A
**Spec section:** parts_master_grid_spec.md (View Management Modal section)
**Discovered by:** User, during Parts Master Grid spec drafting
**Status:** Resolved-Spec-Updated
**Commit:** 6646a18e658306ed8c46b6b438bdc92d8329e03b

### What the spec said

The Views System foundation (commit f29b65d) and View Modification
Model (commit dcb1108) covered the View data model, the switcher,
and how users create/modify Views during active grid use. Neither
documented the comprehensive administrative surface for the View
library — how users see all Views at once, rename them, or remove
non-Master Views that are no longer needed.

### What was discovered

The View Management Modal is the natural surface for these
administrative operations. Several design decisions needed
confirmation:

1. Access via the View switcher dropdown's "Manage Views..."
   item rather than a separate toolbar button. Discoverable
   without adding chrome.

2. Modal capabilities for Rev 1 limited to rename and delete.
   Duplicate is deferred — users can replicate the effect by
   using an existing View as a starting point for Save as new.
   Default flag editing is deferred — Master is permanently
   default in Rev 1, so the Default column is informational
   only.

3. Inline rename validation matches Save as new (1-30 chars,
   unique, free text) with consistent error message phrasing
   across both surfaces. Inconsistent phrasing would create
   learning burden; consistent phrasing reinforces a single
   convention.

4. Delete uses a confirmation dialog noting the shared-resource
   impact, parallel to the Save confirmation dialog. The copy
   explicitly states that other users on the deleted View are
   transitioned to Master on refresh — this informs the user
   that delete is a real consequence on the shared library, not
   just their local state.

5. Users with a deleted View currently active are silently moved
   to Master on next refresh. No error or notification —
   surprising the user with a popup for a routine operation is
   worse UX than the silent transition. The View switcher will
   simply show Master selected instead.

6. Master View appears in the modal but as informational only:
   visible at the top of the table with the Default and Locked
   indicators, but neither rename nor delete actions are
   actionable. Documents that Master is special without
   requiring users to remember the special status.

7. Modal does not live-sync with concurrent changes. If another
   user modifies the Views library while the modal is open, the
   modal shows stale data; reopening refreshes. For Rev 1's
   small-shop context this is acceptable; live sync deferred to
   Rev 2+ if operational need surfaces.

### Resolution

- parts_master_grid_spec.md: new View Management Modal section
  added after the Active Filters Chrome section. Covers Access
  (Manage Views... in the View switcher dropdown), Layout
  (table with Name, Default, Locked, Delete columns; default
  View at top, others alphabetical), Inline Rename (validation
  matching Save as new), Delete (with confirmation dialog and
  silent move-to-Master for other users), Master View Display
  (informational only), Dismissal (multiple equivalent paths),
  and Sync with Concurrent Changes (snapshot from open time;
  reopen to refresh).

- No schema, seed, or AuditAction changes. The existing
  ViewUpdated audit action covers rename; ViewDeleted covers
  delete.

### Files affected

- spec/parts_master_grid_spec.md

---

## 2026-05-31 — Grid spec arc closed with implementation recommendations and open questions

**Phase:** 1A
**Spec section:** parts_master_grid_spec.md (Implementation Recommendations
  and Open Questions sections)
**Discovered by:** User, during Parts Master Grid spec drafting
**Status:** Resolved-Spec-Updated
**Commit:** 949ad957e8eedccacc5d454cc6618146bd31a9e2

### What the spec said

The grid spec documented the user-facing surfaces and behaviors —
column system, column-header menu, Active Sorts and Active Filters
chrome, filter system, Views system, View Modification Model,
Columns Picker, and View Management Modal. What it lacked was the
bridge between specification and Phase 1B implementation: concrete
guidance on schema, API endpoints, seed bootstrap, query
construction, validation, and component reuse. It also did not
formalize the unresolved questions that need decisions during or
after implementation.

### What was discovered

The closing sections of the grid spec serve two distinct purposes
that both warrant explicit treatment:

1. Implementation Recommendations provide Phase 1B with actionable
   starting points: the View model schema, the API endpoint
   structure (CRUD on /api/v1/views), bootstrap seeding patterns
   matching established conventions, filter and sort query
   construction with Prisma syntax examples, the chips condense
   toggle's cross-reference to execution lens specs where the
   pattern is already documented, filter object validation via
   discriminated Zod union, and component reuse opportunities.

2. Open Questions for Implementation Track explicitly name the
   unresolved questions and their resolution triggers. Each
   question has a "when to revisit" criterion rather than being
   left as ambient ambiguity. Questions captured: Views
   permissions (any-user in Rev 1; admin-only triggered by
   accidental modification incidents), schema evolution (column
   identifier renames in Rev 2+ schema changes), performance at
   scale (validation needed at 5000+ parts), live sync for the
   View Management Modal (snapshot-only acceptable in small-shop
   Rev 1), sticky columns (Rev 1.5+ deferred), bulk operations
   (Rev 2+), Duplicate View action (Rev 1.5+ if Save as new
   workaround proves frictional), and Default View
   configurability (Master locked as default in Rev 1).

The structure of these two sections balances two concerns: give
Phase 1B implementation a concrete starting point without
re-deriving design, and acknowledge unresolved questions for
deliberate decision rather than implicit assumption.

### Resolution

- parts_master_grid_spec.md: two new sections added at the end of
  the spec — Implementation Recommendations and Open Questions
  for Implementation Track. These sections close the spec arc by
  bridging from specification to implementation guidance.

- The chips condense toggle is documented as a Rev 1 feature
  following the pattern in execution lens specs (operations_lens_spec.md
  and project_view_spec.md). The grid spec cross-references those
  specs rather than redocumenting the pattern — consistent with
  the DRY principle for the spec corpus.

- The View model schema documented in Implementation
  Recommendations matches the model documented in the Views
  System section earlier. Implementation lands the schema during
  Phase 1B Parts Master backend work alongside the Part model
  itself.

No schema, seed, or AuditAction changes in this commit. All
schema work referenced in the recommendations lands during Phase
1B implementation.

### Files affected

- spec/parts_master_grid_spec.md

---

## 2026-06-01 — Routing include/exclude matrix promoted from Rev 2 deferral to Rev 1 per parts_master_grid_spec; parts_master_spec.md updated to align

**Phase:** 1B (kickoff / spec reconciliation, before backend implementation)
**Spec section:** spec/parts_master_spec.md (Filter Bar — Deferred filter (Rev 2) subsection)
**Discovered by:** Consultant during Phase 1B kickoff review; user confirmed the grid spec supersedes the older parts_master_spec.md statement.
**Status:** Resolved-Spec-Updated
**Commit:** d53f218395c44d1950d0d64c9e9abb8a741616ec

### What the spec says

spec/parts_master_spec.md (Filter Bar section) listed "Includes Process" as a deferred-to-Rev-2 filter, with the note that it would join through the RoutingTemplate to surface parts whose routing contains a specific ProcessType. The bullet stated the filter had "high operational value but deferred."

### What was discovered

spec/parts_master_grid_spec.md, authored later during the mockup-driven scope validation pass, includes the routing include/exclude matrix as a Rev 1 filter operator. The grid spec documents the operator in its Filter Operator Inventory and provides query construction guidance in the Implementation Recommendations section (mapping "include" to a Prisma `some` clause and "exclude" to a `none` clause on routing template steps, with multiple constraints combining via AND).

The contradiction surfaced during Phase 1B kickoff: the consultant flagged the conflict before drafting the filter-builder implementation prompt, since treating the matrix as Rev 2 versus Rev 1 materially affects what gets built. The user confirmed the grid spec supersedes — the mockup work validated that routing-based filtering is necessary for the grid to reach parity with the prior spreadsheet tool.

### Resolution

spec/parts_master_spec.md Filter Bar section updated:
- Removed the "Deferred filter (Rev 2)" subsection containing the "Includes Process" bullet.
- Added the routing include/exclude matrix to the Available filters table.
- Added a paragraph summarizing the matrix semantics with a pointer to spec/parts_master_grid_spec.md for full operator definition.

spec/parts_master_grid_spec.md unchanged — it was already the source of truth for the operator; this reconciliation aligned the older spec to it.

### Files affected

- spec/parts_master_spec.md (Filter Bar section updated)
- DEVIATIONS.md (this entry)

---

## 2026-06-01 — Five spec resolutions from Phase 1C mockup alignment review: filter shape, reactivation workflow, save response shape, Active column pattern, edit-dialog trigger condition

**Phase:** 1C (mockup-vs-spec alignment review, before backend implementation)
**Spec section:** spec/routing_template_editor_spec.md (Library filter, Retirement, Save behavior, Active column, Edit-time dialog trigger)
**Discovered by:** Code (via Playwright mockup interaction) during a read-only alignment review task; consultant and user resolved each finding before the spec edit landed.
**Status:** Resolved-Spec-Updated
**Commit:** 5bdbf132d011ab153063c06eb3441245934dd433

### What the spec says

spec/routing_template_editor_spec.md prior to this change had five points where the spec was either silent, misleading, or inconsistent with the Phase 1C mockup:

1. The library filter was described as "Active / Inactive / All (default: Active)", implying a three-state UI. The shape of the API filter parameter was not specified.

2. The retirement section stated templates "can be reactivated" in a single sentence without describing the reactivation workflow, dialog behavior, or audit action.

3. The post-save toast was prescribed ("Template saved. [N] WOs flagged for review.") but the API response shape that carries the count was not.

4. The library row described an "Active toggle" column, implying the indicator was directly clickable to flip state.

5. The edit-time dialog section contained a parenthetical "always the case for active templates" implying the no-dialog path could not occur for active templates.

### What was discovered

A read-only alignment review compared the Phase 1C mockup against the spec. Code interacted with the mockup via Playwright MCP and produced a structured report with three sections (alignment, gaps, inconsistencies). Three backend-relevant findings and two inconsistencies surfaced:

1. The mockup implements a binary "Show Inactive" toggle (two states: active-only or both). The spec's three-state language did not specify whether the API surface should match the UI or stay broader.

2. The mockup answers the unspecified reactivation questions implicitly: reactivation is initiated from the three-dot menu on inactive rows, is immediate (no confirmation), and writes a TemplateReactivated audit entry. The spec was silent on all three points.

3. The mockup's save path does not return a WO-flagged count to the frontend. The spec's prescribed toast requires this number; without an API contract for it, the frontend cannot display the toast. The complication is that Phase 1C has no WorkOrder layer yet, so the actual flag-creation count is structurally zero until Phase 1C+ builds out WorkOrders and the Definition Change Flag system.

4. The mockup's Active column is a static read-only indicator, not a toggle. Retire and Reactivate are accessed via a three-dot (⋯) menu on each row.

5. The mockup's edit-time dialog uses partsCount > 0 || openWoCount > 0 as the gate. A newly created active template with zero parts is a valid state — the spec's parenthetical was wrong on its face.

### Resolution

Five spec sections updated in commit 5bdbf13:

1. **Library filter** documented as three-state at the API (active=true|false|all) consistent with Vendor, MaterialSpec, User, and Part backends; the Rev 1 UI is documented as a two-state Show Inactive toggle. The inactive-only API state is reserved for future UI without backend churn.

2. **Reactivation workflow** prescribed explicitly: initiated from the three-dot menu, immediate (no confirmation), writes TemplateReactivated AuditAction. Matches the Vendor reactivation pattern from Phase 1A. The contrast with retirement (which requires confirmation due to downstream impact) is documented.

3. **Save response shape** prescribed to include a flaggedWoCount number field. In Phase 1C the value is always 0; field is present from 1C so the API contract is stable. Frontend UI behavior on the zero case (suppress toast or generic "Template saved" message) is left as a frontend decision.

4. **Active column** redescribed as a read-only indicator (green/gray dot); Retire and Reactivate actions live in a three-dot (⋯) menu on each row.

5. **Edit-time dialog trigger** rewritten to state the gate as partsReferencingCount > 0 OR openWoCount > 0, with explicit acknowledgment that a newly created template with zero parts is a valid zero-impact state.

### Files affected

- spec/routing_template_editor_spec.md (five sections updated)
- DEVIATIONS.md (this entry)

---

## 2026-06-02 — Six Phase 1D mockup alignment resolutions: column set, rollups, expand state, sort+displayOrder removal, Remove UX, Used In removal

**Phase:** 1D (mockup-vs-spec alignment review, before backend implementation)
**Spec section:** spec/bom_editor_spec.md (Component Tree Display, Tree Structure, Schema Note, Add Component, Remove Component, Viewing Parent Context, Edit-Time Dialog)
**Discovered by:** Code (via mockup source code inspection — Playwright MCP was browser-locked, so Code read the mockup's React components and state machines directly) during a read-only alignment review task; consultant walked the user through the seven backend-relevant decisions that surfaced; user resolved each before the spec edit landed.
**Status:** Resolved-Spec-Updated
**Commit:** 5da0c20

### What the spec says

Prior to this change, spec/bom_editor_spec.md had multiple sections that conflicted with the mockup's behavior or were silent on patterns the mockup had explored:

1. The Component Tree Display column inventory listed structural part identity columns (Part Type indicator, Procurement Type, Material, Stock Size, Routing) but did not include the operational columns (Stock, Buildable, Cost, Freshness, Location).

2. No subsection described operational rollups (Buildable, Cost, Freshness). The spec was silent on whether and how these were computed.

3. Tree Structure stated "Default state: all levels expanded."

4. Child rendering order was implied to follow displayOrder, with a Reorder action (drag-and-drop or up/down controls) as a defined user action updating displayOrder values for siblings.

5. Add Component included a Display Order field defaulting to next available position.

6. Remove Component was described as a per-row action available on any component row.

7. A "Used In" indicator was described as a top-of-tree element showing parent assemblies that reference the current assembly, with a click-to-list affordance.

8. No section described BOM depth limits — no soft warning threshold, no hard rejection threshold, no computation rule.

9. The Edit-Time Dialog (Definition Change Flag) section described the full flag-creation workflow without noting it was deferred to a later phase.

### What was discovered

The Phase 1D mockup explored substantially more BOM Editor surface than the spec documented. A read-only alignment review surfaced seven backend-relevant decisions and one frontend-only correction. The mockup track also produced 1893 Parts + 434 Assemblies + 2341 BOM edges of sanitized real-data integration that informed the depth-limit thresholds and operational-rollup design.

Key findings:

- The mockup wholesale replaced the spec's structural column inventory with an operational column inventory. Structural identity moved to the Part Form Sheet (opened by clicking a Part Number).
- Operational rollups (Buildable computed as the minimum buildable count across descendants weighted by quantities; Cost as a sum rollup of leaf descendants; Freshness as a subtree quality scan) were a substantial design decision absent from spec.
- The mockup expanded only the root level by default — the spec's "all levels expanded" default was never deliberately validated and would overwhelm at typical real-world depths.
- The mockup dropped displayOrder-controlled ordering entirely in favor of a fixed Parts-first alphabetical sort. The rationale (BOM order is informational, not procedural — that's routing's concern) emerged from real-data interrogation.
- Remove Component became a parent-scoped multiselect mode rather than a per-row action.
- The "Used In" indicator was absent from the mockup; the Part Form Sheet's Parent Assemblies section was already serving the parent-assembly navigation use case.
- Depth limits (soft 6 / hard 8) had been wrestled with during the mockup work and informed by real-data depth distribution (the prior shop's deepest real BOM was depth 5).

The consultant pre-resolved three items so the alignment review would not regenerate work the user had already directed:
- Cycle detection timing: save-time, not edit-time
- Search ranking placement: client-side at Rev 1 scale
- Buildable rollup on the Parts grid: noted for a later phase

The remaining seven decisions surfaced cleanly and resolved through consultant-user discussion before any code touched.

### Resolution

Ten changes landed in spec/bom_editor_spec.md in commit 5da0c20:

1. **Component Tree Display columns** replaced with the operational set (Component, Qty, Stock, Buildable, Cost, Freshness, Location). Design-intent paragraph added explaining the BOM Editor answers operational questions; structural identity lives on the Part Form Sheet.

2. **Operational Rollups subsection** added with full recurrence definitions for Buildable, Cost, and Freshness, documented as client-side computations from per-node API data. Rev 1 scale acknowledged; future-Rev server-computed path mentioned.

3. **Default expand state** corrected to root-level only, with rationale.

4. **Children rendering order** replaced with the Parts-first alphabetical sort rule. The Reorder action removed entirely.

5. **Schema note** rewritten to document the displayOrder column's removal (the schema migration follows in a separate commit).

6. **Add Component form** stripped to Part + Quantity only. The inline-row pattern prescribed; the "small modal" alternative removed.

7. **Remove Component** replaced with the parent-scoped multiselect pattern (⋮ on parent Assembly, checkbox per child row, action bar, confirmation dialog). Per-row remove on child rows gone.

8. **Edit Quantity** clarified to include the qty=0-as-remove behavior the mockup implements.

9. **Depth Limits** new section documenting soft (6) and hard (8) thresholds, the computation rule (parent-ancestry + proposed-child-subtree depth), and the rationale (visual capacity not engineering capacity; real-world max is depth 5).

10. **Viewing Parent Context** section replaced with **Parent Assembly Navigation**, explaining that parent-assembly navigation lives on the Part Form Sheet's Parent Assemblies section. The "Used In" indicator on the BOM Editor surface removed.

11. **Edit-Time Dialog (Definition Change Flag) Phase note** added at the top of the section, clarifying that the flag system is not active in Phase 1D because the WorkOrder layer does not yet exist. Mutation endpoints commit directly without the dialog or flag-creation. The target behavior described in the section remains accurate for the phase that introduces WorkOrders.

(Eleven sub-changes resolving six decisions plus one frontend-only correction. The displayOrder schema migration was a consequence of the sort-rule decision and lands in a separate commit, 74cd90e.)

### Files affected

- spec/bom_editor_spec.md (eleven sub-changes; see resolution above)
- DEVIATIONS.md (this entry)
- prisma/schema.prisma (drop displayOrder, separate commit 74cd90e)
- prisma/seed.ts (update AuditAction description, separate commit 74cd90e)
- prisma/migrations/20260603023424_drop_bom_display_order/migration.sql (new migration, separate commit 74cd90e)

---

## 2026-06-03 — ProcurementCategory placeholders (Make/Buy/MakeBuy) replaced with operational taxonomy (Stock Cut, Pre-Cut, Purchased, Sheet Metal) ahead of Phase 1E import

**Phase:** Phase 1E (data import preparation)
**Spec section:** prisma/seed.ts (ProcurementCategory seed); spec/seed_data_spec.md
**Discovered by:** User, during Phase 1E data import preparation (Part Master CSV mapping)
**Status:** Resolved — seed updated; seed_data_spec.md reconciled in same commit
**Commit:** 1c3b7fd89e2768dbf1348a39950692e498e0da10

### What was discovered

The `ProcurementCategory` seed contained placeholder values (`Make`, `Buy`, `MakeBuy`)
defined during initial schema setup that did not map to the user's operational workflow.
During Phase 1E, the Part Master CSV's category codes were analyzed against the import
mapping: the real workflow uses `PO` (Stock Cut), `CTL` (Pre-Cut), `P`/`HW` (Purchased),
and `SM` (Sheet Metal). The placeholder categories had no operational meaning and would
have required manual re-categorization of every imported part.

### Resolution

Replaced the seed with four operational categories aligned to the CSV codes from the
user's prior shop system:

- **Stock Cut** (CSV code `PO`) — raw stock cut to order
- **Pre-Cut** (CSV code `CTL`) — pre-cut blanks sourced from stock
- **Purchased** (CSV codes `P`, `HW`) — purchased/hardware parts; HW folds into Purchased as the distinction was not operationally useful to maintain separately in Rev 1
- **Sheet Metal** (CSV code `SM`) — sheet metal fabrication parts

No production Part data referenced the old category names at the time of the change;
the swap was safe. `spec/seed_data_spec.md` updated in the same commit to reflect the
new taxonomy.

### Files affected

- `prisma/seed.ts` — ProcurementCategory entries replaced
- `scripts/verify-procurement-category-service.ts` — updated for new category names
- `spec/seed_data_spec.md` — seed data spec updated to reflect operational taxonomy

---

## 2026-06-03 — Drop Part.inventoryLocation @unique constraint; replace DB-enforced uniqueness with UI warn-but-allow per shop reality discovered during Phase 1E import prep

**Phase:** 1E (data import preparation; schema reconciliation discovered during pre-import collision analysis)
**Spec section:** schema.prisma (Part.inventoryLocation @unique), spec/parts_master_spec.md (Inline Editing)
**Discovered by:** Code surfaced the collision risk while writing spec/data_import_mapping.md (commit 09b9388). Consultant analyzed the Part Master CSV's Location column and confirmed 41 collisions across 9 location values, including two placeholder-value collisions (Fab, ***) and 5 real bin-label collisions. Consultant-user discussion resolved the question.
**Status:** Resolved-Schema-Relaxed
**Commit:** f49e467

### What the spec says

Prior to this change:

- schema.prisma declared Part.inventoryLocation as `String? @unique`, enforcing one-Part-per-location at the database layer.
- /lib/errors/part.ts defined PartInventoryLocationCollisionError as a 409 DomainError thrown on P2002 collision against inventory_location.
- /lib/parts/service.ts createPart, updatePart, and updateInventoryLocation operations all branched the P2002 handler to throw the collision error.
- spec/schema.md documented the @unique constraint on inventoryLocation as one of the Part model's enforced uniqueness rules.
- spec/parts_master_spec.md Inline Editing section described inline-edit behavior for inventoryLocation without addressing the collision case.

### What was discovered

The Phase 1E data import preparation analyzed the prior shop's Part Master CSV against the Tirion schema. The Location column has 855 non-null values spanning 814 distinct locations, with 41 Parts sharing one of 9 collision-bearing locations:

- "Fab" (20 Parts): clearly a placeholder for "somewhere in the fab area, not a specific bin"
- "***" (16 Parts): clearly a sentinel for "unknown location"
- 5 real bin labels (P5-5a, B5-5a, K5-2, A3-4g, A4-4e, J4-4h), each shared by exactly 2 Parts

The collision pattern revealed that the prior tool — whose data validation in Google Sheets is case-insensitive substring match — did not enforce one-Part-per-location, and the user's operational reality is that bins sometimes hold multiple parts when physical inventory infrastructure has not kept up with the demand for new locations.

User's framing during the consultant-user discussion: "Locations SHOULD be unique, but sometimes that has been difficult because physical inventory infrastructure has not been invested in to keep up with the need for new locations. Flag it to the user but allow it is consistent with the posture of the rest of the tool, give the user information and let them decide."

The resolution is consistent with Tirion's broader posture across other surfaces (Definition Change Flag system on routing templates and BOM edits, depth-limit warnings on BOM Editor) that surface impact and let humans decide rather than enforcing at the database layer.

### Resolution

Five changes landed in commit f49e467:

1. **schema.prisma**: Part.inventoryLocation declared without @unique. Trailing comment updated to note "not enforced unique — UI confirms on collision."

2. **Migration**: relax_part_inventory_location_unique drops the Part_inventoryLocation_key unique index. No other schema changes.

3. **spec/schema.md**: documentation of inventoryLocation constraints updated to reflect the relaxation; the warn-but-allow posture documented.

4. **spec/parts_master_spec.md Inline Editing section**: new paragraph documenting the inventory-location collision-handling behavior — UI surfaces a confirmation dialog when the user enters a location already assigned to another active Part; user confirms or cancels. Rationale paragraph included.

5. **/lib/parts/service.ts**: P2002 handlers in createPart and updatePart simplified to handle only partNumber collisions; the inventoryLocation branch removed with explanatory comments pointing at the TESTS_BACKLOG follow-up.

   updateInventoryLocation: try/catch on P2002 removed entirely since the collision branch is gone.

6. **/lib/errors/part.ts**: PartInventoryLocationCollisionError class preserved as code with a comment noting it is currently unused, pending the warning-response API work tracked in TESTS_BACKLOG.md.

7. **scripts/verify-part-service.ts**: the test case that asserted PartInventoryLocationCollisionError on duplicate location was rewritten to assert successful creation with the duplicate location (which now reflects intended behavior). Updated import removes the no-longer-needed error class reference.

8. **TESTS_BACKLOG.md**: new "Inventory Location collision warning behavior on Part create/update endpoints" entry under Follow-up Implementation, scoping the future API change (warning-on-collision response shape, optional location-lookup endpoint) tied to Parts Master UI work. The change is deferred until the frontend confirmation dialog is designed; landing the API change without UI guidance risks rework.

### Files affected

- prisma/schema.prisma (Part.inventoryLocation @unique removed, comment updated)
- prisma/migrations/20260603202537_relax_part_inventory_location_unique/migration.sql (new migration)
- spec/schema.md (inventoryLocation constraints documentation updated)
- spec/parts_master_spec.md (Inline Editing section: new collision-handling paragraph)
- /lib/parts/service.ts (P2002 handlers simplified)
- /lib/errors/part.ts (class declaration comment added)
- scripts/verify-part-service.ts (test case rewritten to assert success on duplicate location)
- TESTS_BACKLOG.md (new follow-up implementation entry)
- DEVIATIONS.md (this entry)

---

## 2026-06-04 — Reorder language updated to up/down controls only; matches Phase 1C mockup decision deferred from the original alignment review (commit 5bdbf13)

**Phase:** 2 (UI work begins; pre-implementation reconciliation of a residual UI-only item from the Phase 1C alignment review)
**Spec section:** spec/routing_template_editor_spec.md (Steps section under Creating a New Template)
**Discovered by:** Consultant during Phase 2 kickoff orientation, while verifying that spec/routing_template_editor_spec.md reflected the Phase 1C reconciliation decisions before drafting the first UI implementation prompt.
**Status:** Resolved-Spec-Updated
**Commit:** 490ba62

### What was discovered

Prior to this change, spec/routing_template_editor_spec.md (Steps section under "Creating a New Template") read:

> Reorder via drag or up/down controls

This language predated the Phase 1C mockup. The original draft anticipated offering both drag-and-drop and up/down chevron controls as alternative interaction mechanisms.

The Phase 1C mockup implemented step reordering via up/down chevron controls only — no drag-and-drop affordance was built. The Phase 1C alignment review (resolved in commit 5bdbf13) identified this as a UI-only gap (Gap 3 in the review report) and noted it was not backend-relevant. Per the consultant-user practice at the time, only backend-relevant items were included in the spec reconciliation commit; UI-only items were observed but deferred.

The drag-vs-up/down decision had no backend implication — the API receives the final ordered step array regardless of how the user arranged it on the client — so deferring the spec patch was a defensible call at the time.

Phase 2 UI work changes the calculus. The Routing Template Editor is the first UI surface to build. The mockup is the authoritative design source for the build. A spec that says "drag or up/down" while the mockup implements only up/down creates implementation ambiguity at the moment the build hits this line. The cost of the spec patch is trivially small (one line); the cost of leaving the ambiguity in place is a real risk that the build hours interpret it differently than intended.

### Resolution

spec/routing_template_editor_spec.md line 74 updated from:

> Reorder via drag or up/down controls

To:

> Reorder via up/down controls on each step row

No other instances of "drag" appeared in the file (verified by full-file search before commit). The "What Can Be Edited" subsection's generic "Steps (add, remove, reorder)" language was retained as-is since "reorder" is mechanism-neutral and not ambiguous.

### Files affected

- spec/routing_template_editor_spec.md (one-line Steps section update)
- DEVIATIONS.md (this entry)

---

## 2026-06-04 — Parts Master Grid column inventory revised: modelLink/drawingLink/binMin/binMax removed; buildableCount added

**Phase:** 2 (Parts Master Grid implementation, Commit 1 of 7 — backend foundation)
**Spec section:** spec/parts_master_grid_spec.md (column inventory section)
**Discovered by:** Consultant during Parts Master prompt drafting, reconciling the original spec's column inventory (modelLink, drawingLink, binMin, binMax included) against Phase 1E user decisions (modelLink/drawingLink excluded for IP protection; binMin/binMax dropped during data import as stale fields not worth bringing forward). Additionally, the buildableCount column was added based on user request during Parts Master scope discussion — the feature surfaced from BOM Editor design work where the rollup computation became operationally salient, and was carried over into the Parts Master Grid as a filter/sort dimension with full Rev 1 treatment.
**Status:** Resolved-Spec-Updated
**Commit:** bc3c092

### What the spec says

Prior to this change, spec/parts_master_grid_spec.md (column inventory section) included:

- modelLink (linked URL field)
- drawingLink (linked URL field)
- binMin (numeric, minimum reorder threshold)
- binMax (numeric, maximum stocked count)

And did not include:

- buildableCount (the recursive BOM rollup field)

### What was discovered

Three distinct findings drove this reconciliation:

1. **modelLink and drawingLink columns are excluded by user policy for IP protection.** During Phase 1E source CSV preparation, the user explicitly withheld the Part Model Location and Part Drawing Location columns. The mapping spec (spec/data_import_mapping.md Section 4) documents these as intentionally dropped. The Parts Master spec listing them as grid columns contradicted the import decision. The grid frontend will render placeholder values ("—") for any columns that reference these fields until the user policy changes.

2. **binMin and binMax columns are dropped per user data-quality decision.** Phase 1E mapping decision (spec/data_import_mapping.md Section 4): "Stale data not worth bringing forward." These fields are also not present in the imported data. The grid column inventory listing them would surface always-null values, which is not operationally useful.

3. **buildableCount column added based on operational need surfaced during BOM Editor work and Parts Master scope discussion.** The field represents the recursive rollup of available production capacity ("how many of this Assembly could I build right now from current inventory") and was identified as a high-leverage filter dimension for shop-floor workflows. The computation lives at /lib/bom/buildable-helpers.ts as a single edges-then-DFS approach (the originally-drafted recursive CTE had subtle PostgreSQL semantics issues with multi-level mixed-depth trees; the DFS-with-memoization pattern is correct at all depths and fast at Rev 1 data scale, measured at well under a second for the imported dataset).

### Resolution

Three changes landed in commit bc3c092:

1. **spec/parts_master_grid_spec.md column inventory updated:**
   - Removed modelLink, drawingLink, binMin, binMax
   - Added buildableCount with full semantics (computation, null for non-Assemblies, sort/filter behavior, default visibility on Master View and Inventory Check)

2. **spec/parts_master_grid_spec.md new section "Buildable Count Computation"** documenting:
   - Definition (minimum buildable units from current on-hand inventory)
   - Recursive semantics (sub-Assemblies factor in)
   - Inactive child handling (treated as zero stock)
   - Refresh behavior (computed per grid query, not cached)
   - Implementation note (DFS with memoization, not a recursive CTE)

3. **prisma/seed.ts Views updated:** Master View and Inventory Check now include buildableCount in their visibleColumns. Other Views do not include it by default; users can add via custom Views.

### Files affected

- spec/parts_master_grid_spec.md (column inventory revisions; new Computation section)
- lib/bom/buildable-helpers.ts (new file with the computation)
- lib/parts/schemas.ts (PartRowSchema gains buildableCount)
- lib/parts/service.ts (queryPartsGrid integrates buildable map)
- lib/grids/sort-builder.ts (comment annotation)
- prisma/seed.ts (Views with buildableCount in visibleColumns)
- scripts/verify-buildable-helpers.ts (new)
- scripts/verify-grid-endpoint.ts (test cases 11–15)
- DEVIATIONS.md (this entry)

(No schema changes — buildableCount is computed, not stored.)

---

## 2026-06-11 — add nextTopLevelIndex counter to Project for PC-21

**Phase:** Phase 2 (Project Creation)
**Spec section:** spec/project_creation_view_spec.md
**Discovered by:** Implementation bug found during testing
**Status:** Resolved
**Commit:** 3db45e879a6e879e29933d2f7a3b3dde71dd1891

### What was discovered

PC-21 requires that TopLevelItem indices are never reused once assigned. The spec does not prescribe an implementation approach. The initial implementation computed the next index using `MAX(topLevelIndex)` over existing rows. After removing a TopLevelItem, `MAX()` drops back to the previous value, causing index reuse on the next add — violating the non-reuse requirement.

### Resolution

Added `nextTopLevelIndex Int @default(1)` to the `Project` model as a monotonic counter. `addTopLevelItem` reads the counter value, assigns it as the new item's `topLevelIndex`, and increments the counter in the same transaction. The counter never decrements on removal, guaranteeing the non-reuse invariant regardless of which rows currently exist.

This is a correct implementation of the spec's intent — not a deviation from it. The entry documents the implementation approach chosen and the failure mode of the discarded `MAX()` strategy.

### Files affected

- `prisma/schema.prisma` — added `nextTopLevelIndex Int @default(1)` to `Project`
- `prisma/migrations/` — new migration for the counter column
- `lib/projects/top-level-items.ts` — `addTopLevelItem` uses counter instead of `MAX()`

---

## 2026-06-30 — No Buyer role in UserRole enum; Purchasing routes use Manager/Admin/Lead

- **Phase:** Phase 6 — Purchasing Lens
- **Commit:** 4e212d7
- **Spec reference:** spec/purchasing_lens_spec.md (role-based access implied by Buyer persona)
- **Discovery:** The purchasing lens spec is written from a Buyer's perspective, implying
  a Buyer role. The `UserRole` enum in `prisma/schema.prisma` contains only
  `Operator | Lead | Manager | Admin`. No Buyer role exists. Purchasing routes
  accept any authenticated user (Rev 1 model); no role guard was added.
- **Impact:** All users can currently access purchasing actions. When role-based access
  is added in Rev 2, a Buyer role (or equivalent permission) will need to be introduced.
- **Resolution needed:** Add `Buyer` to `UserRole` enum (or use a permission-based model
  instead) if fine-grained purchasing access control is desired before Rev 2.

---

## 2026-07-03 — WorkOrderStep.notes orphaned column

**Phase:** Phase 6 — Detail Panel backend gaps
**Spec section:** spec/detail_panel_spec.md — Process Notes section
**Discovered by:** Claude Code, during Phase 6 audit pass
**Status:** Resolved-Accepted (pending cleanup)
**Commit:** (Phase 6 commit hash — to be backfilled)

### What the spec says

The Detail Panel spec describes process-level notes as append-only entries
attached to a specific Work Order Step — not a plain text field on the step record.

### What was discovered

`WorkOrderStep` has a `notes String?` column that predates the locked Detail Panel
spec. This field is not referenced by any service, route, or component — it is an
orphan. Phase 6 added `WorkOrderStepNote` (append-only, fully attributed) to
fulfill the spec. The `WorkOrderStep.notes` column was not dropped because:
1. It requires an explicit migration.
2. Production safety requires confirming no data exists before dropping.

### Resolution

Accepted as a known orphan. Should be dropped in a future cleanup migration
after confirming no production data exists in the field. The new
`WorkOrderStepNote` table is the canonical implementation.

### Files affected

- `prisma/schema.prisma` — `WorkOrderStep.notes String?` (orphaned, not dropped)

---

## 2026-07-03 — WorkOrderStep.notes orphaned column left in schema; new WorkOrderStepNote is canonical

**Phase:** Phase 6 — Detail Panel backend
**Spec section:** spec/detail_panel_spec.md
**Discovered by:** Claude Code (auto-generated stub by commit hook for commit 1f25aca)
**Status:** Resolved-Accepted (duplicate — see Phase 6 entry immediately above)
**Commit:** 1f25aca4a52680d80acca5c616f70de4fe4f8a16

### What was discovered

Auto-generated stub by the `update_deviations.sh` hook for commit `1f25aca`. This
duplicates the hand-authored entry immediately above: "Phase 6 — Detail Panel backend
gaps: WorkOrderStep.notes orphaned column" (same commit). The full analysis, resolution,
and affected files are documented in that entry.

### Resolution

Duplicate stub — see the hand-authored entry above (same commit, same discovery).
`WorkOrderStep.notes` is an orphaned column accepted as a known cleanup item pending
a confirmed-empty-data migration. `WorkOrderStepNote` is the canonical implementation.

### Files affected

See above entry.

---

## 2026-07-06 — Receiving Rev 1 single-WO-per-line; multi-WO partial allocation deferred to Rev 2

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/receiving_lens_spec.md — "Two Workflow Patterns" (Workflow 2: Partial Allocation)
**Discovered by:** Claude Code
**Status:** Resolved-Accepted
**Commit:** 4dca012

### What the spec says

Workflow 2 describes a partial-allocation pattern where a Supply Order Line's
received material is allocated across multiple WOs by the receiver making
individual WO-by-WO decisions. The `SupplyOrderLineAllocation` table (one row
per WO) is designed to support one line → many WOs.

### What was discovered

The two-workflow partial-allocation model is Rev 2, gated on material handling.
In Rev 1, no workflow produces a multi-WO line:
- Same-part multiplicity is handled by batches (one allocation per batch treated
  as a unit, not per member).
- Different-part-from-shared-raw-stock is the Rev 2 material-handling case.

Attempting to build the multi-WO allocation decision surface without material
handling would require a UI for "which WOs get how much from this partial pool"
that has no upstream data model to draw from. The `SupplyOrderLineAllocation`
table is retained for schema forward-compatibility but holds one row per line
in Rev 1.

Also confirmed: `completeStepAndAdvance` required **no changes** to serve
Receiving. The helper generalised cleanly past Purchasing — the abstraction held.

### Resolution

Accepted. Rev 1 `markReceived` satisfies the single allocated WO (or batch) from
a line. `recordPartialReceipt` updates receivedQty informationally (no allocation
decision required with one WO). When Rev 2 adds material handling, the allocation
fan-out goes into `recordPartialReceipt` and a new multi-WO satisfaction workflow.
A code comment in `lib/receiving/service.ts` marks the Rev 2 extension point.

Additionally documented: the **refined audit-scope rule** for ETA cascade.
`updateLineETA` writes ONE SupplyOrderLineETAUpdated (SupplyOrder-scoped) plus
ONE WOEtaUpdated per affected WO. This differs from batch-vendor audit (single
batch-scoped entry) because per-WO ETA is independently meaningful state —
a WO can diverge from the line ETA later, so "when did this WO's ETA change"
is a real per-WO question. Rule: audit at the operated-on entity, plus at each
sub-entity whose independently-meaningful state was mutated.

### Files affected

- `lib/receiving/service.ts` — single-WO model throughout; Rev 2 extension point in `recordPartialReceipt`
- `lib/receiving/types.ts` — `ReceivingRow` models one supply order line per row
- `tests/receiving-service.test.ts` — tests cover single-WO and batch-as-unit cases

---

## 2026-07-06 — Receiving Distribution Popup replaced by two-state worklist model

**Phase:** Phase 7 — Receiving Lens backend
**Spec section:** `spec/receiving_lens_spec.md` §Distribution Popup (line ~282), RV-9
**Discovered by:** Claude Code / consultant design review
**Status:** Resolved-Accepted
**Commit:** 5431f2cbdf0865d48f8e482fa9b434057d1c6f07

### What the spec says

`spec/receiving_lens_spec.md` §Distribution Popup describes a modal that fires
after every WO satisfaction action — single-WO popup for partial-allocation
satisfaction, combined popup for line-fulfilled satisfaction (RV-9). The popup
shows each satisfied WO and its next routing step, mirroring the Distribution
Lens completion modal.

### What was discovered

The Distribution Popup is a synchronous UI interaction baked into the
satisfaction flow. It has two structural problems for the Rev 1 model:

1. **Completion and distribution are conflated.** A receiver checks in an entire
   shipment (completing Receive steps) and then distributes each piece. Coupling
   distribution to the satisfaction action forces them to happen in the same
   gesture, which doesn't match the physical workflow.

2. **No persistent state.** A popup fires and disappears. There's no way for a
   receiver to see "what did I receive but not yet distribute?" — the gap between
   check-in and handoff is invisible to the system.

The two-state worklist model addresses both: `markReceived` (step completion)
and `markDistributed` (physical handoff acknowledgment) are separate events.
`distributedAt` is stamped on `WorkOrderStep` when handoff occurs. A row on the
Receiving lens's worklist has `completedAt` stamped but `distributedAt = null` =
"received, not yet distributed" — visible as a pending handoff.

### Resolution

Accepted. The Distribution Popup spec is superseded for the Receiving Lens.
The two-state model (completion + distribution as separate events) is built into
`WorkOrderStep.distributedAt` + `distributedByUserId`. This generalises to every
handling lens: Machining distributes at Machining, Assembly distributes at
Assembly. Each process's handoff is its own event — `distributedAt` lives on
`WorkOrderStep` (per-step, not per-WO) because each step distributes
independently. Distribution does NOT trigger downstream notification, integration,
or destination recording in Rev 1 — Rev 2 extension point.

The `markDistributed` guard excludes Purchase (nothing in-hand) and Distribution
(the step IS the handoff) process types. All other process types (Receive,
Machine, Assemble, Weld, Blacken, Paint, 3D Print) are distributable.
The AuditAction category is **Step** (step-scoped audit, consistent with
`StepStateChanged`).

### Files affected

- `prisma/schema.prisma` — `WorkOrderStep.distributedAt`, `distributedByUserId`, `distributedBy` relation
- `prisma/migrations/20260706190009_add_step_distribution/migration.sql` — migration
- `prisma/seed.ts` — `StepDistributed` AuditAction added
- `lib/work-orders/step-distribution.ts` — `markDistributed` service function
- `lib/errors/step-distribution.ts` — domain errors
- `lib/errors/index.ts` — exports
- `app/api/v1/work-orders/[id]/steps/[stepId]/distribute/route.ts` — POST action endpoint
- `tests/step-distribution.test.ts` — 8 tests

---


## 2026-07-08 — Rev 1 gains one-state partial receipt and an orthogonal staging flag; SO exception overlay stays Rev 2

**Phase:** Phase 5 (Receiving Lens)
**Spec section:** spec/state_model.md (Object 1, Object 5, Object 6, Hard Rules 7/22)
**Discovered by:** Consultant session with the user refining the Receiving surface
**Status:** Resolved — state_model.md updated to match build
**Commit:** 51c5f344a78c903e9f01ce09ebe614d243d1b78c

### What the spec said

- Object 1 carried no staging concept; the six WorkOrderStep states were
  presented as complete and exhaustive.
- Object 5 described Supply Orders as pure reference records with no Rev 1
  qualification on line-to-WO mapping or allocation logic.
- Object 6 deferred all partial receipt and staging to Rev 2. The Receive step
  was modeled only as a completion event with no intermediate states. Rev 2
  Foundation text implied partial receipts and the Receipt entity were both Rev 2.
- Hard Rules 7 and 22 were silent on Receive step HR7-exemption and on
  received-to-date being distinct from CompletedQty.

### What was discovered

The build and the refined receiving design already support two capabilities
the original state model assigned to Rev 2:

1. **One-state partial receipt.** The Receive step stays Ready/incomplete
   (Awaiting) while `SupplyOrderLine.receivedQty` accrues across partial
   shipments. The WO holds one state throughout — no split between received
   and unreceived portions. `recordPartialReceipt` in `lib/receiving/service.ts`
   implements this today. Only the Supply Order Exception / white-flag /
   Purchasing resurfacing overlay remains Rev 2.

2. **Orthogonal staging flag.** `WorkOrderStep.distributedAt` (target rename:
   `stagedAt`) governs worklist exit after Receive step completion without
   creating a seventh routing state. The field exists in `schema.prisma` and
   is used by the Receiving Lens to distinguish "Complete, awaiting distribution"
   from "Satisfied." This pattern (orthogonal handoff flag, not a state) was
   not anticipated in the original state model.

### Resolution

Four sections of `spec/state_model.md` updated across four commits
(9d2a6da, fbdf87f, 6bcac56, 51c5f34):

- **Object 1** — Added "Staging (Post-Completion Handoff)" subsection.
  Defines `stagedAt` as orthogonal nullable timestamp, not a seventh state.
  Six states and all transition rows unchanged. Notes build's current
  `distributedAt` naming and pending rename.
- **Object 5** — Added "Rev 1 Constraints" subsection: SO line is 1:1 with
  WO/Batch (business rule); SO carries no allocation logic; received-to-date
  is at `SupplyOrderLine`, not SO workflow. Rev 2 Foundation qualified to
  distinguish one-state partial receipt (Rev 1) from multi-WO allocation
  split and Exception overlay (Rev 2).
- **Object 6** — Expanded with received-to-date definition grounded in
  `SupplyOrderLine.receivedQty`, four-scenario state machine (Full/Partial/
  Short/Overage), HR7-exemption statement, Staged cross-reference, and
  Exception-is-Rev2 note.
- **Hard Rules** — HR22 qualified with 1:1 constraint and received-to-date
  location. HR28 added (stagedAt orthogonal, no Ready gate). HR29 added
  (received-to-date distinct from CompletedQty; Receive HR7-exempt; short
  receipts use explicit blocker).

### Files affected

- `spec/state_model.md` — Object 1, Object 5, Object 6, Hard Rules 22/28/29

---

## 2026-07-08 — HR9 removed; CompletedQty required uniformly at all steps incl Purchase/Receive; short receipt uses standard HR7 blocker

**Phase:** Phase 5 (Receiving Lens / Purchasing Lens)
**Spec section:** spec/state_model.md (Object 1, Object 6, Hard Rule 9)
**Discovered by:** Consultant session with the user, tracing HR9's original rationale
**Status:** Resolved — state_model.md updated; build changes pending (see below)
**Commit:** f277d7de302a0a7579fbf6b8051168c4736bab43

### What the spec said

- HR9: "CompletedQty is nullable at Purchase and Receive steps only." Object 1
  Completion Rules distinguished: required at all steps except Purchase and Receive.
- Object 6 (as of 6bcac56): "At completion, receiver may confirm qty, update qty, or
  leave qty null. CompletedQty is nullable at Receive steps — no enforcement in Rev 1
  (HR9)." Short receipts used a receiver-authored explicit blocker; Receive was called
  HR7-exempt.

### What was discovered

**HR9 was scaffolding for an earlier raw-material-centric SO model.** In that model, a
Purchase or Receive step might legitimately have no WO-quantity to record until
manufacturing began — the SO represented a batch of raw material not yet allocated to
specific WOs. The 1:1 SO-line-to-WO constraint (established in the prior session,
Object 5 Rev 1 Constraints) dissolved this premise: the SO line now encodes what was
ordered FOR a specific WO or Batch. The quantity exists at every step from Purchase
forward.

**Causal chain:** SO becomes WO-qty-centric (1:1) → Purchase and Receive steps always
have a demand quantity → CompletedQty can be required uniformly → HR7 applies at Receive
like any other step → short receipts (CompletedQty < Demand at completion) auto-block
via HR7, not via a separately invented explicit-blocker mechanism.

**Build gap discovered:** The current build does not write CompletedQty at Purchase or
Receive step completion:
- `markOnHand` (lib/purchasing/service.ts): calls `completeStepAndAdvance` without
  `completedQty` for both Purchase and Receive steps.
- `createSupplyOrder` purchase-step completion (lib/purchasing/service.ts): calls
  `completeStepAndAdvance` without `completedQty`.
- `markReceived` (lib/receiving/service.ts): calls `completeStepAndAdvance` without
  `completedQty`.
These are pending build changes to align the code with the uniform CompletedQty rule.

**On Hand is not a skip:** `markOnHand` completes both steps (does not skip either).
Under the uniform rule, On Hand completions must carry CompletedQty — Purchase records
the WO demand quantity; Receive records the accepted arrived quantity.

### Resolution

Three commits across Object 1 Completion Rules, Object 6, and Hard Rules
(750387d, e27090f, f277d7d):

- **Object 1 Completion Rules** — Removed the Purchase/Receive nullable exemption.
  CompletedQty required at every step on completion; null only on Skip. Added cross-step
  semantics note and On Hand build-gap note.
- **Object 6** — Removed "may leave null" and "HR9 exempt" language. Updated
  received-to-date paragraph: receivedQty is a running accumulator (distinct from
  CompletedQty which is final-at-completion). Revised four-scenario table: Short receipts
  now complete with CompletedQty < Demand → HR7 fires automatically (replaces prior
  explicit-blocker mechanism). Flagged markReceived build gap.
- **Hard Rules** — HR9 tombstoned (slot preserved, rationale noted). HR29 revised to
  remove HR7-exempt / explicit-blocker language; keeps receivedQty-is-distinct-from-
  CompletedQty truth.

### Files affected

- `spec/state_model.md` — Object 1 Completion Rules, Object 6 Receiving-Specific Rules,
  Hard Rule 9 (tombstoned), Hard Rule 29 (revised)

---

## 2026-07-08 — On Hand skips Purchase+Receive; original spec said Complete-both

**Phase:** Phase 2 (Purchasing / Receiving)
**Spec section:** spec/state_model.md — Object 1 Completion Rules
**Discovered by:** Implementation review of `markOnHand` against On Hand semantics
**Status:** Resolved — spec and build corrected
**Commits:** 3ad9eb9 (build fix), 86fd3a449a7e8db5412ccfa6c3373a224eea3b93 (spec fix)

### What was discovered

The original On Hand paragraph in Object 1 Completion Rules stated that On Hand
"completes — does not skip — both the Purchase and the adjacent Receive step" and
required CompletedQty at both completions. This was wrong.

On Hand means material is already physically present — procurement was bypassed,
no ordering occurred, no receiving occurred. Steps that were bypassed without
execution are Skipped, not Completed. The prior spec text invented a semantic for
On Hand completions (Purchase = "WO demand qty ordered for", Receive = "accepted
arrived qty") that had no grounding in real procurement activity.

The correct precedent is Fulfill-from-Stock, which also bypasses physical work and
skips all routing steps. On Hand follows the same logic but scoped to
Purchase+Receive only: both steps are Skipped, CompletedQty is null (correct per
the uniform rule — null on Skipped is not a gap), and the WO remains Open to
proceed through production steps as the next Waiting step derives Ready.

### Resolution

- `lib/purchasing/service.ts` `markOnHand`: rewrote to call `tx.workOrderStep.update({ state: "Skipped" })`
  for Purchase and adjacent Receive (replacing `completeStepAndAdvance`). Builds
  a post-skip snapshot, calls `deriveReadyAfterCompletion`, checks WO completion
  if all steps terminal. Two audit actions: `StepStateChanged` per step,
  `PurchaseOnHand` at WO scope.
- `spec/state_model.md` Object 1 Completion Rules: replaced Complete-both paragraph
  with correct Skip-both description. Skip cases list updated to include On Hand
  alongside Fulfill-from-Stock.
- Tests in `tests/purchasing-on-hand.test.ts`: fully rewritten (23 tests); confirm
  no call to `completeStepAndAdvance`, verify Skipped states, Ready derivation,
  and WO completion edge case.
- Toast in `app/(purchasing)/purchasing/page.tsx` updated to "skipped (material already in hand)".
- `mockup_track/purchasing_handoff.md` §2.3 updated to reflect Skip implementation.

### Files affected

- `lib/purchasing/service.ts` — `markOnHand` rewrite
- `tests/purchasing-on-hand.test.ts` — full test rewrite
- `app/(purchasing)/purchasing/page.tsx` — toast message
- `mockup_track/purchasing_handoff.md` — §2.3 corrected
- `spec/state_model.md` — Object 1 Completion Rules On Hand paragraph

---

## 2026-07-08 — terminology_lock.md not reconciled to state-model changes from this session

**Phase:** Phase 2 (Purchasing / Receiving)
**Spec section:** spec/terminology_lock.md (Cluster 2, 3, 4, 6; Hard Rules Summary)
**Discovered by:** Consultant session reconciling terminology to state-model fold
**Status:** Resolved — three additions and two reconciliations committed
**Commits:** 2bf8320, 5f091aa, 3e03b5a, bd0db4d, 374602b, 038744795446d1c5f51c755db5f7d35285f1f8ff

### What was discovered

After the state-model changes landed this session (partial receipt, Staged flag,
uniform CompletedQty, HR9 removal, On Hand skip fix), `terminology_lock.md` was
not yet reconciled. Specifically:

1. **Staged** had no term entry. The state_model.md Object 1 Staging subsection
   documented `stagedAt` as an orthogonal nullable completion flag (not a 7th
   state), but the terminology doc had no corresponding locked definition.

2. **Received-to-Date (`receivedQty`)** had no term entry. Object 6 introduced
   `receivedQty` as a running accumulator on `SupplyOrderLine` distinct from
   `CompletedQty`, but no terminology definition existed.

3. **On Hand** had no term entry. The state_model.md On Hand paragraph (corrected
   via commit 3ad9eb9) defined Skip semantics, but the term had no locked
   definition in Cluster 4.

4. **Completed Quantity entry** (Cluster 3) still carried the retired HR9
   nullable-exemption paragraph: "CompletedQty is nullable at Purchase and Receive
   steps in Rev 1… available but not required." This directly contradicted the
   uniform CompletedQty rule landed in the state-model fold.

5. **Skipped entry** (Cluster 4) described only the Stock Fulfillment case. The
   On Hand case (skip Purchase+Receive only, WO stays Open) was absent.

6. **Receiving entry** (Cluster 6) contained: "CompletedQty is never required at
   the Receive step in Rev 1." Directly contradicted HR42/uniform rule.

7. **Hard Rules Summary** had no rule capturing `stagedAt`-orthogonal or uniform
   CompletedQty. No summary row stated the nullable exemption (so none needed
   deletion), but two new rows were absent.

### Resolution

**Additions (three new term entries):**
- Cluster 2 (after Distribution): `### Staged` — orthogonal nullable `stagedAt`
  timestamp, not a 7th state, does not gate Ready-derivation. Build note: field
  currently named `distributedAt`; `stagedAt` locked as term of record.
- Cluster 3 (after Completed Quantity): `### Received-to-Date (receivedQty)` —
  running accumulator on `SupplyOrderLine`; distinct from CompletedQty; Rev 1
  1:1 SO-line-to-WO constraint noted.
- Cluster 4 (after Skipped): `### On Hand` — skips Purchase+Receive, WO stays
  Open; contrasted with Stock Fulfillment (skip-all + WO Complete).

**Reconciliations (two existing entries revised):**
- Completed Quantity (Cluster 3): deleted retired HR9 nullable-exemption paragraph;
  replaced with uniform framing (required at all steps; null only on Skip) plus
  cross-step semantics note.
- Skipped (Cluster 4): added On Hand as the second skip case (Purchase+Receive
  only, WO proceeds). Added null-CompletedQty-on-Skip note covering both cases.
- Receiving (Cluster 6): replaced "CompletedQty is never required at the Receive
  step in Rev 1" with correct framing (required; null only when Skipped via On Hand).

**Hard Rules Summary (two new rows appended):**
- HR41: `stagedAt` orthogonal — Ready-derivation fires at Complete regardless of
  `stagedAt`.
- HR42: CompletedQty required on completion at every step; null only on Skipped.

### Files affected

- `spec/terminology_lock.md` — Cluster 2 (Staged added), Cluster 3 (Received-to-
  Date added, Completed Quantity revised), Cluster 4 (On Hand added, Skipped
  revised), Cluster 6 (Receiving revised), Hard Rules Summary (HR41-42 appended)

---

## 2026-07-10 — rename distributedAt→stagedAt to match locked terminology

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/state_model.md, spec/terminology_lock.md
**Discovered by:** Build track alignment check prior to Receiving surface rebuild.
**Status:** Resolved
**Commit:** 7a12299bff78eb6e6cceae338ab36ee46428a226

### What was discovered

`WorkOrderStep.distributedAt` and associated symbols (`distributedByUserId`,
`markDistributed`, `StepDistributed` AuditAction) used the wrong term. The term of
record had been locked as `stagedAt` / `markStaged` / `StepStaged` in the spec corpus
(terminology commit `2bf8320`) but the build had never been updated to match.

### Resolution

Full mechanical rename across 19 files in commit `7a12299`:
- Prisma schema: `distributedAt → stagedAt`, `distributedByUserId → stagedByUserId`
- Migration `20260710000001_rename_distributed_to_staged`: RENAME COLUMN (data preserved)
- AuditAction renamed in-place via UPDATE (integer FK in AuditLog unaffected)
- All services, types, API routes, hooks, UI components, and test file updated
- Spec "pending rename" build notes in `state_model.md` and `terminology_lock.md` removed

### Files affected

`prisma/schema.prisma`, `prisma/migrations/20260710000001_rename_distributed_to_staged/migration.sql`,
`prisma/seed.ts`, `lib/work-orders/step-distribution.ts`, `lib/receiving/service.ts`,
`lib/receiving/types.ts`, `lib/detail/types.ts`, `lib/detail/process-builders/receive.ts`,
`lib/detail/wo-detail-service.ts`, `lib/detail/batch-detail-service.ts`,
`lib/api/receiving.ts`, `app/api/v1/receiving/route.ts`,
`app/api/v1/work-orders/[id]/steps/[stepId]/distribute/route.ts`,
`app/(receiving)/receiving/page.tsx`, `components/detail-panel/sections/panel-process-section.tsx`,
`tests/step-distribution.test.ts`, `spec/state_model.md`, `spec/terminology_lock.md`, `BUILD_ALIGNMENT.md`

### Tests reconciled?

`tests/step-distribution.test.ts` updated to new symbols (`markStaged`, `stagedAt`,
`StepStaged`). All 8 tests pass. No behavior change — rename only.

---

## 2026-07-10 — rewrite receiving spec to staged-gate/1:1/HR7-short design

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/receiving_lens_spec.md
**Discovered by:** Consultant session with the user (2026-07-09 receiving-surface design pass)
**Status:** Resolved-Spec-Updated
**Commit:** dab2878e63f5ba061582bb37a8a36eb0fbf12325

### What was discovered

`spec/receiving_lens_spec.md` was fully stale — it described the superseded
design in its entirety. The prior spec treated the Supply Order as the primary
entity, required a SO modal for satisfaction, provided two distinct workflow
patterns (full-line satisfaction and partial allocation across multiple WOs),
included an active Exception mechanism with Set/Clear modals, and used a
Distribution Popup as the post-satisfaction handoff surface. None of this
matched the design that had been built and refined during Phases 5–7.

The session design (2026-07-09) replaced all of this with:
- Production Row (WO/Batch) as the primary receiver object; SO as grouping/reference
- 1:1 SO-line-to-WO constraint (front-end operational; schema stays 1:many for Rev 2)
- Two-gate lifecycle: Received (step Complete) + Staged (stagedAt orthogonal flag)
- Worklist exit on Staged, not Received — implementing the custody pattern
- Receive state machine with forced Partial/Short choice on any downward qty
- HR7 applies at Receive (not exempt); Short auto-creates the blocker
- SO group header carrying Vendor and Group ETA; ETA collapses to two lines
- Detail panel in three sub-groups (SO read-only, Receipt workhorse, Process Notes)
- Exception deferred pending OD-1 (not a Rev 2 commitment)

The session design was captured in `BUILD_ALIGNMENT.md` and never folded into
the spec. This fold closes that gap.

### Resolution

Full replacement of `spec/receiving_lens_spec.md` with the owner-approved draft.
All stale sections removed (Distribution Popup, Workflow 1/2 multi-allocation
model, SO modal, Unallocated Qty columns, active Exception machinery). New
sections: 1:1 Constraint, Visibility Rules (Staged exit gate), Two-Gate
Lifecycle, Receive State Machine, Card Block Set, Supply Order Grouping, ETA
Model, Detail Panel, Row Indicators, Exception (Deferred OD-1), Putaway, Hard
Rules RV-1 through RV-13, Schema Implications, Design Notes, Rev 2 Wishlist.

Spec now aligns with the built backend (`lib/receiving/service.ts`,
`WorkOrderStep.stagedAt`, `SupplyOrderLine.receivedQty`, `StepStaged` AuditAction).

### Files affected

- `spec/receiving_lens_spec.md` (full replacement)

### Tests reconciled?

Docs-only change. No behavior change — this fold reconciles the spec to the
existing build. No new tests required.

---

## 2026-07-10 — SO Exception overlay reclassified Rev2 to deferred-pending-OD-1

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/state_model.md (Object 5 Rev 2 Foundation; Object 6 Exception paragraph and Rev 2 Foundation)
**Discovered by:** Consultant session with the user (2026-07-09/10 receiving-surface design pass)
**Status:** Resolved-Spec-Updated
**Commit:** dcb530fd746e5a0043fc40a66d5715c36db46cc8

### What was discovered

`state_model.md` Object 5 (Rev 2 Foundation) and Object 6 (Exception paragraph
and Rev 2 Foundation) classified the Supply Order Exception / white-flag /
Purchasing-resurfacing overlay as "Rev 2" in three places. During the receiving
spec fold, the receiving spec draft explicitly flagged this language as stale:
the Exception overlay is a within-Rev-1 timing decision (OD-1), anchored to
Phase 9 close, not a Rev 2 commitment. The distinction matters: "Rev 2" implies
the feature is out of scope for Rev 1 entirely; "deferred pending OD-1" means
it is in scope for Rev 1 but the timing decision is open, to be resolved at Phase
9 close when the management views that lean on exception visibility most will exist.

The `hasException` field and White row indicator are already built and
structurally present. The question is operational surfacing, not schema work.

### Resolution

Three targeted annotation changes in `spec/state_model.md`:

1. **Object 5 Rev 2 Foundation** — "multi-WO allocation split and Supply Order
   Exception overlay are Rev 2" → "deferred pending OD-1 (a within-Rev-1
   timing decision, anchored to Phase 9 close)"

2. **Object 6 Exception paragraph** — heading "Exception is Rev 2." →
   "Exception — deferred pending OD-1."; body updated: "deferred to Rev 2" →
   "deferred pending OD-1 (a within-Rev-1 timing decision, anchored to Phase 9
   close)"

3. **Object 6 Rev 2 Foundation** — "overlay also activates in Rev 2" →
   "overlay is deferred pending OD-1; if OD-1 defers rather than includes, it
   carries to Rev 2"

No state-machine behavior changes. Rev 1 Short/Overage still never auto-create
Exceptions; HR7 still carries the operational stop for Short receipts.

### Files affected

- `spec/state_model.md` (Object 5 Rev 2 Foundation; Object 6 Exception and Rev 2 Foundation)

### Tests reconciled?

Docs-only change. No behavior change. No new tests required.

---

## 2026-07-10 — Receiving sub-status corrected to seeded set, Expected removed

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/terminology_lock.md (Cluster 6, Receiving sub-status table)
**Discovered by:** Code comparison during receiving spec fold (seed vs. terminology doc)
**Status:** Resolved-Spec-Updated
**Commit:** 827545b1aa31ab43d3824bb0d95ac998f711183a

### What was discovered

`terminology_lock.md` Cluster 6's Receiving Sub-Status table listed three values:
`Expected`, `Delayed`, `Partial`. The actual `prisma/seed.ts` seeds three different
values for the RECEIVE `ProcessType`: `Partial`, `Requested Update`, `Delayed`.
Two discrepancies:

1. **"Expected" is absent from the seed.** It was never seeded — a stale placeholder
   from the prior receiving design that was removed when the sub-status set was
   decided but the terminology doc was not updated.

2. **"Requested Update" is absent from the terminology doc.** The seed has it
   with description "Vendor contacted for shipment status update." The terminology
   doc never received this addition.

This was also a `BUILD_ALIGNMENT.md` owed item under "CompletedQty-reference sweep"
(which noted a stale line in Cluster 6).

### Resolution

Replaced the three-row table in terminology_lock.md Cluster 6 Receiving with the
seeded set, using the seed's own descriptions and display order:

| Partial | Partial shipment received; awaiting remainder |
| Requested Update | Vendor contacted for shipment status update |
| Delayed | Vendor confirmed shipment delay |

No seed change — the seed was already correct.

### Files affected

- `spec/terminology_lock.md` (Cluster 6 Receiving Sub-Status table)

### Tests reconciled?

Docs-only change. No behavior change. No new tests required.

---

## 2026-11-26 — pin receivedQty as cumulative received-to-date, not per-shipment delta

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/receiving_lens_spec.md
**Discovered by:** Cycle 1 fix-up — Partial branch initially implemented as increment (delta); clarified during test authoring.
**Status:** Resolved — spec updated, build corrected, tests green.
**Commit:** a48e39aba3edc004bdeec6449b4321817e58954f (docs); 800ade3 (fix)

### What was discovered

The original Cycle 1 `markReceived` Partial branch wrote `receivedQty: { increment: receivedQty }`, treating the input as a per-shipment delta. The spec's `SupplyOrderLine.receivedQty` language ("accrues the received-to-date total") is ambiguous about whether the caller or the service accumulates. The fix-up clarified: `receivedQty` is the **cumulative** received-to-date total. The caller (UI or API client) owns accumulation; the service writes what it receives as an absolute SET. This is simpler (idempotent, safe to retry, correction-friendly) and matches the Full/Overage branch which already does a SET.

### Resolution

- `markReceived` Partial branch: changed SO line update from `{ increment: receivedQty }` to `{ receivedQty }` (SET).
- Audit `newValue.receivedQty` changed from `"+<qty>"` to `"<qty>"` (cumulative total, no prefix).
- Added one-line comment at `isDownward` computation documenting cumulative semantics.
- `spec/receiving_lens_spec.md` Receive State Machine: added cumulative input-semantics clarification block.
- Corrections (downward revision) remain permitted — no monotonicity guard added.

### Files affected

- `lib/receiving/service.ts`
- `spec/receiving_lens_spec.md`
- `tests/receiving-service.test.ts`

### Tests reconciled?

Yes. Partial assertion flipped from increment to SET; audit-format assertion updated; new "SETs cumulative value even when line has prior partial receipts" assertion added; split-shipment completion regression added (prior 4, cumulative 5 → Full fires).

---

## 2026-11-26 — ETA divergence is per-line; a batch carries one ETA; retire staged-release rationale

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/receiving_lens_spec.md
**Discovered by:** Cycle 2 fix-up review — batch staging implementation surfaced
the ambiguity: what does "per-WO ETA" mean when a batch's members must move as a
singular entity?
**Status:** Resolved — spec updated
**Commit:** f4a5ef55b3ffc6548d02bbd5ed0926eeeba55850

### What was discovered

The prior ETA Model section described a "per-row WO ETA" editable override with
divergence flagging, using language borrowed from a multi-allocation model where
one Supply Order line could feed multiple unrelated WOs over time. Under the Rev 1
1:1 constraint (one SO line → one standalone WO or one Batch), that rationale
evaporates.

Specifically: for a Batch, the prior text implied each member `WorkOrder.eta` could
diverge independently. But a batch is one Supply Order line fanned out as proportional
allocations — the line's ETA is the batch's ETA. Per-member ETA divergence would mean
splitting a singular delivery event, which has no business meaning at this shop scale.

RV-10 also used "non-diverged member rows" — a phrase inherited from the old model
that conflated SO-header cascade with per-member write behavior.

### Resolution

Replaced the ETA Model section with an approved clarification:
- ETA divergence is **per-row (per-line)**: different lines in the same shipment can
  arrive at different times; this is the only divergence Rev 1 models.
- A Batch carries **one ETA**: `WorkOrder.eta` on batch members is a propagation
  target only, not an independently editable field. Editing one batch member's ETA
  in isolation is not an exposed operation.
- Retired the "staged-release" rationale (material released from one line to multiple
  unrelated WOs over time) — the 1:1 constraint removes this case entirely.
- Tightened RV-10: "non-diverged member rows" → "the SO's other rows".

Confirmed does not contradict `state_model.md` Universal Rule 6 (operation scope
follows the operated-on entity — a batch ETA edit is batch-scoped; per-member
`WorkOrder.eta` writes are storage mechanics, not independent operations).

### Files affected

- `spec/receiving_lens_spec.md` — ETA Model section replaced; RV-10 tightened

### Tests reconciled?

No behavioral change to existing service code — `updateWOETA` and `updateLineETA`
already implement the correct semantics (per-WO eta is a propagation write, not
exposed as an independent batch-member operation). No new tests needed.

---

## 2026-11-26 — WorkOrder.eta is a propagation target, not independently editable per-member

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/schema.md
**Discovered by:** Reviewer flagged (commit f4a5ef5 review) that `schema.prisma` and
`spec/schema.md` still described `WorkOrder.eta` as "independently editable" after
the ETA Model section in `receiving_lens_spec.md` was updated to say it is a
propagation target only.
**Status:** Resolved — schema comment updated
**Commit:** 2384e5ac650e39e1803d53ba93d9ee40cc67c3d5

### What was discovered

`schema.prisma` line 219 and `spec/schema.md` line 464 both read:
> "per-WO ETA, independently editable; receives propagated updates from Supply Order
> Line ETA edits"

This directly contradicts the ETA Model landed in f4a5ef5, which establishes that
`WorkOrder.eta` is a propagation target — set by `updateLineETA` cascades — and that
editing one batch member's ETA in isolation is not an exposed operation. The
"independently editable" language was left over from the pre-1:1-constraint model
where individual WOs could diverge from their line.

### Resolution

Comment-only replacement in both files to match the settled ETA model:
> "per-WO ETA; a propagation target for the row's Supply Order Line ETA (cascades
> to all member WOs on a line ETA edit). Not edited per-member for a batch — a batch
> carries one ETA. See receiving_lens_spec.md ETA Model."

`spec/schema.md` lines 861–862 (SupplyOrderLine.eta propagation note) are already
consistent and left untouched. AuditAction entries (`WOEtaUpdated`) and RD4/RD13
changelog entries deferred — their disposition depends on the `updateWOETA` decision
in Cycle 3.

### Files affected

- `prisma/schema.prisma` — `WorkOrder.eta` field comment updated
- `spec/schema.md` — same comment updated at line 464

### Tests reconciled?

No behavior change. `updateWOETA` service function and its tests are unchanged.
No new tests needed.

---

## 2026-11-27 — ETA inheritance model — line/group override, WorkOrder.eta not materialized

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/receiving_lens_spec.md
**Discovered by:** Cycle 3 implementation — prior spec described WorkOrder.eta as "independently editable" and updateLineETA as cascading to WorkOrder.updateMany.
**Status:** Resolved — spec and code updated to inheritance model
**Commit:** 3281d73b4f37c1fc8e22b2e33658f6ee14952203

### What was discovered

The original ETA model cascaded `SupplyOrderLine.eta` edits to all member `WorkOrder.eta` fields in the same transaction, treating `WorkOrder.eta` as a materialized propagation target. This conflicted with the Rev 1 1:1 SO-line-to-WO/Batch constraint (each line maps to exactly one standalone WO or one batch) and introduced unnecessary write amplification. For batches, there is no meaningful per-member ETA — a batch moves as a unit under one line ETA. Additionally, the original design obscured the correct read-time semantics: the effective ETA of a row is the line override if set, falling back to the SO group ETA.

### Resolution

Adopted ETA inheritance model: effective row ETA = `line.eta ?? SupplyOrder.expectedEta`, computed at read. `WorkOrder.eta` is NOT written by the receiving ETA flow — it is reserved for a future downstream per-WO arrival contract (e.g., a machining lens that tracks when a specific WO's material arrived at the machine). `updateLineETA` now sets only `SupplyOrderLine.eta` with no cascade. `updateSupplyOrderGroupETA` sets `SupplyOrder.expectedEta`. `updateWOETA` removed entirely. `WOEtaUpdated` AuditAction retained in seed for historical log references but marked deprecated.

### Files affected

- `lib/receiving/service.ts` — rewritten updateLineETA, new updateSupplyOrderGroupETA, removed updateWOETA
- `lib/receiving/types.ts` — dropped woETA from ReceivingRow, added SupplyOrderHeader
- `lib/api/receiving.ts` — new SupplyOrderHeaderWire, useUpdateSupplyOrderETA, removed useUpdateWOETA
- `app/api/v1/receiving/supply-orders/[id]/eta/route.ts` — new group ETA route
- `app/api/v1/receiving/wos/[id]/eta/route.ts` — deleted
- `prisma/seed.ts` — added SupplyOrderETAUpdated, deprecated WOEtaUpdated description
- `spec/receiving_lens_spec.md` — ETA Model section revised
- `spec/schema.md` — AuditAction table updated, RD16 added
- `prisma/schema.prisma` — eta comments updated

### Tests reconciled?

Yes — `tests/receiving-service.test.ts` updated: updateLineETA tests assert no cascade and one SO-scoped audit; updateWOETA tests replaced with updateSupplyOrderGroupETA tests; getReceivingViewData tests added. 48 tests pass.

---

## 2026-11-28 — Receiving sub-status → partial-reasons + note; drop Delayed/Requested Update

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/terminology_lock.md
**Discovered by:** Owner decision, 2026-11-28 — sub-status model rethought during Cycle 4 Receiving surface rebuild.
**Status:** Resolved — terminology and spec updated; seed/schema/code changes deferred to step 2.
**Commit:** 908868c8ed47930df13c8c96fb92871a744a5b83

### What was discovered

The prior Receiving Sub-Status vocabulary (Delayed / Partial / Requested Update, corrected from Expected / Delayed / Partial in Cycle 1) conflated two distinct concerns: receipt-progress state and late-order awareness. "Delayed" and "Requested Update" are really lateness signals — they describe what the vendor is doing about an overdue order, not the disposition of a partial shipment. Setting a "Delayed" sub-status on a Receive step does not give the receiver any actionable information about how to handle the partial goods; it duplicates what an overdue ETA already communicates and goes stale the moment the order is rescheduled.

This supersedes the Cycle-1 correction (`spec/receiving_lens_spec.md` Schema Implications note, which corrected "Expected / Delayed / Partial" to "Partial / Requested Update / Delayed").

### Resolution

Receiving sub-status is redefined as a **partial-receipt reason** — a mandatory choice when marking a Partial receive, capturing *why* the shipment is incomplete:

- **Split Shipment** — order shipped complete, arriving in multiple packages / from multiple locations; remainder in transit.
- **Backordered** — vendor shipped available stock; remainder backordered or still being processed.
- **Contact Vendor** — packing slip doesn't explain the shortfall; awaiting vendor follow-up.

An optional free-text note (≤200 chars) accompanies the reason. Reason + note are editable from the grid as the situation evolves.

Late-order awareness is explicitly excluded from the sub-status model. An overdue ETA is self-evident and resolves into a new ETA or a Blocker (tracked in DEFERRED.md under "WO-level delay awareness"). A date-relative "Delayed" sub-status goes stale once rescheduled and adds no information the ETA field doesn't already carry.

### Files affected

- `spec/terminology_lock.md` — Cluster 6 Receiving Sub-Status replaced with partial-reasons model
- `spec/receiving_lens_spec.md` — Card Block Set status region, Receive State Machine Partial row, Detail Panel Receipt sub-group, RV-6, Schema Implications updated (Commit 2 of this cycle)

### Tests reconciled?

Docs-only change this cycle. The seed (`Partial / Requested Update / Delayed`) and schema will be updated in step 2. No test changes needed until the seed is replaced.

---

## 2026-11-28 — Partial captures a reason + note (Split Shipment/Backordered/Contact Vendor)

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/receiving_lens_spec.md
**Discovered by:** Companion to 908868c (terminology Cluster 6 revision) — same owner decision; spec surface reconciled in this commit.
**Status:** Resolved — spec updated; card/panel/state-machine sections reconciled to partial-reasons model; seed/schema/code deferred to step 2.
**Commit:** 6437beecca6739defc6a8f83bfe10ba85ebe4e7b

### What was discovered

The `receiving_lens_spec.md` still referenced the prior sub-status vocabulary (Delayed / Partial / Requested Update) in four locations: the Card Block Set status region, the Receive State Machine Partial row, the Detail Panel Receipt sub-group, and the Schema Implications sub-status note. These needed reconciliation to the partial-reasons model established in Cluster 6 (see 908868c).

### Resolution

All four locations updated. The Detail Panel Receipt sub-group changes from an editable "Delayed / Partial / Requested Update" field to a read-only display of reason + note (editable from the grid, not the panel — consistent with the panel's read-heavy role for receipt fields). RV-6 updated to note reason capture and grid editability. Schema Implications updated to reflect the new seed values and to explicitly exclude delay/late-order awareness from the sub-status model.

### Files affected

- `spec/receiving_lens_spec.md` — Card Block Set, Receive State Machine, Detail Panel, RV-6, Schema Implications
- `DEVIATIONS.md` — stub for 908868c filled (this commit also appended automatically)

### Tests reconciled?

Docs-only. No test changes until seed/schema/code updated in step 2.

---

## 2026-11-28 — seed_data_spec Receive sub-statuses → partial-reason model

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/seed_data_spec.md
**Discovered by:** Reviewer (cc8f38e review, 2026-11-28)
**Status:** Resolved — spec updated to match implementation
**Commit:** 3051d01d81444b0578d63a0298cc630c28923f2c

### What was discovered

`seed_data_spec.md` §2 "Receive Sub-Statuses" still listed the old Partial /
Requested Update / Delayed rows after the owner decision (documented in
`receiving_lens_spec.md` and `terminology_lock.md` Cluster 6) to replace them
with partial-receipt-reason values. The seed (`cc8f38e`) had already been
updated; the spec was left stale. No `Deviates-From` footer was present on the
seed commit, so the stub was not auto-created at that time.

### Resolution

Updated `spec/seed_data_spec.md` §2 to show the three partial-reason values
(Split Shipment / Backordered / Contact Vendor) with descriptions, and added an
explanatory paragraph noting the optional `subStatusNote` field and that
late-order awareness is deferred. Spec now matches the seed, `terminology_lock`
Cluster 6, and `receiving_lens_spec.md`.

### Files affected

- `spec/seed_data_spec.md`

### Tests reconciled?

Docs-only change — no test update needed.

---

## 2026-11-28 — Receiving detail panel folded to read-only 3-sub-group; grid is control surface

**Phase:** Phase 7 — Receiving Lens
**Spec section:** spec/receiving_lens_spec.md
**Discovered by:** Owner decision during Phase 7 build close.
**Status:** Resolved — spec and code updated in same cycle.
**Commit:** 68d13d8d03dec694f5edd20a71a0698f69d52563

### What was discovered

The prior spec described Sub-group 2 (Receipt) as "the workhorse; management's control point" with editable fields — Receipt state, WO ETA, Staged state — editable from the panel. During the Phase 7 receiving surface rebuild the owner decided the Receiving lens is operationally light enough that the grid is a fully adequate control surface, and the panel's purpose is cross-functional context visibility only. The editable-panel design was therefore never built.

### Resolution

Owner-approved decision: Receiving detail panel is entirely read-only. The spec's "Detail Panel — Process-Specific Section" was replaced with the read-only 3-sub-group design (Supply Order · Receipt read-only · Process Notes). Code (ReceivingContent rebuild) landed in commit 5e873c0 in the same cycle. OPEN_DECISIONS.md OD-4 defers the question of panel editability in management views (Project View / Operations) to Phase 9 close, when those surfaces exist and can inform the call.

### Files affected

lib/detail/types.ts, lib/detail/process-builders/receive.ts, lib/detail/wo-detail-service.ts,
lib/detail/batch-detail-service.ts, components/detail-panel/sections/panel-process-section.tsx,
spec/receiving_lens_spec.md, BUILD_ALIGNMENT.md, OPEN_DECISIONS.md

(Code commits: 5e873c0, e19f9bb. Docs commit: 68d13d8.)

### Tests reconciled?

None — UI/read-path change; no business-logic or transaction tests apply per the Rev 1 testing
approach. Type-check green.

---

## 2026-11-29 — All nine ProcessTypes get dedicated Rev 1 lenses (was five)

**Phase:** Phase 8 — Machining Lens and Remaining Execution Lenses
**Spec section:** spec/configuration_management_spec.md
**Discovered by:** Owner review during Machining lens build
**Status:** Resolved — spec updated, addendum created (commit 65d05d2)
**Commit:** 65d05d23c455addb0fcb68fef20819fe3f85b621

### What was discovered

The original spec limited dedicated execution lenses to five ProcessTypes
(Purchasing, Receiving, Machining, Assembly, Distribution) and managed the
other four (Weld, Blacken, Paint, 3D Print) via Operations Lens / Project
View. The stated reasons were operator computer-literacy constraints and
a Rev 2 deferral for 3D Print — all org-specific idiosyncrasies.

Owner decision: these rationales do not belong in a portfolio build. All
nine processes get first-class execution lenses in Rev 1.

### Resolution

- Revised `spec/configuration_management_spec.md` ProcessTypes section:
  all nine have dedicated lenses; superseded rationale preserved as a
  noted-not-standing block.
- Revised `spec/schema.md` ProcessType notes: same correction.
- Updated `BUILD_ROADMAP.md` Phase 8: added Blacken, Paint, 3D Print, Weld.
- Created `spec/process_lens_addendum.md` documenting lens shapes:
  Blacken (outside-vendor Ready→Sent→Received→Complete, no scrap),
  Paint (single-stage Ready→Complete, no qty),
  3D Print (Ready→Started→Complete + scrap, no raw-material column),
  Weld (children-gated, detail deferred to Assembly build).
  Also documents children gate as shared WO-level behavior with an open
  question on current enforcement.

### Files affected

spec/configuration_management_spec.md, spec/schema.md, BUILD_ROADMAP.md,
spec/process_lens_addendum.md (new)

### Tests reconciled?

Documentation-only change. No code, schema, or business logic touched.
No tests apply.

---

## 2026-11-28 — Defer machine-scheduling fields (machine req/assign, time estimates, eng notes) to Rev 2

**Phase:** Phase 8 — Machining Lens
**Spec section:** spec/machining_lens_spec.md
**Discovered by:** Owner decision at Machining Lens kickoff.
**Status:** Resolved — deferred by owner decision
**Commit:** 7f8e36126df8b32cec0b2d84c825686a9224c5a7

### What was discovered

The original machining_lens_spec.md included machine-scheduling fields in
the Rev 1 Grid Columns table and Side Panel process section: Machine Required,
Machine Assignment, Setup Time Estimate (engineering estimate + operator
revision), Machining Time Estimate (engineering + operator revision), and
Engineering Notes.

These fields require a scheduling subsystem (machine capacity model, time-block
reservation, operator-revision storage on the routing template step) that is not
in Rev 1 scope. The spec also incorrectly claimed Machining was "the first
process lens built" and "establishes the pattern" — Purchasing (Phase 6) and
Receiving (Phase 7) already established the pattern.

### Resolution

Owner decision: remove machine-scheduling fields from Rev 1 scope. Keep in Rev 1:
Operator Assignment (WorkOrderStep.assignedUserId), Process Sub-Status,
Previous Production History (read-only), Process Notes.
Fix the stale "first lens / establishes the pattern" claim.
Deferred fields explicitly noted in spec with "Deferred to Rev 2" callouts.

### Files affected

spec/machining_lens_spec.md

### Tests reconciled?

None — spec-only fold; no business-logic or transaction tests apply.

---

## Machining Lens: batch scrap attribution — lead member only

**Phase:** 8
**Spec ref:** spec/machining_lens_spec.md
**Status:** Resolved — working assumption recorded
**Commit:** 2c8b42d

### Discovery

The spec does not specify how total scrap quantity should be attributed across batch
members when completing a batch machine step.

### Analysis

The `scrapQty` field lives on `WorkOrderStep` (per-step). For a batch completion the
caller provides one aggregate scrap qty. The simplest defensible approach is to record
the whole batch scrap on the lead member's step (index 0) and leave other members at
null, matching how `completedQty` is recorded per-member.

### Resolution

Recorded lead-member-only as working assumption. If Phase 9 / reporting needs
per-member scrap tracking, this entry will be revisited.

---

## 2026-11-28 — Broaden Machining visibility to a pipeline (include Waiting, toggle to hide)

**Phase:** Phase 8 — Machining Lens
**Spec section:** spec/machining_lens_spec.md
**Discovered by:** Implementation — building the candidacy query exposed a planning gap.
**Status:** Resolved — spec updated and implementation complete (commit 1118fd3).
**Commit:** c4eb01204ddf2273f09b58d03b2bce27e1741b0b

### What was discovered

The original Visibility Rules limited the Machining Lens to Ready and Started steps
only. During implementation, it became clear this creates a blind spot: production
managers and lead machinists need to see what is coming (Waiting steps) alongside
what is executable, in order to plan machine utilization and anticipate material
readiness. The original "active step only" rule is correct for Purchasing and
Receiving (where the lens only owns actionable rows), but Machining benefits from a
pipeline view because setup sequencing and unattended-runtime planning require
forward visibility.

Additionally, the original spec did not describe the Raw Material Spec column as
combined (stockSize + materialSpecName), and did not list Length, Proc Type, or Next
Process as columns — all of which are directly available on the Part relation and
provide useful planning context in the queue.

### Resolution

Spec updated to pipeline model: a row appears when the Machine step is Waiting,
Ready, or Started. Waiting rows are read-only (no Start action). Toolbar toggle
"Include Waiting" (default ON) lets operators filter to executable-only. Grid column
table updated to reflect new columns (Length, Proc Type, Next Process) and correct
default-visible set. Implementation in feat commit follows.

### Files affected

- `spec/machining_lens_spec.md` — Visibility Rules, Grid Columns, Operator Actions
- `lib/machining/service.ts` — candidacy filter extended to include Waiting
- `lib/machining/types.ts` — new fields: blankLength, procurementCategoryName, nextProcess
- `lib/api/machining.ts` — MachiningRowWire extended with same 3 fields
- `app/(machining)/machining/page.tsx` — columns, toggle, ProcessStateCell gating

### Tests reconciled?

_Update or add tests for the changed behavior, or note why none are needed._

---

---

## Distribution demand semantics — Cycle 1 scope cut

**Phase:** 8
**Deviates-From:** spec/distribution_lens_spec.md
**Commit:** f77c80a
**Status:** Accepted scope cut (not a defect)

### What the spec says

Distribution Rules §"Produced ≥ Demand": "System allocates quantities to projects in priority order" — implying cross-project pooling where a single produced batch is rationed across all projects demanding the same part, filling highest-priority projects first, with the residual going to stock.

### What was built

`distribute()` treats the WO's own `quantity` (standalone) or Σ of batch-member quantities (batch) as the total demand. When produced ≥ demand, each demanding WO/member is filled in full and the remainder routes to `Part.stockCount`. There is no cross-project pooling, no priority-order rationing.

### Why this is acceptable for Rev 1

Full cross-project allocation requires a material-handling model (OnHand / Allocated / Available slots) to know which of several open WOs for the same part are "consuming" a given production run. That model is explicitly deferred to Rev 2 per `BUILD_ROADMAP.md`. In Rev 1 a WO is compiled against specific demand; the production run that fulfils it was started for that WO, so the WO/batch is the natural demand boundary. Excess → `Part.stockCount` is consistent with the spec's own note ("stock quantities updated") and resolves the open question flagged in `spec/open-questions.md` around cross-project stock attribution.

**Priority clarification:** priority governs ONLY rationing under shortfall. When produced ≥ demand, every demanding WO is filled in full — priority is therefore irrelevant in the happy path. Priority-order rationing is the Phase 9 split/adjust/reorder path (shortfall → Blocked), not an in-lens allocation step in Cycle 1.

### Resolution path

Rev 2 material-handling model. No code changes needed in Rev 1. `distribute()` already seams to Phase 9 on shortfall — that seam is the correct intercept point for future cross-project rationing logic.

### Files affected

- `lib/distribution/service.ts` — `distribute()`


## 2026-11-29 — distribute() uses WO-scoped demand; cross-project pooling is Rev-2 scope

**Phase:** Phase 8 — Process Lenses
**Spec section:** spec/distribution_lens_spec.md
**Discovered by:** Reviewer sweep on f77c80a
**Status:** Accepted scope cut — see hand-authored entry above (commit f77c80a) for full rationale.
**Commit:** cef813b52d84c2b59d0a4b559d6dff2810be9895

### What was discovered

See entry above: "Distribution demand semantics — Cycle 1 scope cut" (f77c80a). This hook-generated
stub duplicates that entry. Full analysis, resolution, and affected files are documented there.

### Resolution

Accepted. Cross-project pooling deferred to Rev 2 material-handling model. See above entry.

### Files affected

- `lib/distribution/service.ts` — `distribute()`
- `spec/distribution_lens_spec.md` — priority-order step annotated
- `FINDINGS_LOG.md` — batch-demand skew finding logged

### Tests reconciled?

No test changes needed. The Rev 1 lockstep-batch invariant means the skew is inert; the finding
is logged in FINDINGS_LOG.md with a Phase 9 reopen trigger.

---

## 2026-11-29 — adjustment-note enforcement moved to service layer; spec implies UI-only (DIST-NOTE-1)

**Phase:** Phase 7→8 (Distribution Lens — Cycle 3 refinements)
**Spec section:** spec/distribution_lens_spec.md
**Discovered by:** Claude Code, following reviewer [Medium] concern on commit 2468fd0
**Status:** Resolved — DIST-NOTE-1 service enforcement in place
**Commit:** 3690bbe56c3287b9b81de1bac8c9d66620bccd98

### What was discovered

`spec/distribution_lens_spec.md` describes the adjustment note requirement as a
UI-level behavior: the distribute dialog prompts for a note when the operator
changes the confirmed produced quantity away from the derived value (lines 79–83,
102–103). The spec's note requirement is specifically scoped to the blocker/shortage
path — it does not mandate server-side enforcement for produced-qty overrides.

The service layer (`distribute()`) had no corresponding enforcement — an API caller
could pass `confirmedProducedQty` with no note and succeed silently, bypassing the
UI guard.

### Resolution

Added `AdjustmentNoteRequiredError` (422 BUSINESS_RULE_VIOLATION, constraint: `DIST-NOTE-1`)
to `distribute()` before the transaction begins. The check fires when `confirmedProducedQty`
is provided and differs from the derived produced quantity but `adjustmentNote` is absent.

This is a **defense-in-depth deviation**: the spec does not mandate server-side enforcement
of this rule, but service-layer enforcement prevents silent note-less overrides from API
callers (web UI, future integrations). `DIST-NOTE-1` is the rule identifier used in the
error class and `details.constraint` payload.

A code comment in `lib/errors/distribution-errors.ts` was later corrected (commit `67d9104`)
to reference DIST-NOTE-1/DEVIATIONS rather than implying spec backing that does not exist.

### Files affected

- `lib/distribution/service.ts` — `AdjustmentNoteRequiredError` check before transaction
- `lib/errors/distribution-errors.ts` — `AdjustmentNoteRequiredError` class; comment corrected in `67d9104`
- `tests/distribution-service.test.ts` — 3 new tests covering reject/equal-qty/note-present boundary

### Tests reconciled?

Yes — 3 unit tests added covering all three branches of the DIST-NOTE-1 guard (reject when
note absent and qty differs, pass when qty equals derived, pass when note is present). No spec
test changes needed; this is a service-layer addition not reflected in spec.

---

<!-- Duplicate stub removed 2026-11-30. Full resolved entry is at top of file:
     "Children-gate cascade covers WELD-first WOs via generic first-step logic" (commit 7c703c9).
     Commit 47276855 auto-generated this stub; it was mislabeled Phase 7 and superseded. -->

## 2026-12-01 — Planned given per-WO home (WorkOrder.plannedQuantity); reconciles batching vs purchasing spec

**Phase:** Phase A (Planned Decoupling — schema foundation)
**Spec section:** spec/purchasing_lens_spec.md (Grid Columns and Side Panel); spec/batching_lens_spec.md §Planned Quantity
**Discovered by:** Consultant (pre-implementation planning)
**Status:** Resolved-Spec-Updated
**Commit:** 3a9b80d431226565b5f38c7af53d84eacad09fa1

### What was discovered

The batching spec says Planned Quantity is editable on each Production Row (per-WO for standalone,
per-batch for batched). The purchasing spec said Planned Quantity "falls back to WO demand when
standalone" — implying planned was batch-only and standalone rows simply used demand. These two
specs contradicted each other: the batching spec implies a standalone WO can carry its own planned
overage, the purchasing spec implies it cannot.

Additionally, `confirmDraft`'s standalone branch dropped any planned a planner set, and the
purchasing lens hardcoded standalone `plannedQty = demand`, leaving no place for a standalone
planner to record an overage target.

The root cause: `ProductionBatch.plannedQuantity` existed but no equivalent field existed on
`WorkOrder`. Planned was implicitly batch-only even though the batching spec treated standalone
rows as first-class planning targets.

### Resolution

Approved resolution: planned attaches to whichever object Qty Planning acts on.
- `WorkOrder.plannedQuantity Decimal?` added (nullable; null = use demand). Phase A: schema only.
- `ProductionBatch.plannedQuantity` unchanged.
- Both specs updated: purchasing spec now says "falls back to demand when no planned is set";
  batching spec §Planned Quantity notes the storage split.
- `effectivePlanned()` helper in `lib/work-orders/planned-quantity.ts` encodes the two-branch
  semantics: batched → batch.plannedQuantity ?? batch.totalQuantity; standalone → wo.plannedQuantity ?? wo.quantity.
- Lens wire-up (Phases B and C) is deferred; nothing behaves differently after Phase A.
- **2026-12-01 follow-up:** Phases B and C shipped and squash-merged as 967dd2a. All eight
  execution lenses (purchasing, receiving, machining, blacken, paint, print-3d, assembly, weld)
  now surface `effectivePlanned`. Full suite: 381 tests pass.

### Files affected

- `prisma/schema.prisma` — `WorkOrder.plannedQuantity Decimal?` added; false comment removed
- `prisma/migrations/20261201155516_add_wo_planned_quantity/migration.sql` — migration
- `lib/work-orders/planned-quantity.ts` — `effectivePlanned` helper
- `tests/planned-quantity.test.ts` — 6 unit tests (all 4 cases + ≥-demand invariants)
- `spec/purchasing_lens_spec.md` — two phrasings updated
- `spec/batching_lens_spec.md` — storage-split note added to §Planned Quantity
- `spec/schema.md` — `plannedQuantity` added to WorkOrder model; PQ1 change log entry

### Tests reconciled?

New unit tests added in `tests/planned-quantity.test.ts` covering all four semantic cases
(batched w/ and w/o batch planned; standalone w/ and w/o wo planned) plus the ≥-demand
invariant. Full suite: 354 tests pass.

---

## 2026-12-03 — Project View walkthrough refinements (Cycle 2c-0)

**Phase:** Phase 9
**Spec section:** spec/project_view_spec.md, spec/detail_panel_spec.md
**Discovered by:** User (walkthrough review)
**Status:** Resolved-Spec-Updated
**Commit:** 236082ce

### What the spec says

The Project View spec describes BOM indent depth as `bomDepth` (actual depth in
the BOM hierarchy). The detail panel spec does not describe the step-state visual
helper as a shared module. The Project View column defaults, assembly row
treatment, and routing column sizing are described at a high level without exact
Tailwind values.

### What was discovered

During walkthrough of the built Project View, the following refinements were
identified:

1. **Indent-by-visible-ancestors**: `bomDepth` (true BOM depth) is wrong when
   ancestors are hidden by the project filter. The correct metric is `indentDepth`
   = count of visible ancestors in the current row set. These can differ when a
   project is hidden but a blocked descendant remains visible (PV-22).

2. **Default showUnreleased=false**: The default of `showUnreleased: true` clutters
   the grid for typical users who work on Open WOs. Changed to `false`.

3. **Status and Sub-Status hidden by default**: These columns add noise for the
   default view. Hidden by default; can be shown via the column picker.

4. **Batch column removed**: The "B" marker in the Part # cell replaces the
   dedicated Batch column. Same batch expansion and panel-open behavior but no
   wasted column width.

5. **Assembly row treatment**: `bg-muted/30` from Cycle 2b was too subtle.
   Replaced with dark grey background + white text (light) / lighter grey + bold
   (dark), plus a 4px teal left edge. Blocked red edge takes priority.

6. **Step-state shared helper**: `getCompactPillClass` in page.tsx was duplicating
   logic present in the expanded chip and detail panel. Extracted to
   `lib/routing/step-visual.ts` with an exhaustive switch and never-guard.

7. **Dynamic routing column width**: Static 220px was under-fitting long routings
   and over-fitting short ones. Now computed as `maxSteps × chipWidth + gaps`,
   recomputed when mode or visible rows change.

### Resolution

All items resolved in Cycle 2c-0 on branch `feat/project-view-refinements`:
- `lib/project-view/view-shaping.ts`: `indentDepth` per visible row, `showUnreleased: false`
- `lib/routing/step-visual.ts`: new shared helper
- `app/(project-view)/project-view/page.tsx`: columns, row styling, B marker, dynamic width
- `components/detail-panel/sections/panel-routing-detail.tsx`: uses shared helper
- `spec/project_view_spec.md`: updated defaults, column notes, assembly treatment
- `spec/detail_panel_spec.md`: added step-state helper reference
- `tests/project-view-view-shaping.test.ts`: 5 new indentDepth tests + updated default test

### Files affected

- lib/project-view/view-shaping.ts
- lib/routing/step-visual.ts (new)
- app/(project-view)/project-view/page.tsx
- components/detail-panel/sections/panel-routing-detail.tsx
- spec/project_view_spec.md
- spec/detail_panel_spec.md
- tests/project-view-view-shaping.test.ts

---

## 2026-12-04 — Compact pills: circles, not rounded rectangles

**Phase:** Phase 9
**Spec section:** spec/project_view_spec.md (Routing Grid, Compact mode)
**Discovered by:** Owner visual review
**Status:** Resolved-Spec-Updated
**Commit:** (see fix(project-view): compact routing pills back to circles)

### What the spec says

The Routing Grid compact mode described "icon-sized colored pills" without
specifying shape. Prior implementation used rounded rectangles (h-3.5 w-5
rounded-sm, 14×20px) with a stripe design from the Parts Master surface.

### What was discovered

Owner review identified that compact pills should be circles (round, solid
process-color fill) — not rounded rectangles. The shape difference between
Project View and Parts surfaces is intentional: Parts surfaces render routing
*templates* as rounded rectangles; Project View renders live, state-bearing
steps as circles.

### Resolution

Compact pills changed to `h-3.5 w-3.5 rounded-full` (14px diameter circles),
`gap-0.5`, solid fill. Active emphasis ring (ring-2 ring-foreground) and Blocked
red ring (ring-2 ring-destructive) retained from the prior sizing pass.

spec/project_view_spec.md updated with: "Compact pills are circles. Parts
surfaces render routing templates as rounded rectangles; Project View renders
live, state-bearing steps as circles — the shape difference is intentional
(owner decision 2026-12-04)."

---
## 2026-12-04 — Project View Preserves BOM Structure (Owner Decision)

**Phase:** 9

**Commit:** 8bb8a93

**Deviates-From:** spec/project_view_spec.md (prior versions before this cycle)

**Status:** Accepted — spec updated to match.

**What changed:** The original spec included a Sort selector (alternative
sort by Due Date), a Search Filter mode (narrows rows to matches), flag
filters, and an indent toggle (indents on/off). All four were removed by
owner decision in Cycle 2c-1.

**Removals and their rationale:**

- **Sort selector removed.** Project order is now fixed at: due date asc
  (nulls last) → createdAt asc → projectId asc. Alternative sorts fragment
  BOM trees, which breaks the view's core value. Sorting belongs to
  Operations Lens.

- **Search Filter mode removed.** Filter mode narrows the row list to matches,
  fragmenting BOM structure (parents may not be visible). Replaced by Find
  (Ctrl+F only), which navigates the existing list without changing membership.

- **Flag filters removed.** Status-based or flag-based filters fragment the
  tree. Cross-cutting flag views belong to Operations Lens.

- **Indent toggle removed.** Indents always render in Project View because
  the BOM structure is always intact. The on/off toggle was predicated on
  Filter mode and sort fragmentation; with both removed, the toggle has no
  valid "off" state.

**Additional owner decisions captured this cycle:**

- **Project order = due date.** Due date asc (nulls last), then createdAt,
  then projectId. This replaces the prior createdAt-only ordering.

- **Find behavior as built.** Ctrl+F, prev/next, "+N in hidden rows",
  highlight without dimming non-matches, term resets each visit.

- **Persistence scope.** Column visibility, column order, and routing mode
  persist in localStorage per user. Find term and Show toggles do not.

- **Pinned blocker area design.** Blocked rows appear both in their BOM
  position (PV-22) AND in a pinned notification area at the top of the view.
  Dismissal is a future feature. Build deferred to Workstream 3.

---
## 2026-12-04 — Anchor Alignment Decisions (Cycle 2c-2a)

**Commit:** 9a479b5
**Deviates from:** `spec/anchor_filter_spec.md`, `spec/project_view_spec.md` (Anchor View section as originally written)
**Phase:** 9 (Project View)

**Owner decisions recorded:**

- **Anchor is a grouping/planning tool, not step focus.** Original spec framed
  anchoring as a step-focused view; owner confirmed the intent is cross-WO
  grouping. Example: anchor Blacken to plan an outside vendor; read Machine
  pills before it to see what still needs machining.

- **Occurrence rule for repeated processes.** Spec was silent on repeated-process
  routings. Owner decision: align the FIRST occurrence that is not Complete or
  Skipped; if all occurrences are terminal, align the LAST. Zero repeated-process
  WOs exist in the initial Rev 1 data set (confirmed by DB query before build).

- **Detail panel step selection unchanged by anchoring.** Spec did not specify;
  owner confirmed it should still default to the active step. Gating steps are
  usually what the owner investigates.

- **No anchor filters in Cycle 2c-2a.** Anchor filters deferred to Cycle 2c-2b
  per OD-7. Anchor-only build ships first so the owner can evaluate alignment
  before committing to filter-interaction design.

- **Emphasis: band + guide, NOT ring.** Ring = Active state indicator (existing
  convention). Anchor emphasis uses a faint `bg-primary/[0.08]` band behind the
  anchor slot + a `bg-primary/20` 1px guide line at slot center.

- **SessionStorage for anchor state (not localStorage).** Per AF-10: anchor
  selection survives page reload within the session but does not persist across
  browser sessions.


## 2026-12-04 — No anchor filters; emphasis band not ring; occurrence rule added; sessionStorage only

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/anchor_filter_spec.md
**Discovered by:** Owner decisions at Cycle 2c-2a prompt time (2026-12-04)
**Status:** Resolved — owner decisions captured, spec updated
**Commit:** 9a479b54f75bc95f31cd534cb7c7d59eba4f41f4

### What was discovered

The original anchor_filter_spec.md framed anchor as a step-focused tool and
included anchor filters in scope for the first anchor cycle. Owner decisions
diverged: anchor is a grouping/planning tool (not step focus); filters deferred
to OD-7; emphasis should be a band+guide (not a ring, which is the Active
state indicator); occurrence rule for repeated processes was unspecified;
sessionStorage (not localStorage) is the correct persistence for anchor state.

### Resolution

Owner decisions recorded in DEVIATIONS entry (line 3535) and the auto-stub
above is linked to it. spec/project_view_spec.md Anchor View section rewritten
as built. OPEN_DECISIONS.md OD-7 updated with Blackening example and Rev 2
compound-anchor wishlist.

### Files affected

`lib/routing/anchor-layout.ts` (new), `tests/anchor-layout.test.ts` (new),
`app/(project-view)/project-view/page.tsx`, `spec/project_view_spec.md`,
`OPEN_DECISIONS.md`, `DEVIATIONS.md`

### Tests reconciled?

22 anchor-layout tests added covering occurrence rule, layout splits, compact
slot math, expanded width math with arbitrary process name. tsc clean; 499
pass.

---
## 2026-12-04 — Anchor filters: BOM-preserving, default Pending (OD-7 resolved)

**Commit:** (this commit)
**Deviates from:** `spec/project_view_spec.md` (Anchor View section prior to this entry), `spec/anchor_filter_spec.md` (AF-8 exclusion behavior, None default)
**Phase:** 9 (Project View)

**Owner decisions recorded (2026-12-04):**

- **BOM-preserving filter (not flat exclusion).** The original AF-8 specified
  a flat excluding filter — rows that do not match are hidden. Owner decision:
  Project View preserves BOM context. A row is kept if it matches OR if any
  descendant matches. Non-matching ancestors are kept as context (`opacity-40`).
  This aligns with the Design Principle ("Project View never fragments BOM
  structure") and was the correct behavior for the management surface.

- **Default filter = Pending (not None).** Original spec defaulted to None on
  anchor selection. Owner decision: Pending is the useful default — it shows
  all in-flight work at that anchor step. None (all rows, unanchored dimmed) is
  still available but not the default.

- **Filter set confirmed.** Five filters built as specified:
  None | Includes | Pending | Ready for Anchor | Waiting for Anchor.
  State membership: Ready for Anchor = {Ready, Started, Blocked};
  Waiting for Anchor = {Waiting}; Pending = not {Complete, Skipped}.
  ("Blocked for Anchor" renamed to "Waiting for Anchor" to avoid confusion
  with the Blocker entity and to mirror the exact step state tested.)

- **Operations Lens keeps flat filter.** Ops Lens is process-organized; flat
  excluding behavior is correct there. The BOM-preserving rule is specific to
  Project View.

- **PV-22 blocked rows override filter.** Blocked rows are always kept, never
  marked context, regardless of filter or anchor state.

- **Anchor band and guide line removed (AF-11).** Original spec/AF-11 called
  for a visual emphasis treatment on the anchor slot (band + guide line).
  Owner decision: not visible and not needed — vertical alignment alone
  identifies the anchor. Elements deleted; `COMPACT_RING_OUTSET` import removed.
  AF-11 updated: "The anchored step is identified by vertical alignment; no
  additional emphasis treatment in Rev 1."

### Resolution

OD-7 closed. DECISION_LOG Entry 8 added. `spec/project_view_spec.md` Anchor
View section updated with filter table, BOM-preserving rule, and Ops Lens
difference. `lib/project-view/view-shaping.ts` and `tests/view-shaping.test.ts`
implement the logic. UI filter dropdown wired beside anchor selector.

### Dev data verification (default view — Open WOs only)

BLACKEN + Pending: 168 raw-visible → 24 matching, 9 context ancestors, 135 hidden
MACHINE + Ready for Anchor: 168 raw-visible → 17 matching, 14 context ancestors, 137 hidden

### Files affected

`lib/project-view/view-shaping.ts`, `tests/view-shaping.test.ts`,
`tests/project-view-view-shaping.test.ts`, `app/(project-view)/project-view/page.tsx`,
`spec/project_view_spec.md`, `DECISION_LOG.md`, `DEVIATIONS.md`

### Tests reconciled?

21 view-shaping tests added covering all 5 filter memberships, BOM-preserving
ancestor logic (grandchild match, non-matching sibling leaf, toggle-hidden
ancestor not resurrected), PV-22 blocked override, and hiddenCount accumulation.
Prior view-shaping tests updated to include `anchor: null` in explicit state.
tsc clean; 527 tests pass.

---

## 2026-12-04 — Anchor filters BOM-preserving, default Pending (not None); amends AF-8

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/project_view_spec.md, spec/anchor_filter_spec.md
**Discovered by:** Owner decisions 2026-12-04 (OD-7 resolution)
**Status:** Resolved — see hand-written entry immediately above (line ~3607)
**Commit:** e7320f5f7fce53b4cd925451550e3b2cb97c725d

### What was discovered

AF-8 specified flat (excluding) filter behavior and a None default on anchor
selection. Owner decided: Project View must preserve BOM context; default
should be Pending. Full rationale and design decision in DECISION_LOG Entry 8.

### Resolution

Implemented BOM-preserving filter stage in view-shaping.ts; Pending default
on anchor select; filter dropdown in UI; spec and docs updated. See hand-written
DEVIATIONS entry above for full detail.

### Files affected

`lib/project-view/view-shaping.ts`, `tests/view-shaping.test.ts`,
`tests/project-view-view-shaping.test.ts`, `app/(project-view)/project-view/page.tsx`,
`spec/project_view_spec.md`, `DECISION_LOG.md`, `DEVIATIONS.md`

### Tests reconciled?

21 view-shaping tests added. tsc clean; 527 pass.

---

## 2026-12-04 — sub-status note max raised 200→500 chars to match machining/assembly lenses

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/project_view_spec.md
**Discovered by:** Inline-edit implementation — found that machining lens (500) and assembly
lens (500) both use 500-char limit; original project_view_spec.md said 200.
**Status:** Resolved — spec updated.
**Commit:** 1ee193e (spec change); deviation footer was incorrectly placed in 8fee5fc; rationale
applies to 1ee193e.

### What was discovered

`spec/project_view_spec.md` §Inline Edits originally specified subStatusNote ≤200 chars.
Machining and assembly lens specs both use 500 chars. For the management surface to remain
consistent with lens-level behavior (a management-surface note is surfaced in the lens and
must fit), the limit was harmonized to 500 chars.

### Resolution

`spec/project_view_spec.md` updated to ≤500. `SubStatusEditCell` textarea uses `maxLength={500}`.
No data migration needed — existing notes are under 200 chars.

### Files affected

`spec/project_view_spec.md`, `app/(project-view)/project-view/page.tsx`

### Tests reconciled?

No test for note-length enforcement at the API layer (Zod schema uses `.max(500)` in the step
PATCH route). No behavioral change to test logic.

---

## OD-10 — Priority: Decimal(6,1) instead of Int

**Phase:** 9  
**Spec reference:** `spec/project_view_spec.md` §Priority editability, `spec/schema.md`  
**Deviation-Summary:** WorkOrder.priority and Project.priority changed from Int to Decimal(6,1) to allow half-integer priorities  
**Owner rationale:** Integer priorities require renumbering when inserting work between two adjacent items (e.g. inserting between 1 and 2 requires renumbering 2→3, 3→4, etc.). One decimal place (e.g. 1.5) allows insertion without renumbering — a workflow-significant change for shop floors with many concurrent orders. `ProductionBatch.priority` stays Int (UNUSED — derived on read; will be dropped Rev 2 per DEFERRED.md).

### Technical

- Migration: `20261205035348_priority_decimal_6_1` — `ALTER TABLE "WorkOrder" ALTER COLUMN "priority" TYPE DECIMAL(6,1)` and same for `"Project"`. Existing integer values cast losslessly.
- API validation: `z.number().positive().refine(/^\d+(\.\d)?$/.test(String(v)))` — rejects >1 decimal place (400).
- `deriveBatchPriority` widened to accept `Prisma.Decimal | number | null` (uses `Number()` for comparison).
- All lens services convert `wo.priority` via `Number()` before assigning to row types.
- Display: `formatPriority(p: number | null)` in `lib/lens/date-utils.ts`; all display sites import it.

### Files affected

`prisma/schema.prisma`, `prisma/migrations/20261205035348_priority_decimal_6_1/migration.sql`, `lib/work-orders/priority.ts`, `lib/project-view/service.ts`, `lib/projects/service.ts`, `lib/lens/date-utils.ts`, `app/(project-view)/project-view/page.tsx`, all lens service files, all lens page files

---

## 2026-12-04 — priority changed from Int to Decimal(6,1) to allow half-integer insertion

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/project_view_spec.md
**Discovered by:** Owner walkthrough (inline-edit cycle)
**Status:** Closed — see OD-10 above for full rationale
**Commit:** 9e4872fe589da35368bd8a7f754337d9f9716232

### What was discovered

Integer priorities require renumbering adjacent items when inserting work between them. Owner
decided one decimal place (e.g. 1.5) enables insertion between 1 and 2 without renumbering.

### Resolution

`WorkOrder.priority` and `Project.priority` migrated from `Int?` to `Decimal(6,1)?` via
migration `20261205035348_priority_decimal_6_1`. API validates ≤1 decimal place. All display
sites use `formatPriority()` from `lib/lens/date-utils.ts`. See OD-10 for complete details.

### Files affected

See OD-10 above.

### Tests reconciled?

Two new `deriveBatchPriority` tests with `Prisma.Decimal` members added in
`tests/work-order-priority.test.ts`. All 579 tests passing.

---

## 2026-12-08 — WO Split manager-chosen start step (WS-10 superseded)

**Phase:** WS3
**Spec section:** `spec/wo_split_spec.md` §WS-10, Inheritance Table, Post-Split New WO
**Discovered by:** consultant / owner decision 2026-12-08
**Status:** Resolved-Spec-Updated
**Commit:** (see feat(primitives) squash commit on main)

### What the spec says

WS-10: "The new WO's first step is set to Ready; all others are Waiting."

The spec does not provide for starting the new WO at any step other than the first.

### What was discovered

When a WO has already completed early steps (e.g. WELD is Complete on the original),
splitting it and forcing the new WO to restart at step 1 would require the manager to
manually skip those steps afterward. The natural operation is to start the new WO at
the same routing position where the original currently is — or any later step the
manager chooses. Without manager-chosen start step, splits after partial completion
are operationally awkward.

### Resolution

Owner decision (2026-12-08): Manager chooses the start step. Steps before the chosen
start step on the new WO are set to Skipped (inferred), each with an auto-note:
"Not performed on this WO — created via split from WO-{id} at step {N}".
One `InferredStepSkip` AuditLog entry is written per skipped step.

WS-10 amended in `spec/wo_split_spec.md` to reflect this. Recorded as DECISION_LOG
Entry 37.

Also noted: Draft View Mode for WO Split deferred to Rev 2; Rev 1 uses a modal dialog
(DECISION_LOG Entry 36, `BUILD_ALIGNMENT.md`).

### Files affected

- `lib/primitives/split.ts`
- `lib/errors/split-errors.ts`
- `app/api/v1/work-orders/[id]/split/route.ts`
- `spec/wo_split_spec.md`
- `DECISION_LOG.md`
- `tests/integration/split.int.test.ts`

(Hook-generated stub commit 0386ccf merged into this entry.)

---

<!-- Duplicate entry removed 2026-12-08: hook-generated stub merged into the
hand-authored entry above "2026-12-08 — WO Split manager-chosen start step".
Commit 0386ccf is captured in the hand-authored entry's additional files list. -->

## 2026-12-21 — New ProductionBatchStepRecord model; batch partial moves off the lead step

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/schema.md
**Discovered by:** feat/shared-join-rule Phase A design report (G1), owner decision 2026-12-21
**Status:** Resolved
**Commit:** 435956da2a34cd2802bf8ad036c7ac53e4bb564f (schema + backfill), fd4046d (writers/readers)

### What was discovered

A batch's real step output (e.g. 35 good for 30 demand) existed only in the batch
completion audit entry's JSON. Members are credited their demand, a shortfall partial
was written as the batch total onto the lead member's step only (Entry 23), and Correct
Completed Qty wrote the batch correction onto the lead's step (Entry 27). Distribution
summed member demand, so batch overage never reached stock without a manual edit.

### Resolution

New `ProductionBatchStepRecord` (one row per batch step, current count, upserted; history
in AuditLog), read and written only through `lib/batching/step-count.ts`. Consultant
decisions Q1–Q5 and A–C (DECISION_LOG Entry 50): Paint/Purchase/Receive write no record;
the batch partial lives only in the record (supersedes Entry 23 lead-step partial);
correct-qty uses the record (supersedes Entry 27 lead write); Distribution reads the
latest counted step. Table follows the existing PascalCase convention (no `@@map`).
Backfill in the migration produced 7 rows on dev.

### Files affected

prisma/schema.prisma, prisma/migrations/20261221211706_production_batch_step_record,
spec/schema.md, lib/batching/step-count.ts, lib/{machining,weld,assembly,print-3d,blacken,
distribution}/service.ts, lib/blockers/service.ts, lib/primitives/{rollback,correct-quantity}.ts,
lib/detail/{batch,wo}-detail-service.ts, lib/operations-view/service.ts.

### Tests reconciled?

Yes — new tests/integration/batch-step-count.int.test.ts; shortfall and correct-quantity
batch tests updated to assert the record instead of the lead member's step.

---

## 2026-12-21 — Distribution rollback caps batch count at demand; overage stays in stock

> **Cap superseded by feat/paint-count (Entry 51 addendum F2, 2026-12-22):** a rollback no longer caps an earlier step; Entry 52 replaced the carried count that followed with a stored `overageStockedQty`.
>
> **Partly superseded by 4211038 (Entry 51 addendum D3):** the cap now applies whenever a rollback reopens a Complete Distribution step, not only when Distribution is the target; "rolling back to an earlier step is unchanged" below no longer holds.

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/schema.md
**Discovered by:** 42114e9 reviewer finding R3 [Medium]; owner decision 2026-12-21
**Status:** Resolved
**Commit:** 50f3d666568d88b8b493d103fd38f5e8f1139fcc (docs); code in 37825c9

### What was discovered

After 42114e9, batch overage flows to stock by default. Routing Rollback never
reversed the stock increase from `distribute()`, so rolling back only Distribution kept
the earlier count (e.g. 35 for 30 demand) and a redistribute added the same overage
to stock again.

### Resolution

Owner decision (DECISION_LOG Entry 51), replacing the prompt's original proposal of a
conditional stock decrement with a 409: overage stays in stock, detached from the
WO/batch; rollback of a Complete Distribution step caps the latest counted step before
Distribution at current demand (batch record, or the standalone step's completedQty)
and audits the cap in `newValue.overageDetached`. Stock is never decremented; no schema
change. Rolling back to an earlier step is unchanged. Accepted trade-off: a mistaken
Distribution leaves stock overstated until an audited stock count edit.

### Files affected

lib/primitives/rollback.ts, lib/batching/step-count.ts, DECISION_LOG.md, spec/schema.md.

### Tests reconciled?

Yes — tests/integration/batch-step-count-review.int.test.ts (batch, standalone, and
rollback-past-Distribution cases).

---

## 2026-12-21 — Dissolution copies all batch counts; cap on any Distribution reopen

> **D3 superseded by feat/paint-count (Entry 51 addendum F2, 2026-12-22).**
>
> **Partly superseded by dacbe71 (Entry 51 addendum E2, E3):** dissolution no longer copies the Distribution record onto a Complete Distribution step (E3, as narrowed in c1d51f1), and the rollback audit no longer states an amount sent to stock (E2 replaces D1).

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/schema.md
**Discovered by:** reviewer findings on 37825c9 / 50f3d66 / 8c6d1fd; consultant decisions D1–D3 (2026-12-21)
**Status:** Resolved
**Commit:** 42110388fc1fb4e1366063d77e4987be6c357d81 (docs); code in 8c89872

### What was discovered

(1) Dissolution moved only the held step's partial, so a below-demand count left by
Correct Qty on an earlier step was deleted with the batch. (2) The Distribution-rollback
cap applied only when the target was Distribution itself, so a rollback to Paint on a
Machine → Paint → Distribution routing could double count overage. (3) The rollback audit
derived "overage left in stock" from the pre-Distribution count, which differs from what
`distribute()` sent when the operator entered a different produced quantity.

### Resolution

Entry 51 addendum: dissolution copies every batch record to the survivor's matching step,
uncapped (D2); the cap applies whenever a rollback reopens a Complete Distribution step,
on the latest counted step surviving the rollback (D3); the audit states stock sent only
from state — the batch's deleted Distribution record minus demand — and otherwise states
only the cap (D1).

### Files affected

lib/batching/step-count.ts, lib/primitives/{cancel,return-to-stock,skip-and-fulfill,rollback}.ts,
DECISION_LOG.md, spec/schema.md.

### Tests reconciled?

Yes — tests/integration/batch-step-count-review.int.test.ts (D1 override, D2 on Cancel /
Return-to-Stock / Skip-and-Fulfill including uncapped 35, D3 Paint rollback).

---

## 2026-12-21 — Rollback overage audit states stored facts only; Distribution record kept

> **E1 resolved and E2 payload fields replaced by feat/paint-count (Entry 51 addendum F2, F3, 2026-12-22).**
>
> **Partly superseded by c1d51f1 (E3 narrowed):** the Distribution record is skipped only when the survivor's Distribution step is Complete; otherwise (Blocked or Ready) it is copied.

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/schema.md
**Discovered by:** reviewer findings on 8c89872 / 4211038; consultant decisions E1–E3 (2026-12-21)
**Status:** Resolved (E1 accepted as an interim limitation)
**Commit:** dacbe710ff27b4573657d6fc3aa1fbab4015091e

### What was discovered

(1) With Paint between the last counted step and Distribution, a standalone WO's
Distribution reads Paint (= demand), so counts transferred on dissolution or capped on
rollback do not reach Distribution. (2) D1's "stock sent" figure (Distribution record −
current demand) is wrong once batch membership changes after Distribution. (3) D2 copied
the batch's Distribution record onto the survivor, so its standalone Distribution step
held the batch total instead of its demand.

### Resolution

E1: accepted interim limitation, resolved by the owed Paint count confirmation branch
(BUILD_ALIGNMENT); no change here. E2: `overageDetached` states only stored facts —
Distribution record goodQty (batch; null standalone), demand at rollback, the cap — and
no stock amount; `stockSentAtDistribution` removed. E3: dissolution skips the
Distribution record; the survivor keeps its own Distribution value. DECISION_LOG Entry 51
addendum records all three.

### Files affected

lib/batching/step-count.ts, lib/primitives/rollback.ts, DECISION_LOG.md, spec/schema.md,
tests/integration/batch-step-count-review.int.test.ts.

### Tests reconciled?

Yes — audit-shape assertions updated (batch, standalone, override, first-step and Paint
rollbacks); Return-to-Stock test asserts the survivor's Distribution step is unchanged
and only the Machine count is transferred.

---

## 2026-12-21 — Dissolution skips the Distribution record only on a Complete step

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/schema.md
**Discovered by:** reviewer finding [Medium] on dacbe71; consultant approval to narrow E3 (2026-12-21)
**Status:** Resolved
**Commit:** c1d51f171bd2ff1df3dc12ddfee8b22b7ecd294b

### What was discovered

E3 as first written (dacbe71) skipped the batch's Distribution record on every
dissolution. A batch held at Distribution (produced below demand) keeps its partial only
in that record, so dissolving it left the survivor Blocked at Distribution with no count,
and Correct Qty failed with `CorrectQtyStepNoRecordedQtyError` — a regression of R1.

### Resolution

E3 narrowed: the Distribution record is skipped only when the survivor's Distribution
step is Complete (it keeps its own value, demand); in any other state, Blocked (held
partial) or Ready (cleared hold), it receives the record. Entry 51 addendum E3 line and spec/schema.md updated.

### Files affected

lib/batching/step-count.ts, DECISION_LOG.md, spec/schema.md,
tests/integration/batch-step-count-review.int.test.ts.

### Tests reconciled?

Yes — new test: batch distributed 24 for 30 and held, member cancelled → survivor's
Distribution step Blocked with 24; Correct Qty to 25 works. The Return-to-Stock test
(Complete Distribution step kept) still passes.

---

## 2026-12-22 — Distribution reads its own count first; rollback cap moves onto Distribution

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/schema.md
**Discovered by:** reviewer finding [Medium] on bf398c5; owner decision 2026-12-21 (feat/paint-count prompt)
**Status:** Resolved (carried count replaced by `overageStockedQty`, DECISION_LOG Entry 52)
**Commit:** 6993fc2fe539af66ac0fc0b33dc6d16309e700bd

### What was discovered

(1) The standalone rollback cap edited the latest earlier step, including Receive, whose
count must match its supply order line (35 became 30 while the line stayed at 35).
(2) `distribute()` ignored Distribution's own count, so a cleared hold (Machine 30,
Distribution 24) distributed 30. (3) Paint took no count, so counts could not pass through
it to Distribution (E1).

### Resolution

DECISION_LOG Entry 50 (Q1 superseded) and Entry 51 addendum 2 (F1–F3): Paint counts good
and scrap like Weld; produced is the latest recorded count at or before Distribution, its
own count first; a rollback of a Complete Distribution step carries min(latest earlier
count, demand) on that step and never edits an earlier step. Code in fb13a3a and eab27d0.
The carried count left two gaps; Entry 52 replaced it with a stored `overageStockedQty`.

### Files affected

lib/paint/service.ts, lib/distribution/{produced,service}.ts, lib/primitives/rollback.ts,
lib/batching/step-count.ts, lib/detail/{batch,wo}-detail-service.ts, Paint API and UI,
spec/{schema,process_lens_addendum,operations_lens_spec}.md, DECISION_LOG.md.

### Tests reconciled?

Yes — new tests/integration/paint-count.int.test.ts; assertions that encoded the old cap
on an earlier step, "Paint writes no record", and the one-click Paint action updated to
the new rules.

---

## 2026-12-22 — overage sent to stock stored as overageStockedQty; replaces the carried count

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/schema.md
**Discovered by:** build of feat/paint-count (both gaps reproduced); reviewer [High] on eab27d0; owner decision 2026-12-22
**Status:** Resolved
**Commit:** 755640368b5121dd3d2a1beb4e08093c8f925f26

### What was discovered

The carried count (Entry 51 addendum 2, F2) held "overage already sent" inside
Distribution's own count. A second rollback cleared it, so overage went to stock twice. It
also hid a later correction to an earlier step, so a WO could complete at 30 with 28 made.

### Resolution

DECISION_LOG Entry 52: `overageStockedQty` on `WorkOrder` and `ProductionBatch` stores the
total sent to stock. `distribute()` subtracts it, rollback keeps it (a Purchase or Receive
target resets it to 0, addendum G1), and dissolution
adds the batch's value to the survivor. The migration backfills past distributions. A WO
joining a batch moves its value to the batch (addendum G2).

### Files affected

prisma/schema.prisma and migration 20261222180000_overage_stocked_qty;
lib/distribution/{produced,service,types}.ts, lib/primitives/{rollback,cancel,return-to-stock,skip-and-fulfill}.ts,
lib/batching/step-count.ts, lib/detail, Distribution API and UI, detail panel;
spec/{schema,distribution_lens_spec}.md, DECISION_LOG.md. Code in a8ebe5f and 4f860b2.

### Tests reconciled?

Yes — new tests in tests/integration/paint-count.int.test.ts cover both gaps, an upward
correction, dissolution and the detail panel label; assertions that encoded the carried
count there and in batch-step-count-review.int.test.ts updated to the new rule.

---

## 2026-12-22 — Action table lists MACH/3DPRINT/DIST; seeded codes differ

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/operations_lens_spec.md
**Discovered by:** Claude Code, during feat/paint-count; confirmed on fix/ops-lens-action-codes
**Status:** Resolved-Spec-Updated
**Commit:** 11be6bdebf0520aa38abf1fb4c67e535a80e4fed

### What was discovered

The Current-Step Action Table lists `MACH`, `3DPRINT` and `DIST`. The seed and
spec/schema.md use `MACHINE`, `PRINT_3D` and `DISTRIBUTION`. The action cell copied the
table, so Machine and 3D Print rows had no Start or Complete button and Distribution rows
had no link. The unit test copied the same codes, so it passed.

The detail panel had a similar mismatch, not from this table: it used `ASSEMBLY` where the
seed has `ASSEMBLE`. The Assembly section never rendered on the management surface
(Operations, Project View). On the Assembly lens, the definition-flag Dismiss / Accept
Change buttons were hidden (the 11be6bd commit message says they "did nothing"; hidden is
correct).

### Resolution

The seeded codes win. Both places now use `PROCESS_CODES` from lib/process-types.ts, and an
unseeded code fails typecheck. The detail API key `process.ASSEMBLY` is unchanged.

The spec table now lists the seeded codes (approved 2026-12-22). The flag buttons show on the
Assembly lens but are disabled with a hover reason, because their endpoint still returns 501
(owed: BUILD_ALIGNMENT.md § Definition-change flag resolution is not built).

### Files affected

lib/process-types.ts; app/(operations-view)/operations/page.tsx and
_components/current-step-action-cell.tsx; components/detail-panel/detail-panel.tsx and
sections/{panel-process-section,panel-definition-flags}.tsx; spec/operations_lens_spec.md.

### Tests reconciled?

Yes — tests/operations-lens-actions.test.ts now renders the real action cell with the seeded
codes, checks the shared codes against prisma/seed.ts, and covers the Assembly section.

---

## 2026-12-22 — Action table omitted the shortfall hold and the Blocked-step action

**Phase:** Phase 9 — Project View / WIP Details + Batching Open Row Validation
**Spec section:** spec/operations_lens_spec.md
**Discovered by:** per-commit reviewer, on 8b54cc3
**Status:** Resolved-Spec-Updated
**Commit:** a397a034b05d314e1977c43d94f732fd5150493d

### What was discovered

The Current-Step Action Table section required goodQty ≥ demand and listed no action for
Blocked steps. The build follows later decisions: a count below demand holds the step under a
blocker (DECISION_LOG Entries 23 and 50), and Blocked steps show "Resolve…".

### Resolution

Spec updated to match the build and cite Entries 15, 23 and 50 (consultant decision
2026-12-22). No code changed.

### Files affected

spec/operations_lens_spec.md.

### Tests reconciled?

None needed — documentation only.

---
