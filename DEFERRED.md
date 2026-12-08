# Tirion — Deferred Features and Cross-Surface Patterns

Items in this file are **out of scope for Rev 1** but are explicitly held for
Rev 1.5+ or Rev 2. Each entry includes the problem statement, the surfaces
that share the pattern (where applicable), and any directional design thinking
captured at the time the deferral was recorded.

Entries are ordered most recent first.

---

## Direct WO-to-WO Quantity Transfer (incl. in-flight parts)

**Held for:** Rev 2
**Owner decision:** 2026-12-07

Considered and deferred for Rev 1. Stock is the intermediary pool: Return to
Stock (whole demand in) + Fulfill from Stock / Skip-and-Fulfill (draw as needed)
cover the common cases. Direct transfer requires many-to-many quantity matching
and, for in-flight parts, state reconciliation across WOs. Revisit if the stock
round-trip proves too indirect in use.

---

## Project View — "View in Project View" Shortcut from WO Detail Panel

**Held for:** Rev 1.5+
**Raised:** 2026-12-04, Project View feature branch

"View in Project View" from the WO detail panel — opens Project View isolated to the WO's project, scrolled to and selecting the WO, with its panel open. Composition of existing pieces (project deep link, panel restore, find-scroll). Fits ADR-013. Owner considering; not scheduled.

---

## WO-Level Delay Awareness (PM Downstream-Impact Signal)

**Held for:** Phase 9 / Rev 1.5+
**Raised:** 2026-11-28, Receiving sub-status model revision

WO-level delay awareness — a receiving-side signal flagging WOs whose orders are running late, for PM downstream-impact awareness. Deliberately deferred from the Receiving sub-status model, which covers only partial-receipt reasons (Split Shipment / Backordered / Contact Vendor).

**Rationale:** Lateness is self-evident from an overdue ETA and resolves into one of two things: a new ETA (rescheduled) or a Blocker (escalated). A date-relative "Delayed" sub-status flag goes stale the moment the order is rescheduled — it carries no information the ETA field doesn't already communicate, and it conflates late-order awareness with partial-receipt disposition, which are distinct concerns. Owner decision, 2026-11-28.

**Where it belongs:** Management views / Blocker escalation (Phase 9). The signal would be computed from ETA vs. today, surfaced to the PM's project view as a late-supply indicator, and resolved by updating the ETA or creating a Blocker — not by setting a sub-status on the Receive step.

---

## Persistent Issue-Resolution Helper

**Held for:** Rev 1.5+
**Raised:** 2026-06-10, Project Creation View iteration pass
**Surfaces sharing this pattern:**
- Compile Failure Screen (Project Creation) — N validation failures, each
  requiring navigation to Part Form / BOM Editor / Routing Template Editor
  to fix upstream data
- Definition Change Flag inspection — a Part is updated, it is used in N
  Assemblies; the user needs to inspect each downstream Assembly to decide
  whether to acknowledge the change
- Deactivation blocker resolution — a Vendor / MaterialSpec / Part cannot be
  deactivated while N references exist; user needs to chase each reference

**The problem:**
Across all three surfaces, the user encounters a list of upstream issues they
need to resolve one-by-one. In Rev 1, resolving any single issue requires
navigating away from the issue list — which means losing context. The workaround
is "keep notes." This is acceptable for Rev 1 ship but produces real friction
in day-to-day shop use.

The same shape appears in all three places: a bounded list of fixable issues,
each linking to a different location in the app. The user needs to work through
the list without losing track of their position.

**Directional design lean (not a decision):**
- **Persistent overlay** — pinnable, draggable, non-blocking. The issue list
  stays visible as the user navigates to the resolution location, makes the
  fix, and returns to check off the item.
- **Detach to full window** — for heavier resolution work, the overlay can
  be promoted to a browser window (`window.open`) so the user can work
  side-by-side: issue list in one window, resolution work in the other.

**Design starting point for Rev 1.5+:**
Derive the common shape across all three surfaces before building anything.
"What is the minimum interaction model that serves all three?" is the question —
not "how do we implement the overlay?" The three surfaces have slightly different
list semantics (validation failures vs. change-impact acknowledgments vs.
deactivation blockers), so the abstraction needs to be broad enough to cover all
of them without forcing artificial uniformity.

**Rev 1 status:** Each surface handles the issue list inline, with deep links
to resolution locations. Users navigate away, fix the issue, navigate back, and
re-run validation or re-check the list. Notes are the workaround. This is
suboptimal but not a blocker.

---

## Process Type Creation

**Deferred from:** Rev 1 scope (removed)
**Future scope:** Rev 2+

Process type creation (removed from Rev 1 scope). When re-added, a
ProcessType gets a color palette key chosen from ~10 curated colors (same
mechanism as Project.color / PROJECT_COLOR_MAP); colors currently live as CSS
variables keyed by the nine seeded process names. The palette must keep chips
distinguishable within one routing and legible across Compact/Expanded states
and assembly rows in both themes. Beyond ~10 process types, supplement color
with a per-process symbol or letter glyph stored alongside the color — this
also covers color-vision accessibility in Compact mode (e.g. the red/green
Machine/Distribution pair). Routing column width already sizes new process
names at runtime.

---

---

## Project View — Saved View Presets

Saved view presets (named snapshots of column visibility, column order,
routing mode, Show toggles, and Project Key state) are deferred. The owner
will learn which shapes matter from real use before designing a preset system.
"Gated assemblies with children" is a candidate preset worth evaluating once
the view has been used in production.

---

## Project View — Toolbar Dashboard Signals for Flags

A compact flag-count dashboard in the Project View toolbar (e.g., "3 blocked,
2 DCF flags") is deferred to a polish pass. Requires deciding which counts are
useful, how they interact with active filters, and the visual treatment.

---

## Project View — Batch Member Expansion Detail Polish

Owner wants a small pass on the batch member rows' content and layout. The current
expansion shows WO-id, part number, demand, top-level ref, and parent part number.
Candidates for the polish pass: add status signal, add routing compact pills,
tighten the row height, consider clickable rows that open the detail panel for
the member WO. Deferred until the view has seen real use.

---

## Project View — Blocker Dismissal

Dismissing a blocked row from the pinned notification area (top of view) without
resolving the underlying blocker is deferred to Workstream 3 when the pinned
blocker area itself is built. The design intent: dismissal removes the row
from the pinned area for the current user/session while the blocker remains
open. Full dismissal persistence and multi-user behavior are TBD.

---

## Project View — Atomic priority set for Projects page

The Projects page (project list) could expose a priority field directly on the
project row (all WOs in the project set to the same priority at once). Currently,
priority is set per-WO from Project View. Deferred to the Projects page workstream.

---

## Project View — Operations Lens priority reuse

Operations Lens was designed to show and sort by WO priority. The
`setWorkOrderPriority` service and the PATCH endpoint are ready. The Operations
Lens column and inline edit cell for priority can reuse the same service and
endpoint. Deferred until Operations Lens is built (Phase 9+ Workstream 2+).

---

## Project View — Sub-status unification across lenses

The generic `updateStepSubStatus` (management surface) and the per-lens
sub-status functions (machining, assembly, etc.) differ in four ways:
note parameter, batch handling, WO status gate, input type. They were kept
separate rather than consolidated into thin wrappers. Revisit consolidation
in Rev 2 when the API contracts stabilize; evaluate whether a single generic
implementation can serve both management and lens surfaces without compromising
lens-specific guards.

## Drop ProductionBatch.priority column (Rev 2)

`ProductionBatch.priority` is a vestigial column. It was never written at
batch-create time, and `setWorkOrderPriority` no longer writes it either.
All consumers compute batch priority on-read via `deriveBatchPriority`.
The column is annotated in `prisma/schema.prisma` as UNUSED.

**Deferred:** Rev 2 database cleanup pass. Requires a migration:
`ALTER TABLE production_batch DROP COLUMN priority;`
and removal of the `priority` field from the Prisma model.

---

## Unified Step-Action Endpoint (Rev 2 API surface)

**Held for:** Rev 2
**Raised:** 2026-12-05, Operations Lens Workstream 2

`POST /api/v1/work-orders/{id}/steps/{stepId}/complete` — a single endpoint that
dispatches the step-complete action server-side by process type, calling the same
per-process service the existing endpoints call.

**Rationale:** Rev 1 reuses the per-process endpoints directly (Machining, Weld,
Assembly, etc.) from the Operations Lens side panel. A unified dispatch endpoint
adds complexity without changing Rev 1 behavior — the per-process services already
encapsulate all the state-transition logic. Rev 2, which will have external consumers
(mobile apps, integrations, AI agents) needing a process-agnostic API surface, is the
right time to build this.

**What's needed in Rev 2:**
- Route handler at the unified path
- Server-side dispatch table mapping stepProcessCode → service function
- Unified response shape for all process types


---

## Vercel build ordering: migrate + seed runs before next build

**Problem:** Vercel's build command is `prisma migrate deploy && prisma db seed && next build`. This means a failed `next build` (e.g., a TypeScript error or a client/server boundary violation) has already mutated the production database. While migrations are additive and seeds are idempotent (upsert-only), the ordering creates a window where the DB is ahead of the deployed app.

**Current state:** Safe for Rev 1 — all migrations are additive and the seed is fully idempotent. A failed build leaves the DB with the new schema but the old app serving requests; the schema change doesn't break the old app because it only adds.

**What's needed in Rev 2:**
- Revisit build ordering: consider running `next build` first, and only running `prisma migrate deploy` as a separate release/deploy step (Vercel's "Release Command" feature or a separate CI pipeline phase).
- Alternatively: a separate database release step that runs after build passes, decoupled from the app deployment.
- Not needed until migrations become non-additive (column drops, renames, type changes) or seed data becomes non-idempotent.
