# CLAUDE.md — Tirion Build Instructions for Claude Code

This file provides essential context for working on the Tirion codebase.
Read this in full at the start of any new session.

---

## What This Project Is

Tirion is a manufacturing production management tool for small-to-mid manufacturers — parts libraries, BOM hierarchies, projects, production batches, and work order execution across multiple process types (machining, welding, assembly, etc.).

The Rev 1 spec is complete in `/spec/` and is the source of truth — when in doubt, read the spec.

---

## Critical Workflow Rules

### Always read the spec before implementing

Every feature has a spec document. Before writing code for a feature:

1. Read the relevant view spec in `/spec/`
2. Cross-reference `terminology_lock.md`, `state_model.md`, and `schema.md`
3. Check `open-questions.md` for related decisions
4. Check `DEVIATIONS.md` for any prior discoveries that affect this work

If the spec is silent or ambiguous, **stop and ask** — don't invent. Document the question in `DEVIATIONS.md`.

*(SOP §3.1 is the once-per-session orientation ritual — loading all standing context before substantive work begins. This per-feature read is separate and applies before each implementation task.)*

### Post-commit working tree verification

After every feature commit, run `git status` and report the result.

If any files remain uncommitted that are part of the feature just committed
(e.g., new files in `_components/` directories, helper modules, or new API
routes), surface them explicitly. Either re-stage and amend the commit, or
note the orphaned files so the user can decide whether to include them in a
follow-up commit.

Note: certain working-tree artifacts (Playwright screenshots, local CSVs, etc.)
are intentionally not committed and should be gitignored. These are not
"orphans" — they're detritus that should not enter git. The check is
specifically for source code that belongs with the feature being committed.

### Never silently deviate from the spec

If during implementation you discover that the spec is wrong, incomplete, or contradictory: stop; document in `DEVIATIONS.md`; surface to the user; wait for direction. Silent improvisation is the failure mode to avoid. See SOP §3.6 for the deviation tiers and §7 for the full escalation model.

### Maintain the test backlog

When you encounter something that should have a test but is being deferred
(per the pragmatic Rev 1 testing approach), add it to `TESTS_BACKLOG.md`
with a brief description. Don't lose these.

### Report-Back Contract

After any build task, the coding agent's report must contain, in order:

1. **Commit hashes**, in sequence.
2. **Files touched** — every file edited, listed explicitly. Never reconstructed from commit messages; the consultant uses this to know which attached docs to re-request.
3. **Source material consulted** *(BLOCKING)* — what mockups, prior committed surfaces, or WIP was reviewed before implementing, or an explicit statement that none existed. The report is incomplete without this line.
4. **What was grounded** against real code/schema; any refs or hashes verified.
5. **What was flagged** — unsupported schema, ambiguity, gaps; what could not be verified and why.
6. **Invariant confirmation** — confirm any invariants the prompt named non-negotiable.
7. **STOP triggers encountered** (if any): schema/services don't support the prompt's intent; intent is ambiguous or self-contradictory; edit would change a locked invariant (e.g., a new StepState); scope would exceed the authorized files; about to create a reusable asset that may already exist; cannot locate source material that should exist. Full escalation model: SOP §7.
8. **Re-attach for review:** list every repo-relative path this cycle **wrote** (not files merely read for grounding), plus hook-regenerated artifacts in a parenthetical — e.g. `SOP.md, CLAUDE.md (+ project_manifest.md, project_tracker.md)`. This is the consultant's refresh list; the report is incomplete without it.

**Before writing the final report:** re-read the prompt's numbered items and run `git diff main...<branch>` to verify every item either landed as a file change or is explicitly noted as not done. Never reconstruct the diff from memory — read it.

---

## Tech Stack

- **Language:** TypeScript (strict mode)
- **Framework:** Next.js 14+ with App Router
- **Database:** PostgreSQL (hosted on Neon for production, Docker for local dev)
- **ORM:** Prisma
- **API:** REST via Next.js API Routes, Zod for validation
- **Frontend:** React 18+, Tailwind CSS, shadcn/ui components
- **Testing:** Vitest for unit and integration tests
- **Deployment:** Vercel for app, Neon for database

### Why these choices

- TypeScript: the schema has many enums and complex state transitions;
  type safety is load-bearing
- Next.js + REST: REST API is a deliberate choice over tRPC because the API
  is part of the project's product/portfolio value (future integrations,
  AI tool use, B2B integrations)
- Prisma: schema-first ORM that generates TypeScript types automatically
- shadcn/ui: copy-pasteable Tailwind components, no opinionated design system
  to fight against — Tirion's grids and views need custom layouts

Don't add new top-level dependencies without checking with the user.

---

## File Organization

Standard Next.js App Router conventions:

```
/app                  # Routes (page.tsx, layout.tsx, route.ts)
  /api                # API endpoints
    /[resource]
      /route.ts       # REST endpoint handlers
  /(views)            # Application views (Project Creation, Stock Fulfillment, etc.)
/components           # Shared React components
  /ui                 # shadcn/ui primitives
  /[feature]          # Feature-specific components
/lib                  # Business logic, utilities, types
  /db                 # Prisma client and helpers
  /actions            # Server actions and shared business logic
  /schemas            # Zod schemas for validation
  /types              # Shared TypeScript types
/prisma
  /schema.prisma      # The Prisma schema
  /migrations         # Migration history
/spec                 # The locked Rev 1 spec corpus (read-only)
/tests                # Vitest tests
```

### Where business logic lives

**Business logic lives in `/lib`, not in route handlers.** Route handlers
should be thin — validate input, call business logic, format response.

The state machine logic (WO state transitions, step state derivation,
cascade behavior, etc.) is the heart of the system and belongs in
testable functions in `/lib`.

### Where API endpoints live

REST endpoints in `/app/api/[resource]/route.ts` (or nested for
sub-resources). Each endpoint:

1. Validates the request with Zod
2. Authenticates/authorizes
3. Calls business logic from `/lib`
4. Returns appropriate status code and response body

Don't put business logic in route handlers. Don't make raw Prisma calls
in route handlers — they go through `/lib`.

---

## Conventions

### Naming

- **Files:** kebab-case (`work-order.ts`, `stock-fulfillment-view.tsx`)
- **TypeScript variables/functions:** camelCase
- **TypeScript types/interfaces/enums:** PascalCase
- **React components:** PascalCase (file and component name match)
- **Database tables/columns:** snake_case (Prisma default; configured via `@@map`)
- **Prisma models:** PascalCase (Prisma default)

### TypeScript

- Strict mode enabled
- No unjustified `any`. If you need `any`, comment why
- Exhaustive enum handling — use the `never` check pattern in switches
- Prefer `type` over `interface` unless you need declaration merging
- Re-export shared types from `/lib/types`

### Comments

- **Sparse on simple code, JSDoc on complex business logic**
- Comments should explain *why*, not *what*
- Reference spec sections when implementing tricky business logic:
  `// See spec/project_creation_view_spec.md PC-10 for the from-stock prompt rule`

### Commits

Conventional Commits format:

- `feat: add Stock Fulfillment release endpoint`
- `fix: cascade reverse should set Open + Purchase Waiting`
- `chore: update Prisma client`
- `refactor: extract WO state machine into /lib/state-machines`
- `test: add cascade reverse integration tests`
- `docs: update DEVIATIONS.md with batching gate finding`

Each commit should: do one thing; use a clear conventional commit type; include relevant test updates; update related documentation if behavior changed. Keep commits small — each should be reviewable in under a minute.

### Imports

- Use absolute imports from `/` (configured via `tsconfig.json` paths)
- Group imports: external libs, then internal modules, then types
- No barrel files except where Prisma generates them

---

## API Conventions

The API is part of Tirion's product value — it's designed to support a
future headless Rev 2 where external clients (mobile apps, integrations,
AI agents) consume it directly. These conventions enforce consistency
across all endpoints.

### Endpoint Naming: Action-Oriented

Use action-oriented endpoint names that describe what the endpoint does, not
just what resource it touches.

**Correct:**
- `POST /api/v1/work-orders/{id}/cancel`
- `POST /api/v1/work-orders/{id}/split`
- `POST /api/v1/supply-orders/{id}/lines/{lineId}/mark-fulfilled`
- `POST /api/v1/supply-orders/{id}/lines/{lineId}/set-exception`

**Incorrect (resource-oriented):**
- `PATCH /api/v1/work-orders/{id}` with `{ "status": "Cancelled" }`
- `PATCH /api/v1/supply-order-lines/{id}` with `{ "isFulfilled": true }`

Action-oriented endpoints make the API surface read like the operations
the system performs, mirror how the spec corpus describes those operations,
and produce intuitive endpoints for future integrators ("how do I cancel
a WO? POST to /cancel"). Standard REST CRUD applies for simple resource
reads (`GET /api/v1/work-orders/{id}`) and creates (`POST /api/v1/work-orders`)
where there's no business operation involved.

### Versioning: URL-Based, Starting at v1

All endpoints live under `/api/v1/`. Even though Rev 1 ships with a single
frontend (no external consumers), establishing the version prefix from day
one makes future Rev 2 expansion trivial. Never use `/api/` without a
version prefix.

When breaking changes become necessary in the future, introduce `/api/v2/`
and run both in parallel during transition. Never break an existing
versioned endpoint.

### Response Shape: Bare Object for Success, Envelope for Errors

Successful responses return the requested data as a bare object:

```json
{
  "workOrderId": 123,
  "status": "Open",
  "quantity": 10
}
```

For collection endpoints, wrap in `{ data: [...] }` to allow future addition
of pagination metadata without breaking changes:

```json
{
  "data": [{...}, {...}, {...}],
  "pagination": {
    "cursor": "eyJ...",
    "hasMore": true
  }
}
```

Error responses always use a standardized envelope:

```json
// 400 Bad Request — Zod parse failure (wrong type / missing field)
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "quantity must be a number",
    "details": { "field": "quantity", "received": "string" }
  }
}

// 422 Unprocessable Entity — business rule violation (parses clean, rule fails)
{
  "error": {
    "code": "BUSINESS_RULE_VIOLATION",
    "message": "New WO Demand must be greater than 0",
    "details": { "field": "newWoDemand", "constraint": "WS-1" }
  }
}
```

The `code` is a stable machine-readable identifier; the `message` is a
human-readable description; `details` carries structured context (field names,
rule refs, etc.).

### Field Casing: camelCase Throughout

API responses use camelCase field names (matches TypeScript convention).
The Prisma layer's snake_case database columns are mapped to camelCase
in the application layer; API responses never expose snake_case.

### HTTP Status Codes

This is the canonical list. The Patterns section refers here rather than restating it.

- `200 OK` — successful GET, or successful POST that returns data
- `201 Created` — POST that creates a resource (return the created resource)
- `204 No Content` — successful POST/PATCH/DELETE with no return body
- `400 Bad Request` — request fails Zod **parse** (wrong type, missing or malformed field). Envelope code: `VALIDATION_ERROR`.
- `401 Unauthorized` — auth failure (Rev 2; not used in Rev 1's manual user model)
- `403 Forbidden` — permission denied
- `404 Not Found` — resource doesn't exist
- `409 Conflict` — operation conflicts with **persisted state** (e.g., cancel a non-leaf WO; release an already-released WO). Envelope code: `CONFLICT`.
- `422 Unprocessable Entity` — request parses clean but violates a **business or state rule** (e.g. WS-1 "demand must be > 0", enforced via Zod `.refine()` or in `/lib`). Envelope code: `BUSINESS_RULE_VIOLATION`; `details` carries the rule ref.
- `500 Internal Server Error` — unexpected failure (logged; user sees generic message)
- `501 Not Implemented` — a recognized, well-formed operation the server does not yet support because the capability is deferred to a later phase (e.g. a guarded blocker seam). Envelope code: `NOT_IMPLEMENTED`.

### Pagination: Cursor-Based

For collection endpoints, use cursor-based pagination rather than offset-based.
Cursors handle insertions during pagination correctly; offsets create
duplicate-or-skip issues when the underlying data changes mid-pagination.

```
GET /api/v1/work-orders?cursor=eyJ...&limit=50
```

Rev 1 may not need pagination for most endpoints (small data volumes), but
when added, use cursors.

### Validation: Zod Schemas

Every endpoint validates its input with a Zod schema. The Zod schema lives
alongside the route handler in `/app/api/.../route.ts` or in a co-located
`schema.ts` for reuse. Zod **parse** failures (wrong type, missing field) return
`400 Bad Request`. Zod `.refine()` failures or business-rule violations enforced
in `/lib` return `422 Unprocessable Entity`. Both use the standardized error
envelope.

### Authentication and Authorization

Rev 1 uses the manual user selection model — no actual authentication.
Endpoints accept a user identity in a header (`X-User-Id` or similar) and
trust it. This is the Rev 1 simplification per `configuration_management_spec.md`.

When Rev 2 adds authentication, the authorization layer (role checks,
permission enforcement) wraps endpoint handlers without requiring endpoint
rewrites — the authorization concern is separated from the operation concern.

---

## Repository Conventions

### Branch Strategy

Solo development uses a simplified flow:

- `main` is the long-lived branch; always deployable
- Feature work happens on short-lived feature branches: `feat/stock-fulfillment-release`, `fix/batch-cascade-bug`
- Merge feature branches via **`scripts/merge-branch.sh` per SOP §3.8** — never via the GitHub UI (bypasses hooks)
- Branch names use kebab-case after the type prefix

The authoritative merge procedure — start / prep / squash commit / finish — is
in **SOP §3.8**. Never run the squash commit inside a script; never skip a
STOPPED message by doing the step manually. Modified `project_manifest.md` /
`project_tracker.md` after the squash are never detritus — `finish` stops if
they are uncommitted.

**Implementation and commits happen in the main session. Do not fork or delegate
a prompt's implementation to a sub-agent.** Post-commit maintenance (manifest,
tracker, deviations) and the self-review are keyed to commits made in the main
session. A fork agent's commits carry `agent_type=fork` through the hook; since
the fork skip was only narrowed (not removed) in fix/subagent-hook-skip, the
safest invariant is: all feature work commits originate from the main session.

**All work is committed on the feature branch BEFORE prep.** If prep stops,
fix the cause — never stash or move work to get past it. Commit subjects
describe what landed, not what the prompt proposed.

For multi-step features, use feature branches even though you're working
solo — it gives you a clean rollback point and a single commit on `main`
once merged.

**Reviewer findings after a merge — any severity — go on a new branch, never
a direct commit to main.** The gate (`gate_main_commit`) enforces this: direct
commits on `main` are blocked; only the squash form from `merge-branch.sh prep`
is allowed. Override: `MAIN_COMMIT_OK=1`.

**`MAIN_COMMIT_OK` is owner-only, for genuine emergencies (e.g. a hotfix when no
branch exists and the ship is on fire).** Never request it as a workaround for
routine fixups — use a feature branch instead.

**`GIT_STASH_OK` and `MAIN_COMMIT_OK` are both owner-only overrides. Claude Code
must never use either.** If a gate blocks you, find the route that doesn't need
the override (e.g. commit uncommitted work first, or use a feature branch) or stop
and report. Never stash to work around a hook; commit the work first.

### README.md

The repo's `README.md` should contain:

- One-paragraph description of Tirion and its purpose
- Tech stack summary
- Local development quick-start (link to detailed instructions in CLAUDE.md)
- Spec corpus location and brief explanation
- License notice
- Status (Rev 1 in development, etc.)

Keep it short — detailed conventions live in CLAUDE.md.

### .gitignore

At minimum:

- `node_modules/`
- `.next/`
- `.env`, `.env.local`, `.env.*.local` (but commit `.env.example`)
- `.claude/settings.local.json` (local hook overrides)
- Build artifacts, logs, OS-specific files

Prisma-generated files (`prisma/migrations/`) ARE committed.

### .env.example

Always maintain a `.env.example` file showing all environment variables the
project expects, with placeholder values. Never commit real `.env` files.

---

## Design Vocabulary

### Active state indicator

The canonical active-state indicator for entity rows across Tirion is
a small colored dot: `h-2 w-2 rounded-full bg-emerald-500` for active,
`bg-muted-foreground/30` for inactive. Established by Parts Grid; lives
in `components/ui/active-indicator.tsx` as `<ActiveIndicator active={bool} />`.

All configuration grids and entity lists must use this component when
displaying active status. Do not reinvent the treatment per surface.

### Create-via-Sheet pattern

Configuration surfaces that have an edit Sheet use the same Sheet for
create mode. Single Sheet component with a discriminated union prop
(`mode: 'create' | 'edit'`). Create mode: empty fields, "Create" footer
button, no audit log, no deactivate. On successful create, transition
the Sheet to edit mode for the new record. This pattern was established
on Parts Master Sheet and Users Sheet; adopt for future configuration
surfaces.

### Production vs Configuration vs Management (nav categorization)

**Configuration surfaces** define entities — Parts, BOM Editor, Routing
Templates, Vendors, Material Specs, Users, Processes, Procurement
Categories. They describe *what could happen*.

**Production surfaces** execute work using those definitions — the Phase
3+ execution lenses (Operations, Machining, Assembly, Distribution,
Purchasing, Receiving). They describe *what is happening*.

**Management surfaces** provide cross-cutting visibility and coordination
across projects, work orders, and batches — Project View (cross-project
BOM-organized WO grid), Operations Lens (to follow). They describe *how
it's going* at a planning and oversight level.

All current Rev 1 surfaces are Configuration, with Project View as the
first Management surface. Production Views populates as Phase 3+ lenses
land. Both Production and Management categories remain visible in the nav;
Management shows Project View now, Production uses a placeholder dropdown.

### Read-only state of an editable cell

When an editable cell is locked (terminal WO, step state disallows edit, purchase
complete, etc.), render it as: **muted text** (`text-muted-foreground`) + **hover
text stating why** (e.g. `title="Vendor locked — purchase complete"`). Never a lock
icon — too much visual weight for its value. Never a silent no-op click.

Established by: `PriorityEditCell` (terminal), `SubStatusEditCell` (non-editable
step state), `VendorEditCell` (purchase complete / no active purchase step).

### Radix/shadcn SelectItem values

**`<SelectItem>` must never use `value=""`** — Radix reserves the empty
string for "no selection" and throws a runtime error when it encounters an
item with that value.

Use a sentinel string instead, and map it to `null` at the state boundary:

```tsx
// ✗ Wrong — crashes at runtime
<SelectItem value="">Any State</SelectItem>

// ✓ Correct
<Select
  value={filter ?? "__any__"}
  onValueChange={(v) => setFilter(v === "__any__" ? null : v)}
>
  <SelectItem value="__any__">Any State</SelectItem>
  ...
</Select>
```

Established by: Project View (groupBy), Operations Lens prompt 2 (stateFilter,
projectFocus). Common sentinels: `"__any__"` (nullable enum), `"__none__"`
(nullable id).

---

## Patterns to Follow

### State transitions

All state transitions on Work Orders, Steps, Batches, Projects, and Blockers
follow this pattern:

1. Validation (can this transition happen from current state?)
2. Side effects (cascades, derived state updates)
3. Database write inside a transaction
4. AuditLog write in the same transaction
5. Return updated state

State machines belong in `/lib/state-machines`. They're pure functions of
(currentState, transition, context) → newState. They don't directly touch
the database; the calling code wraps them in transactions.

### AuditLog writes

Every state-changing action writes to AuditLog in the same transaction.
Never write to AuditLog separately — it must be transactional.

The action type comes from the AuditAction lookup table (see schema). To
add a new action type, INSERT a row in AuditAction first.

### Batch audit scoping rule

When an action is performed on a batch (e.g., set vendor override, set
sub-status), write **ONE** `ProductionBatch`-scoped AuditLog entry — not
one entry per member WO. The audit scope is the entity the action was
*performed on*, not where the storage effect lands.

Cascade writes to member WOs or their steps are a storage mechanic. They
are not audit-worthy and must not generate per-member AuditLog entries.

Standalone WO actions remain scoped to the WO or its step (no change).

This rule is established by `setVendorOverride` and `updateSubStatus` in
`lib/purchasing/service.ts`. `stageReceiveForWO` in `lib/receiving/service.ts`
follows it: a batch stage writes one `ProductionBatch`-scoped entry, with
per-member `stagedAt` stamps as storage only. Follow it for any future
batch-aware operation.

### Transactions

Use Prisma's `$transaction` for any multi-write operation. The compilation
of a Project, the cascade on Stock Fulfillment, the Release event — all
of these are single transactions.

If a transaction would write more than ~50 rows, consider whether batching
or chunking is appropriate. The user has a reasonable shop dataset; large
projects might generate hundreds of WOs.

### Validation

All API endpoints use Zod schemas for input validation. Schemas live in
`/lib/schemas` and are reused in:
- API endpoint validation
- Form validation on the frontend (via react-hook-form + Zod resolver)
- Type derivation for TypeScript

### Error handling

For the canonical HTTP status code list and the 400/422/409 semantics, see API Conventions ▸ HTTP Status Codes. All endpoints use the shared error envelope:

```typescript
{ error: { code: string, message: string, details?: unknown } }
```

### Database queries

Use Prisma's typed queries. Don't drop into raw SQL except where Prisma
genuinely can't express the query (rare).

For complex queries (cumulative demand calculations, derived states),
extract into named functions in `/lib/queries` so they're testable and reusable.

### Schema file integrity (`prisma/schema.prisma`)

`prisma/schema.prisma` is documentation as well as definition — the `//` and
`///` inline comments are load-bearing domain knowledge. Three rules protect them:

1. **Edit, never rewrite.** Change `prisma/schema.prisma` ONLY with targeted
   `Edit` operations scoped to the exact lines being changed. Never rewrite it
   with a full-file `Write`. A full-file Write reconstructs the file from memory
   and silently drops comments that weren't in the agent's context window.

2. **Never run `prisma db pull`.** Introspection overwrites the entire schema
   from the live database and discards all `//`/`///` doc comments. All schema
   changes in this repo go through `prisma migrate dev` (schema-first).

3. **Justify comment removal.** Removing or replacing an existing `//` or `///`
   comment requires stating the reason in the commit body. The pre-commit hook
   will block a commit that reduces the comment count without `SCHEMA_COMMENT_DROP_OK=1`.

---

## What Not To Do

- Don't add libraries without checking with the user
- Don't change database schema without a Prisma migration
- Don't bypass the AuditLog requirement for state changes
- Don't put business logic in route handlers or React components
- Don't use the `any` type without justification
- Don't add tests for trivial CRUD or UI components (per Rev 1 testing approach)
- Don't add E2E tests in Rev 1 (deferred to Rev 2)
- Don't silently deviate from the spec — flag and ask
- Don't refactor large parts of the codebase without explicit user direction
- Don't optimize prematurely — get it working first
- Don't write defensive code for impossible cases

---

## What To Do

- Read specs before implementing features
- Ask clarifying questions when the spec is ambiguous
- Write tests for business logic and transactions
- Add to TESTS_BACKLOG.md when deferring tests
- Add to DEVIATIONS.md when discoveries diverge from spec
- Update the spec (with user approval) when DEVIATIONS warrant it
- Use Conventional Commits with descriptive messages
- Cross-reference spec sections in code comments for non-obvious business logic
- Bias toward small, focused commits

---

## Hooks and Project Maintenance

This project uses a Claude Code hook system to automate project maintenance.
Hooks fire deterministically on every commit — they are not subject to
your judgment about whether they should run.

The hook system uses two dispatchers registered in `.claude/settings.json`:

- **`PreToolUse` / Bash → `pre_commit_dispatch.sh`** — gates every `git commit` before it runs. Fast-paths to exit 0 for all non-commit Bash commands.
- **`PostToolUse` / Bash → `dispatch.sh`** — runs the four maintenance scripts after every `git commit`.

Both dispatchers read stdin exactly once. **Never add a second entry under the same event + matcher** — two entries each call `cat` on stdin and only the first receives the payload; the second sees empty input and silently never fires. (Full rationale in each dispatcher's header comment.)

**Adding new gates or post-commit hooks:** new pre-commit gates go inside `pre_commit_dispatch.sh` as additional functions; new post-commit maintenance scripts go inside `dispatch.sh`. Never add a new settings entry for either event.

**Pre-commit gates (`.claude/hooks/pre_commit_dispatch.sh`):**

Two gates run before every `git commit`:

1. **Deviation-stub closure** — scans `DEVIATIONS.md` for open stubs (`**Status:** Captured (rationale TBD)`).
   - Open stubs on a normal commit: non-blocking warning only (lists stub titles, exit 0).
   - Open stubs on a phase-close commit (`Phase-Close: <N>` trailer present): **blocked** (exit 2) — fill the stubs first.

2. **Phase-close receipt** — active only when a `Phase-Close: <N>` trailer is present.
   - Checks `PHASE_CHECKS.md` for a PASS line matching phase N.
   - No PASS line found: **blocked** (exit 2).
   - PASS line present: gate passes.

**Phase-close protocol (work-time procedure):**

To close a phase:
1. Run the downstream-state assertion (Playwright / DB query on real data per SOP §3.3).
2. Write the PASS line to repo-root `PHASE_CHECKS.md`:
   `Phase <N>: <downstream condition verified>. PASS — <YYYY-MM-DD>.`
3. Commit that update as a standalone `chore:` commit.
4. Then make the phase-close commit with a `Phase-Close: <N>` trailer in the message body.

The pre-commit gate blocks the close commit if the PASS line is absent or any deviation stubs are still open.

**Sandbox restriction on `.claude/**` write paths:** allow-rules in `.claude/settings.json` do NOT override the Claude Code sandbox restriction on `.claude/**` paths. A sub-agent cannot write into `.claude/**` even with an explicit allow-rule in settings. Work around this by having the sub-agent write to a repo-root intermediate file and letting the hook shell script (which runs outside the sandbox) do the final move.

**The four maintenance scripts, all in `.claude/hooks/`:**

1. **`update_manifest.sh`** — regenerates `project_manifest.md` after every
   commit. The manifest is a map of every meaningful file, function, API
   endpoint, and database query in the project. Use it to find code instead
   of scanning the whole repository. Do not edit the manifest manually; the
   hook overwrites it on the next commit.

2. **`update_tracker.sh`** — regenerates `project_tracker.md` after every
   commit. Shows what's been built versus what's still in spec. Reference
   this to understand build progress and identify what to work on next.

3. **`update_deviations.sh`** — appends a structured entry to `DEVIATIONS.md`
   when the commit message contains both of the following footer tags:
   - `Deviates-From: <spec reference>` (e.g., `Deviates-From: spec/schema.md`)
   - `Deviation-Summary: <short description, under 95 characters>`
   Both tags are required, case-sensitive, and must be at the start of their
   respective lines. If either is absent, the hook does nothing. The phase is
   auto-detected from `project_tracker.md`, and the commit hash is
   auto-populated from the triggering commit — the resulting stub is then
   filled in by hand with the substantive analysis.

   **When to include the footers:** any commit that changes the spec corpus
   or involves a deviation from spec should include both footer lines. When
   the footers are present, the hook auto-appends a structured stub to
   `DEVIATIONS.md` with the commit hash already filled in. When the footers
   are absent, the hook does nothing — if a deviation occurs but the footer
   is missing, the entry must be hand-authored and the commit hash
   backfilled afterward.

   **For consultant-drafted prompts:** when drafting a commit message in a
   Claude Code prompt, include the `Deviates-From:` and `Deviation-Summary:`
   footers whenever the change involves spec drift, a gap, or a contradiction
   discovery. This ensures the deviation stub is created automatically with
   the correct commit hash, rather than requiring manual backfill.

4. **`run_review.sh`** — spawns a Claude Code sub-agent to review the
   just-committed changes for spec compliance, code quality, and adherence
   to this file's principles. Because sub-agents cannot write into `.claude/**`
   directly (see sandbox restriction above), the sub-agent writes its verdict to
   `.review-pending.md` at the repo root. The hook shell script (running outside
   the sandbox) then appends `.review-pending.md` to `.claude/reviews/log.md`
   and removes the pending file. Reviews **do persist** via this relay.
   Reviewer health is written to `.claude/reviews/reviewer-status.md`
   (overwritten each run — always shows the latest OK/FAIL state with timestamp
   and commit hash). Both `.claude/reviews/` files are gitignored and local-only.

**Report-back routine (SOP §2.4 alignment):**

The self-review sub-agent fires post-commit as a slow fire-and-forget
process. A given cycle's review may not exist when the coding agent first
reports back. The sweep is therefore a catch-up, not a real-time read. On
each report-back the coding agent must:

1. Read `.claude/reviews/reviewer-status.md` — one line, immediately tells
   you whether the reviewer is alive. Report its status (OK or FAIL + the
   commit hash and timestamp shown there).
2. Read any **new** entries in `.claude/reviews/log.md` since the last
   surfaced review (scan from the bottom; entries are append-only).
3. Surface in the report:
   - The verdict(s) of any newly-completed reviews.
   - Any Concerns tagged `[Medium]` or `[High]`, quoted verbatim.
   - Reviewer health: OK or FAIL.

If `reviewer-status.md` is missing or shows FAIL, flag it explicitly — a
silent dead reviewer is a process defect, not a clean build. Do not skip
this sweep or defer it to "when I remember"; it is part of every report-back.

**The commit-routing rule:**

All commits during Rev 1 development must go through Claude Code's commit
workflow. Direct terminal commits via `git commit` bypass `PostToolUse`
hooks entirely — none of the four maintenance scripts will fire. The rule
is documented in detail in `docs/adr/ADR-012-commits-via-claude-code.md`,
including the recovery procedure if a direct commit is unavoidable
(manual run of `update_manifest.sh` and `update_tracker.sh`, with a note
in the commit message that automated hooks did not fire).

**Stage and commit in separate tool calls:**

Never combine staging and committing in a single Bash tool call (e.g. `git add FILE && git commit`). `PreToolUse` hooks fire before the command runs, so a combined call means the hooks see the index without the files being staged in that same call — BOM, schema-comment, and deviation gates all miss those files. Stage in one Bash call, then commit in a separate Bash call. A `gate_combined_stage_commit` pre-commit gate enforces this and blocks any command that contains both a staging op (`git add`/`git rm`/`git mv`) and `git commit`.

**Disabling a hook locally:**

If a hook is producing problems during a specific phase of work, it can be
temporarily disabled via `.claude/settings.local.json` (your personal
override, not committed). Do not modify `.claude/settings.json` to disable
hooks — that affects the project for everyone and breaks the discipline
the hook system establishes.

If you (Claude Code) need to make a project-level change that conflicts
with how the hooks operate, raise it explicitly with the developer rather
than working around the hook.

**Prompt capture and checklist gate:**

A `UserPromptSubmit` hook (`capture_prompt.sh`) fires on every prompt
submission. When the prompt has a line that **begins** with
`bash scripts/merge-branch.sh start` (leading whitespace allowed), the hook
writes two files to `.git/`:

- `.git/PROMPT.md` — the full prompt verbatim
- `.git/PROMPT_CHECKLIST.md` — the CHECKLIST block extracted from the prompt

A `SessionStart` hook (`reinject_prompt.sh`, matcher: `compact|resume`) fires
after context compaction or session resume. It prints `.git/PROMPT.md` and
`.git/PROMPT_CHECKLIST.md` to stdout, which Claude Code injects into context
automatically.

**Checklist rules (Claude must follow these):**

1. **Never edit `.git/PROMPT_CHECKLIST.md`.** Claude Code does not tick
   checklist items. When all work is complete, report evidence per checklist
   item — what was done, where, test names, red/green output where applicable —
   then **stop before `prep`**. The owner ticks the checklist after reviewing
   the evidence, then instructs "run prep + finish".

2. **Re-read `.git/PROMPT.md` before writing the report and after any
   compaction.** If the file is missing, say so explicitly and ask the
   developer to restore it from `.git/prompt-archive/`.

3. **Reviewer findings are reported as `R<n>` items in the evidence report.**
   They are not written to the checklist file. The `<n>` counter starts at 1
   and increments per branch.

4. **Run the full integration test suite before reporting any test-related
   checklist item as complete.** `npm test` with `TIRION_TEST_DB=1` (the full
   suite, not just unit tests).

5. **Report format.** Every report lists each checklist item by number with
   its evidence inline (what was done, where, test output). The existing
   8-section report (commit hashes, files touched, source material, grounding,
   flags, invariants, STOP triggers, re-attach list) follows immediately after.

`merge-branch.sh prep` refuses if `.git/PROMPT_CHECKLIST.md` is missing
or contains any `- [ ]` line. `merge-branch.sh finish` archives both files
to `.git/prompt-archive/<branch>-<date>/` and removes the active copies.

---

## Local Development

### Setup

```bash
# Install dependencies
npm install

# Run Prisma migrations (against the dev Neon branch — DIRECT_URL in .env)
npx prisma migrate dev

# Generate Prisma client
npx prisma generate

# Seed the database (if seed script exists)
npx prisma db seed

# Start the dev server
npm run dev
```

### Dev server and build rules

**Never start a dev server or run `next build` against `.next` — the owner's
dev server owns that directory. To view a running page, use the owner's already-
running server.** Verification builds use `NEXT_DIST_DIR=.next-verify`; `prep`
does this automatically. Never run a local build that would collide with the dev
server's `.next` output directory.

### Environment variables

- `DATABASE_URL` — Neon pooler connection string for runtime queries
- `DIRECT_URL` — Neon direct connection string for Prisma CLI (migrations, studio)
- Three Neon branches: `dev` (`.env`), `test` (`.env.test`), `main` (Vercel secrets — prod)
- See `.env.example` for required variables; never commit real `.env` files

### Running tests

```bash
# All tests
npm test

# Watch mode
npm run test:watch

# Coverage
npm run test:coverage
```

### Integration tests (real DB)

Integration tests live in `tests/integration/` and require a live Neon test branch.
`npm test` is safe in all environments — the safety guard throws if `TIRION_TEST_DB`
is not set, so `describe.skipIf(!process.env.TIRION_TEST_DB)` skips the suite before
any DB call is made.

**Safety guard (fail-closed):** `tests/integration/_harness/guard.ts` THROWS unless BOTH:
1. `TIRION_TEST_DB === "1"` — explicit opt-in required
2. `DATABASE_URL` hostname === `TEST_DB_HOST` — prevents running against dev or prod

The guard never returns early on a missing flag; `describe.skipIf` handles runtime
skipping independently.

**Before running integration tests for the first time (or after any migration):**

```bash
npm run test:db:prepare   # migrate deploy + db seed against .env.test
```

Run `test:db:prepare` after every migration that lands on dev, and when setting up
a fresh test branch. The `--test-db-migrated` flag in `merge-branch.sh prep` is
confirmation that this has been done for the current branch.

**To run integration tests:**

```bash
npm test   # .env.test loads automatically; TIRION_TEST_DB=1 is in .env.test
```

**Never run the suite concurrently with prep.** `merge-branch.sh prep` runs
`npm test` internally. Running a second `npm test` at the same time races on
the shared Neon test branch: `resetDb()` deletions from one run violate FK
constraints in the other's setup (FINDINGS_LOG: root cause of the flaky FK
failures during the ws3-cancel prep run). The globalSetup file lock
(`tests/integration/_harness/global-setup.ts`) makes a concurrent second run
fail fast with "Test DB in use by another run" instead of silently corrupting
fixtures. (Originally designed as a PostgreSQL advisory lock, but changed to a
PID file lock because Neon's pooler operates in transaction mode and leaks
session-level advisory locks.)

**Fixture builders (`tests/integration/_harness/fixtures.ts`):**
- `createRoutingTemplate(processCodes[])` — template + steps
- `createPart({ partType, processCodes? })` — creates template if processCodes given
- `createProject(adminUserId)` — Active project
- `createWorkOrder({ part, project, quantity, status, parentWoId?, batchId?, stepStates? })` — WO + steps; first step Ready by default when status=Open
- `createAssemblyWithChildren({ adminUserId, project, childCount, childStatus? })` — Assembly WO + children
- `createBatch(members[])` — creates ProductionBatch and links members

All builders use a per-call counter for unique names, so multiple calls per test never collide.

**When to write integration vs mock tests:**
- **Integration (real DB):** state-machine correctness that depends on FK semantics, ordering
  guarantees, or multi-table cascade behavior (e.g., `confirmDraft` batchId-before-Open ordering,
  `startWeld` batch fan-out). Import `resetDb`, `prisma` from `./_harness`; call `resetDb()` in
  `beforeEach`; wrap suites with `describe.skipIf(!process.env.TIRION_TEST_DB)`.
- **Unit / mock:** pure functions, schema validation, state-machine logic that does not require
  actual FK resolution.

### Keeping the test Neon branch current

**Background (ADR-011):** Three Neon branches isolate environments:
`main` (prod) · `dev` (feature work, Prisma CLI target) · `test` (Vitest only, `.env.test`).
Migrations are developed on `dev` via `migrate dev` and deployed to `main` via `migrate deploy`.
Nothing automatically propagates them to the `test` branch.

**How drift happens:** Every time a migration lands on `dev` and is not applied to `test`, the
test branch falls one migration behind. Left unattended, the test DB schema diverges from the
Prisma client — ORM queries that touch new columns fail with P2022 (`ColumnNotFound`).
`prisma migrate status` will not catch this because it reads `DIRECT_URL` from `.env` (the dev
branch); the test branch is never queried by the CLI.

**Rule: apply migrations to the test branch after every migration that lands on dev.**

The command to run (replace `<test-direct-url>` with the direct, non-pooler URL from `.env.test`
with `-pooler` removed from the host):

```bash
DIRECT_URL=<test-direct-url> npx prisma migrate deploy
```

**Tradeoff — lighter alternative:** If the only test hitting the DB is `sanity.test.ts` and it
only needs connectivity (`SELECT 1`), not a schema-current ORM call, the Part-table test could be
narrowed to a raw query (`$queryRaw`) that does not reference any mapped model. That would make the
sanity test immune to future migration drift. The current test uses `prisma.part.findMany()`, which
hits all scalars and will re-fail on the next missed migration. Decide which approach fits the
maintenance budget — current test restored and test branch current for now.

### Playwright screenshots

When using the Playwright MCP tools to verify mockups, save all screenshots to
`.playwright-screenshots/` at the repo root — never to the repo root directly.
The directory is gitignored and will not appear in `git status`.

Use explicit paths in `browser_take_screenshot` calls:

```
.playwright-screenshots/after-feature-name.png
```

The directory already exists. Do not save screenshots to the project root,
`/tmp`, or any other location.

---

## Spec Reference Map

When working on a feature, here's where to find the spec:

| Feature | Primary spec |
|---------|--------------|
| Parts management | `spec/parts_master_spec.md` |
| Routing templates | `spec/routing_template_editor_spec.md` |
| BOM editing | `spec/bom_editor_spec.md` |
| Project creation, drafts, metadata | `spec/project_creation_view_spec.md` |
| Stock fulfillment | `spec/stock_fulfillment_view_spec.md` |
| Batching | `spec/batching_lens_spec.md` |
| Project view (BOM-organized management) | `spec/project_view_spec.md` |
| Operations view | `spec/operations_lens_spec.md` |
| Machining lens | `spec/machining_lens_spec.md` |
| Assembly lens | `spec/assembly_lens_spec.md` |
| Distribution lens | `spec/distribution_lens_spec.md` |
| Purchasing lens | `spec/purchasing_lens_spec.md` |
| Receiving lens | `spec/receiving_lens_spec.md` |
| Blocker workflows | `spec/blocker_spec.md` |
| Foundational rules | `spec/system_intent_and_rules.md` |
| Domain vocabulary | `spec/terminology_lock.md` |
| State transitions | `spec/state_model.md` |
| Database schema | `spec/schema.md` |
| Open questions tracker | `spec/open-questions.md` |

---

## Build Phase Awareness

This codebase is being built in phases per `BUILD_ROADMAP.md`. Don't build
features ahead of their phase unless explicitly directed. Earlier phases
establish patterns that later phases follow.

If you're in Phase N, you should generally only be touching files relevant
to Phase N or earlier. If you find yourself needing to modify Phase N+1
code, ask first.
