# Tirion — Build Roadmap

This document defines the phased build plan for Tirion Rev 1. Phases are
sequenced by dependency and value. Each phase has lightweight exit criteria.

The roadmap is a guide, not a contract. As discoveries are made during the
build, this roadmap may be updated. Update DEVIATIONS.md when phase scope
shifts.

**Target build duration:** 1-2 weeks.

---

## Operating Principles

- **Don't build ahead.** Earlier phases establish patterns later phases follow.
  If you find yourself touching a later phase, stop and ask.
- **Ship per phase.** Each phase ends with something demonstrable. Don't
  combine phases into a single multi-week chunk.
- **Real data early.** Phase 1B exists specifically so that all subsequent
  phase work can be done with realistic data, not synthetic seed data.
- **Test what matters.** Per the testing approach in CLAUDE.md, focus on
  business logic and transactions. Add to TESTS_BACKLOG.md when deferring.

---

## Phase 0 — Scaffolding

Set up the project skeleton. Nothing user-facing yet.

**Tasks:**
- Initialize Next.js 14+ project with TypeScript strict mode
- Set up Tailwind CSS and shadcn/ui base configuration
- Set up Prisma with PostgreSQL connection
- Apply the `schema.prisma` from `spec/schema.md`
- Run initial migration
- Set up `/lib`, `/components`, `/app/api`, `/spec` directory structure
- Configure path aliases in `tsconfig.json`
- Set up Vitest with sample test
- Set up separate test database (Docker container or schema isolation) so
  Vitest tests run against a real database without polluting dev data
- Set up Conventional Commits enforcement (commitlint, optional but recommended)
- Set up `.env.example` and local environment
- Set up Docker Compose for local PostgreSQL
- Initial deployment to Vercel + connect Neon database
- **Observability setup:**
  - Install structured logging library (Pino recommended for Next.js
    compatibility and performance)
  - Configure log levels (debug for dev, info for production by default)
  - Install and configure Sentry for error tracking
    - Sentry account creation
    - DSN added to environment variables
    - Sentry initialization in Next.js (per their Next.js setup guide)
    - Test that errors are captured in dev (deliberately throw a test error)
- **Repository hygiene:**
  - `.gitignore` complete (Next.js, Prisma, env, .claude/settings.local.json)
  - `.env.example` populated with all required variables
  - `README.md` with one-paragraph description, tech stack, quick-start link
  - LICENSE file (per project license decision — see CLAUDE.md or project owner)

**Exit criteria:**
- `npm run dev` starts a working Next.js app
- `npx prisma migrate dev` runs cleanly against the local database
- One sample API route works (`/api/v1/health` returning `{ ok: true }`)
- Vercel deployment succeeds with the database connected
- One sample Vitest test passes against the test database
- Logging output is structured (JSON or Pino's pretty-print in dev)
- Test error appears in Sentry dashboard
- README.md exists and is accurate

---

## Phase 0a — Tooling and Hooks Setup

Set up Claude Code hooks and project maintenance automation before substantive
build begins. This phase is dedicated to disciplined tooling — the difference
between "vibe coding" and a maintainable build over the 1-2 week Rev 1.

Estimated effort: half day to full day.

This phase exists because Claude Code without disciplined automation tends to
produce inconsistent code, lose track of decisions, and create maintenance debt
that compounds. The hooks established here are deterministic (they fire
regardless of what Claude "decides") and run on every commit.

**Reference:** Conversation screenshots from Leith Wojas (recommendations on
hook-based discipline) should be supplied to the build-phase consultant during
this setup. The consultant will translate the recommendations into actual
Claude Code hook configuration.

**Deliverables:**

1. **`.claude/settings.json`** — project-level hook configuration committed to
   the repo. Configures the four core hooks below.

2. **`.claude/hooks/` directory** — supporting scripts called by the hooks
   (e.g., `update_manifest.sh`, `update_tracker.sh`, `run_review.sh`). Scripts
   committed to the repo so the team shares the same tooling.

3. **`.claude/agents/` directory** — sub-agent system prompts (at minimum, a
   code reviewer agent for the self-review hook).

4. **`project_manifest.md`** — auto-generated map of every meaningful file,
   function, API call, and database query in the project. Updated by hook on
   every commit. Lives at the repo root so Claude Code can read it instead of
   re-scanning the entire repository for context.

5. **`project_tracker.md`** — auto-generated live progress document showing
   what's been built versus what's still in spec. Updated by hook on every
   commit. Lives at the repo root.

6. **CLAUDE.md update** — brief section describing the hook system and what
   each hook does, so Claude Code (and human reviewers) understand the
   tooling at a glance.

7. **Initial ADRs (ADR-001 through ADR-010)** in `/docs/adr/` — capturing
   the architectural decisions already made in the spec corpus and CLAUDE.md.
   See CLAUDE.md "Architecture Decision Records" section for the list and
   format. The build-phase consultant drafts these by drawing rationale from
   the spec corpus, CLAUDE.md, and the State of Spec Brief.

**The four core hooks (per Leith's recommendations):**

| Hook | Lifecycle Event | Purpose |
|------|----------------|---------|
| Update project_manifest.md | PostToolUse on git commit | Re-generate the file/function/API/query map after each commit |
| Update project_tracker.md | PostToolUse on git commit | Re-generate the spec-versus-built progress document |
| Update DEVIATIONS.md | PostToolUse on git commit | Detect deviations from spec made during the commit; append to DEVIATIONS.md as a changelog entry |
| Self-review code review | PostToolUse on git commit | Spawn a sub-agent to review the just-committed changes for quality, consistency with the spec, and adherence to CLAUDE.md principles |

**Setup approach:**

The build-phase consultant should generate the configuration interactively
based on the screenshots and this roadmap section. Use the `/hooks` command
inside Claude Code or have the consultant generate the JSON directly.

**Exit criteria:**

- `.claude/settings.json` exists and is committed
- All four hooks fire successfully on a test commit
- `project_manifest.md` and `project_tracker.md` are generated and contain
  meaningful content
- DEVIATIONS.md auto-update fires (even if the test commit produces no
  deviations to log)
- Self-review code review hook produces a review on the test commit
- CLAUDE.md updated to document the hook system
- `/hooks` command in Claude Code shows all four hooks configured
- ADR-001 through ADR-010 exist in `/docs/adr/` with complete content per
  CLAUDE.md's ADR template

**Notes on iteration:**

First versions of hooks will need refinement once you see how they behave on
real commits. Don't try to perfect them in this phase — get them all working
end-to-end, then refine in early Phase 1 as you encounter friction.

The 10-minute default timeout per hook is configurable. The self-review hook
in particular may need a longer timeout (sub-agent execution can take several
minutes on substantial commits).

If a hook becomes a problem during a specific phase of work (e.g., the
manifest update is too slow during a refactor with many small commits), it
can be temporarily disabled via `.claude/settings.local.json` (your personal
override, not committed) without affecting the project-level configuration.

---

## Phase 1 — Configuration Foundation

Build the definition layer — the data foundation everything else depends on.

This is a substantial phase. Break into sub-phases.

### Phase 1A — Lookup Tables and Users

Build the configuration management surfaces per
`spec/configuration_management_spec.md`. Includes lookup tables, users,
and the in-context creation pattern from the Part Form (Pattern B).

**Tasks:**
- ProcessType seed data (Purchase, Receive, Machine, Weld, Blacken, Paint,
  3D Print, Assemble, Distribution per `seed_data_spec.md`). View-only
  surface in Rev 1 — no add/edit/deactivate. Inspect and Finish are NOT
  Rev 1 ProcessTypes
- ProcessTypeSubStatus CRUD + seed data per `seed_data_spec.md`
  (Purchase, Receive, Machine, Assemble seed lists; Weld, Blacken, Paint,
  3D Print, Distribution have no seed sub-statuses)
- AuditAction lookup table + seed data (per `spec/seed_data_spec.md` —
  consolidates all seed data into one reference; includes ProcessTypes,
  ProcessTypeSubStatus, AuditAction, bootstrap admin user)
- Vendor CRUD with dedicated surface AND in-context creation from Part Form
- MaterialSpec CRUD with dedicated surface AND in-context creation from Part Form
- User CRUD (basic — manual user selection in Rev 1, no auth enforcement;
  Admin lockout prevention enforced)
- Soft-delete (`isActive`) for all five tables
- Reference-count display on Vendor and MaterialSpec records (count of active
  Parts referencing this record)
- Deactivation blockers per Configuration Management spec (cannot deactivate
  Vendor/MaterialSpec while referenced by active Parts)

**Exit criteria:**
- All lookup tables seeded per Configuration Management spec
- Admin can create/edit/deactivate users, vendors, material specs
- Manager can create/edit/deactivate vendors and material specs (not users
  or process configuration)
- Process types are seeded but not editable (locked in Rev 1)
- Sub-statuses are configurable per ProcessType
- In-context creation modals work from Part Form for Vendor and MaterialSpec
  (Routing Templates are NOT in-context — created/edited via dedicated
  Routing Template Editor surface, per `routing_template_editor_spec.md`)
- All configuration changes logged to AuditLog
- Admin lockout prevention works (cannot demote/deactivate self if only Admin)

### Status as of 2026-05-31

Phase 1A backend implementation is complete:

- Vendor backend (CRUD service, routes, verification)
- ProcurementCategory backend (entity added during Phase 1A;
  spec-driven extension to the original Phase 1A scope to
  replace Part.procurementType enum with a configurable lookup)
- MaterialSpec backend (composite unique constraint; first use
  of isP2002OnComposite from the shared P2002 helper)
- User backend (admin lockout-prevention enforced atomically
  inside mutateWithAudit transactions; role-conditional field
  validation at both Zod and service layers)
- ProcessTypeSubStatus backend (composite unique constraint;
  ProcessType foreign-key pre-validation via
  ProcessTypeNotFoundError; processTypeId immutable after
  creation)

Shared infrastructure landed during Phase 1A:

- /lib/db/p2002.ts — shared P2002 collision detection helper
  with isP2002OnField and isP2002OnComposite, handling both
  the native Prisma path and the driver-adapter message-parsing
  fallback
- /lib/audit/mutateWithAudit.ts — transactional audit wrapper
  pattern established and reused across all five configuration
  entity services
- /lib/errors/ — DomainError hierarchy with per-entity
  subclasses and the shared handleApiError formatter

Deferred from Phase 1A:

- Configuration management UI surfaces (the dedicated grids
  and forms for each configuration entity). UI implementation
  is deferred until the Parts Master Grid UI work begins in
  or after Phase 1B; the Parts Master Grid is the more
  thoroughly specified surface and the natural starting point
  for UI track work.
- Vendor Open WOs Summary endpoint (originally tracked as
  "Active Work Summary" — renamed for precision; see below).
  Defers until WorkOrder backend exists in Phase 1C+ because
  the endpoint's "awaiting purchase" / "awaiting receipt"
  semantics derive from WorkOrderStep state, and the query
  logic should share its construction with the Purchasing and
  Receiving lens services rather than be written in parallel.

Phase 1A backend exit criteria (per the original spec) are
met: all five configuration entity tables seeded, admins can
CRUD all five entities via API, deactivation rules enforced
per spec, soft-delete on all five, reference-count display
available where specified.

---

### Phase 1B — Parts Master

Build the Parts Master view per `spec/parts_master_spec.md`.

**Tasks:**
- Part CRUD with all fields (partType, defaultVendor, materialSpec, routingTemplate FK, etc.)
- Parts Master grid view with sort, filter, search
- Part detail form
- Stock count inline editing with audit trail
- Part deactivation (soft delete)

**Exit criteria:**
- Can create/view/edit/deactivate Parts and Assemblies
- Parts Master grid matches spec — sort/filter/search work
- Stock count edits write to AuditLog

### Phase 1C — Routing Template Editor

Build per `spec/routing_template_editor_spec.md`.

**Tasks:**
- RoutingTemplateDefinition CRUD
- RoutingTemplateStep editing (add, remove, reorder)
- Validation: max 10 steps, contiguous 1-based indexing
- Validation: Assembly templates can't include Purchase or Receive steps
- Template assignment to Parts (via Part edit)

**Exit criteria:**
- Can create/edit/deactivate routing templates
- Step ordering works
- Validation rules enforced
- Parts can reference templates

### Phase 1D — BOM Editor

Build per `spec/bom_editor_spec.md`.

**Tasks:**
- BOM CRUD (parent/child relationships)
- BOM tree visualization
- displayOrder editing
- Validation: parent must be Assembly, no circular references, no duplicate child under same parent
- Quantity editing

**Exit criteria:**
- Can build BOM trees of arbitrary depth
- Validation rules enforced
- Tree visualization matches spec
- BOM edits write to AuditLog

---

## Phase 2 — Spreadsheet Import

Build the import path so real data can drive subsequent phases.

This is positioned early per OQ-009 and the user's explicit request — real
data exposes UX issues that synthetic data hides.

**Tasks:**
- Import endpoint that accepts a structured spreadsheet (CSV or Excel)
- Validation logic that surfaces errors before commit
- Atomic import — all-or-nothing
- Specifically supports importing: Parts, MaterialSpecs, Vendors, BOM rows,
  Routing Templates and steps
- Dry-run mode to preview changes before applying
- AuditLog entries for imported records

**Exit criteria:**
- User can import their old shop's dataset successfully
- Import errors are surfaced clearly
- Imported data is fully usable in Phase 1 views (Parts Master, BOM Editor, etc.)
- Roll-back is possible if import was wrong (manual via DB or via "delete imported batch" feature — TBD with user)

---

## Phase 3 — Project Creation: Drafts and Compilation ✅ Done

Build the Drafts portion of `spec/project_creation_view_spec.md`. Active
Project Summary is deferred to Phase 9.

**Tasks:**
- Project CRUD (Draft state)
- Draft Editor: header, top-level items list with add/remove
- Live validation per spec
- Compilation: atomic transaction generating WO tree from BOM
- WO generation rules per spec (one WO per BOM position, topLevelIndex, snapshot routingTemplateDefinitionId)
- WorkOrderStep generation from routing templates
- Compile failure screen with deep links
- Draft list view
- Draft hard-deletion

**Deviations from original plan:**
- `WO.dueDate` made nullable (spec assumed non-null; real data requires nullable)
- `nextTopLevelIndex` monotonic counter added to Project for PC-21 compliance
- Active Project Summary deferred to Phase 9 (requires live WIP data)

**Exit criteria met:**
- User can create a Draft Project end-to-end
- Compilation generates correct WO tree
- Validation failures are surfaced with deep links
- All Draft → Active transitions write appropriate AuditLog entries
- Compiled WOs are in Unreleased state

---

## Phase 4 — Stock Fulfillment ✅ Done

Build per `spec/stock_fulfillment_view_spec.md`.

**Tasks:**
- Candidate query (Stock ≥ Demand, WOStatus = Unreleased, etc.)
- Project Header section with counts
- Candidate list with BOM-order display
- Three actions: Fulfill from Stock, Pass Through, Reconcile Stock
- Defensive descendant-then-ancestor rule
- Assembly cascade-skip on fulfillment
- Auto-pass-through on stock depletion mid-session
- Inline context expansion for cross-Project competition
- Release button (global + per-Project)
- All AuditLog action types per spec

**Deviations from original plan:**
- SF Release was corrected: it no longer transitions WOs to Open status. The
  spec initially described Release as moving WOs to Open; this was wrong.
  Batching Confirm Draft exclusively owns the Unreleased → Open transition.
  Release stamps `reviewedAt` only.

**Exit criteria met:**
- Workflow works end-to-end: candidate → decision → release
- Cascades work correctly
- Defensive rules prevent the conflict cases per spec
- Release stamps `reviewedAt` atomically with single aggregate AuditLog entry

---

## Phase 5 — Batching Lens ✅ Done

Build per `spec/batching_lens_spec.md`.

**What was built:**
- Batching candidate query (reviewed WOs eligible for batching, grouped by PartID)
- Chip composition model (drag-and-drop ProjectChip into target cells)
- Lock state (lock/unlock individual WOs before confirm)
- View modes: Batching, Qty Planning, All
- Qty Planning integrated as a second view mode rather than a separate surface
- Auto-Batch (candidates-only and with-WIP tiers)
- Multi-select toolbar with batch operations
- Confirm Draft (assigns WOs to new batches, standalone, or existing Open WOs;
  transitions Unreleased → Open)
- Routing filter (per-process include/exclude, group-level)
- Open Production Row rendering (existing batches/standalone WOs with active step
  indicators and headroom display)

**Deviations from original plan:**
- Planned Qty integrated into Batching Lens as Qty Planning view mode rather than
  a separate Planned Qty surface — scope consolidation during implementation.
- WO Split workflow deferred; not required to complete the batching flow.
- Remove-member and split operations will require audit breadcrumbs: when a WO
  leaves a batch (removed or split out), a `WORemovedFromBatch` AuditLog entry
  must be written scoped to the ProductionBatch (not the WO), so the batch
  audit trail reflects membership changes. This is not yet implemented. See
  State Model Universal Rule 6 and Object 3 "Batch Operation Scope" for the
  authoritative statement of this requirement — the breadcrumb audit entry on
  removal is load-bearing for post-split history recovery.
- Open Production Row validation deferred — see note below.

**Deferred — Open Production Row validation (to Phase 9):**
The full behavior for adding candidate WOs to existing Open rows (headroom
calculation against Case 1/2/3 production state, eligibility gating, chip
acceptance) requires real WIP flowing through execution views to design and
validate against. The UI renders Open rows and shows headroom, but chip-drop
acceptance onto Open rows is not yet enforced. Deferred to Phase 9 alongside
Project View / WIP details work.

**Exit criteria met:**
- Batching candidate query works end-to-end
- Chip composition, lock state, and view modes functional
- Auto-Batch tiers work correctly
- Confirm Draft transitions WOs to Open atomically with AuditLog entries
- Routing filter composes correctly with view mode

---

## Phase 6 — Purchasing Lens

Build per `spec/purchasing_lens_spec.md`. Mockup in progress.

**Tasks:**
- Purchasing Lens grid (Open WOs at Purchase step)
- SupplyOrder + SupplyOrderLine + SupplyOrderLineAllocation workflow
- Mark-fulfilled and set-exception actions per spec
- AuditLog action types for purchasing events

**Exit criteria:**
- Purchasing Lens shows all Open WOs at Purchase step
- Supply orders can be created and line items fulfilled
- Step state transitions write to AuditLog correctly

---

## Phase 7 — Receiving Lens

Build per `spec/receiving_lens_spec.md`.

**Tasks:**
- Receiving Lens grid (WOs awaiting receipt)
- Receipt recording against SupplyOrderLines
- Step advancement on receipt
- AuditLog entries for receiving events

**Exit criteria:**
- Receiving Lens shows WOs awaiting receipt
- Receipt recording advances step state correctly

---

## Phase 8 — Machining Lens and Remaining Execution Lenses

Build the remaining process-specific execution lenses per their specs.

**Tasks:**
- Machining Lens per `spec/machining_lens_spec.md`
- Blacken Lens per `spec/process_lens_addendum.md` (outside-vendor; Ready → Sent → Received → Complete)
- Paint Lens per `spec/process_lens_addendum.md` (single-stage: Ready → Complete)
- 3D Print Lens per `spec/process_lens_addendum.md` (Ready → Started → Complete + scrap)
- Weld Lens per `spec/process_lens_addendum.md` (children-gated; spec detail deferred to Assembly build)
- Assembly Lens per `spec/assembly_lens_spec.md`
- Distribution Lens per `spec/distribution_lens_spec.md`
- Operations Lens per `spec/operations_lens_spec.md` (cross-process view)
- Shared lens infrastructure (filter/sort/anchor patterns, side panel,
  state-change modal, inline edits)

**Exit criteria:**
- All nine execution lenses functional
- Step state transitions work correctly across all process types
- Operations Lens shows shop state across all processes
- Purchasing → Receiving → execution flow is end-to-end functional

---

## Phase 9 — Project View / WIP Details + Batching Open Row Validation

Build per `spec/project_view_spec.md`, `spec/operations_lens_spec.md`, and the
Active Project portion of `spec/project_creation_view_spec.md`. Also completes
the deferred Open Production Row validation from Phase 5.

Both workstreams require live WIP data flowing through execution views,
which is why they are co-located here after Phase 8.

**Workstream order:**

1. **Project View read surface + inline edits** — grid, columns, Project Key,
   Status column, Routing Grid (Compact/Expanded), anchor view, Filter/Find
   search, indent rule, per-column visibility, side panel, inline edits
   (Priority, Sub-status dropdown+note, Vendor override)
2. **Operations Lens read surface** — per `spec/operations_lens_spec.md`;
   cross-process view organized by shop flow rather than project
3. **Blocker subsystem + primitives** — per `spec/blocker_spec.md` (creation,
   Pending Resolution, Resolution types, preBlockerState capture/restore),
   surfaced through Project View and Operations Lens (shared Blocker panel +
   state-edit modal); all five management primitives (Loss, Rollback, Return to
   Stock, WO Split, Cancel) plus from-stock prompt, inferred skips, and
   Skip-and-Fulfill; then wire each lens seam per BLOCKER_SEAMS.md
4. **Batching Open Row validation** (deferred from Phase 5) — headroom
   calculation against Case 1/2/3 production state, chip-drop eligibility
   enforcement onto Open rows. OD-5 (Case 3 re-derivation) gate **met (decision
   side, 2026-12-16)** — resolved by `spec/batch_editor_spec.md` § Join Rule
   (BE-7, BE-8) and DECISION_LOG Entries 45, 46, 48; the shared join function
   build remains owed
5. **Active Project Summary + Archive** — Active Project Summary surface in
   Project Creation View; Project Archive (Active and Complete)
6. **Phase-close gate** — review OPEN_DECISIONS.md entries anchored to Phase 9
   close (currently OD-1, OD-4, OD-11; OD-5 and OD-6 resolved 2026-12-16 — DECISION_LOG
   Entries 38–49, `spec/batch_editor_spec.md`) and decide each; run downstream-
   state assertion; write PHASE_CHECKS.md PASS line. The Batch Editor build
   itself remains owed

**Phase 9 close patch-back pass:** once blockers, flags, WO Split, and Supply
Order Exception visibility are built and wired in Project View and Operations
Lens, push these capabilities back into the execution lenses that deferred
them (see BLOCKER_SEAMS.md for the full wiring checklist per lens).

**Exit criteria:**
- Project View functional end-to-end with live WIP data
- Operations Lens functional (read surface + anchor view)
- All five primitives (Loss, Rollback, Return to Stock, WO Split, Cancel) work correctly
- Active Project Summary and Archive workflows complete
- Blocker lifecycle works end-to-end; all lens seams wired
- Batching Open Row chip acceptance correctly enforces headroom rules

Before closing Phase 9: review OPEN_DECISIONS.md entries anchored to Phase 9 close
(currently OD-1, OD-4, OD-11) and decide each. OD-11 sets the Rev 1 scope of the
Definition Change Flag system. OD-5 and OD-6 resolved 2026-12-16
(DECISION_LOG Entries 38–49, `spec/batch_editor_spec.md`); the Batch Editor build
remains owed.

---

## Phase 10 — Deferred Active Project Features + Polish

Completes the active project management features deferred from Phase 8/9,
then final polish before Rev 1 acceptance.

**Deferred active project features (require live WIP context):**
- Add Top-Level Item to Active Project workflow
- Project Due Date cascade
- Active Project metadata editing

**Polish tasks:**
- End-to-end smoke test of major flows with real data
- Bug fixes for issues discovered during use
- Performance pass on heavy views (Project View with hundreds of WOs,
  Operations Lens cross-process)
- Documentation updates (README, deployment notes)
- Final spec drift reconciliation (update specs based on DEVIATIONS.md learnings)
- TESTS_BACKLOG.md final pass — anything that should be in Rev 1 vs. deferred

The final phase before declaring Rev 1 done. See Phase 10 section above for tasks.

**Exit criteria:**
- All major flows work end-to-end with real data
- Performance acceptable on realistic load
- Documentation is current
- DEVIATIONS.md is up to date
- The tool is demoable

---

## Cross-Cutting Concerns

These apply across all phases, not just specific ones.

### Authentication and authorization

Rev 1 has no real auth — manual user selection. Role enforcement is deferred
to Rev 2 — see ADR-016. `X-User-Id` is kept for AuditLog attribution.
Rev 2 will add real auth and role checks built on verified identity.

### AuditLog discipline

Every state change writes to AuditLog in the same transaction. This is
non-negotiable per the spec. New AuditAction types go into the lookup table
via INSERT.

### Spec drift handling

When implementation reveals a spec gap or contradiction:
1. Pause the work
2. Document in DEVIATIONS.md
3. Surface to user for direction
4. Update spec if appropriate
5. Resume

### Test coverage

Per CLAUDE.md: business logic + transactions get tests. CRUD and UI mostly
don't. Add to TESTS_BACKLOG.md when deferring tests for things that warrant
later coverage.

### Build commits

Conventional Commits, small and focused, one logical change per commit.

---

## What's Not in Rev 1 (Reference)

These items are deliberately deferred to Rev 2 or later. Don't build them
in Rev 1 unless explicitly directed:

- Real authentication and authorization
- Material Handling (allocation tracking, raw material WO splits)
- Process Batching (cross-PartID batches around shared process)
- Revision Management for Parts and BOMs
- Reversal of stock fulfillment
- Removal of Top-Level Items from Active Projects
- Un-archive workflow
- Server-side persistence of UI preferences
- Process column groups in Project View
- Machine and operator assignment columns in Project View
- WIP flagging when definitions change
- Per-lens priority overrides
- E2E tests
- Mobile-specific UI
- Public API for external integrations

These are tracked in `spec/schema.md` "Rev 2 Schema Extensions" and in the
Rev 2 backlog sections of individual view specs.

---

## Roadmap Status

Update this section as phases complete.

| Phase | Status | Notes |
|-------|--------|-------|
| Phase 0 | ✅ Done | Initial scaffolding complete |
| Phase 0a | ✅ Done | Tooling, hooks, ADRs, Playwright, commitlint |
| Phase 1A | ✅ Done | Config entities backend (Vendors, MaterialSpecs, Users, ProcessTypes, ProcurementCategories, ProcessTypeSubStatuses) |
| Phase 1B–1D | ✅ Done | Parts Master, Routing Template Editor, BOM Editor — all surfaces with full design vocabulary |
| Phase 2 | ✅ Done | Real shop data imported; folded into Phase 1 flow rather than executed as separate phase |
| Phase 3 | ✅ Done | Project Creation (Draft Editor, compile flow, archive). Active Project Summary deferred to Phase 9. |
| Phase 4 | ✅ Done | Stock Fulfillment (candidacy, fulfill/cascade, pass-through, reconcile, release). Note: Release no longer opens WOs — Batching Confirm owns that transition. |
| Phase 5 | ✅ Done | Batching Lens (chip model, lock state, view modes, Auto-Batch, Qty Planning, multi-select, Confirm Draft, routing filter). Open Row validation deferred to Phase 9. |
| Phase 6 | ✅ Done | Purchasing Lens — fully built, ~110 assertions, all routes and page present, On Hand skip fix landed, Bar-2 verified (Purchase→Complete/Skipped, Receive→Ready/Skipped, SO+allocations feed Receiving candidacy correctly) |
| Phase 7 | ✅ Done | Receiving Lens — fully built (card/panel UI, state machine, stagedAt, uniform CompletedQty). ~50 backend assertions; squash-merged 967dd2a. |
| Phase 8 | ✅ Done | Machining, Blacken, Paint, 3D Print, Assembly, Weld, Distribution lenses — all built, tested, and squash-merged 967dd2a. Operations Lens deferred to Phase 9 (requires Project View scaffold first). |
| Phase 9 | 🔄 In Progress | Project View / WIP details + Operations Lens + Blocker subsystem + Batching Open Row validation + Active Project Summary + Archive. Phase-9-close review gate: see OPEN_DECISIONS.md (OD-1, OD-4, OD-11 open; OD-5, OD-6 resolved — DECISION_LOG Entries 38–49, `spec/batch_editor_spec.md`; Batch Editor build owed). |
| Phase 10 | Not started | Deferred active project features (Add Top-Level Item, Due Date cascade) + Polish and Acceptance |

---

## See Also

- [`spec/state_of_spec_brief_2026-06-08.md`](spec/state_of_spec_brief_2026-06-08.md) — Phase 1 completion snapshot with deviations and design vocabulary established
- [`DEVIATIONS.md`](DEVIATIONS.md) — running log of build-time decisions that diverged from spec
- [`CLAUDE.md`](CLAUDE.md) — workflow practices and design vocabulary in effect for Phase 3+
