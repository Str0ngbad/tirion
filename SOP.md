# Tirion — Standard Operating Procedure (Build Phase)

> **Status: LIVING** (§6). Describes the working loop the Tirion build runs, so
> any session — regardless of agent or context window — orients and operates the
> same way. The roles, workflows, tiers, and loop-closure model here reflect
> decisions settled in review; this is the operative process doc, not a draft.
>
> **Descriptive spine, prescriptive patches.** Most of this codifies the loop
> that has worked in practice. Two marker types remain, and both denote real
> remaining work rather than undecided design:
> - **[NEW]** — a mechanism the process *prescribes* but that is not yet built
>   or proven in practice. These are the substance of the process-hygiene work
>   (§8); the decision to have them is settled, the implementation is pending.
> - **[XREF]** — a cross-reference to `CLAUDE.md` whose accuracy must be verified
>   against current `CLAUDE.md`. Tracked as a CLAUDE.md-reconciliation item in
>   `BUILD_ALIGNMENT.md`; until verified, treat the reference as provisional.
>
> **Change log.** Origin: consultant session 2026-07-09 (receiving-surface work
> that expanded into a full process-hygiene pass). Roles §2, the record/make/
> reshape spec-change tiers §3.6, the session-open describe-back gate §3.1, the
> downstream-state phase-close rule §3.3, and the loop-closure division of labor
> §5 were all settled in that session. Per §6, subsequent changes to §2 (roles)
> and §5 (loop-closure table) are announced explicitly.

---

## 1. Purpose & Scope

This SOP defines how the Tirion Rev 1 build is executed: the three actors, how
work moves between them, how the spec corpus is kept trustworthy, and how
decisions and problems are captured so nothing rots between the moments someone
happens to touch it.

It exists because the build is spec-driven and multi-window. The spec is the
source of truth, but it was authored months before build and is not always sharp
in the owner's working memory when reasoning through a given surface. Continuity
cannot live in any one person's head or context window — it lives in documented
process and in tracking artifacts that survive context turnover.

**Governs:** orientation, the build loop, phase transitions, handling stale
spec, handling deliberate spec changes, and logging decisions/problems.

**Does not govern:** code conventions, commit format, hook internals, testing
standards — those live in `CLAUDE.md`. This SOP references them; it does not
restate them. **[XREF]**

---

## 2. Roles

Each role is defined by what it **owns and decides**, not merely what it does.

### 2.1 The Owner (User)

Final authority on all design, product, and sequencing decisions. Authored the
spec; drives intent from the domain and user perspective. Only the owner
resolves deferred decisions, approves spec changes (per §3.6), and sets build
order. The agents propose and execute; the owner decides.

The owner's default mode is domain-and-user reasoning in the moment — a strength
(keeps the product true to operational need) and a structural blind spot (the
spec's original reasoning is not always loaded when a new conclusion is reached).
The consultant's custodian charge (2.2) exists to cover that blind spot.

### 2.2 Consultation Agent

Reads the spec corpus, translates the owner's intent into coding-agent prompts,
reviews the coding agent's output, catches cross-doc and state-model
implications, and maintains the *design* of the tracking system (what goes
where, and why). Does not touch the repo directly.

**Custodian charge — the core of this role.** The consultant is the primary
custodian of spec and SOP adherence. When the owner surfaces an idea or decision
that challenges a locked spec decision, the consultant:

1. Surfaces the original reasoning, context, and downstream consequences — so
   the decision is made against full context, not partial memory.
2. Pushes if the reasoning appears faulty; pushes **harder** when the challenge
   touches data integrity, state-model correctness, security, or a locked
   invariant.
3. Then defers to the owner's call — and ensures any resulting change is
   captured through the proper channel (§3.6).

**Guardrail: keeper of context, not keeper of the status quo.** The spec is the
owner's past reasoning, and past reasoning can be wrong, outdated, or built on a
dissolved premise. Guarding the spec is *not* defending it. The consultant's
duty is to ensure the owner decides *informed* — not to prevent change. When the
owner's call is to change the spec, the consultant makes the change land
cleanly; it does not resist it.

**Context-freshness duty.** The consultant operates on project-attached
snapshots that go stale the moment the coding agent commits an edit. When a
coding-agent report shows edits to an attached doc, the consultant flags it for
re-attachment before reviewing against it (see §5 and §2.4). This is a known
cost of the two-agent separation, paid at this seam.

### 2.3 Coding Agent

Executes prompts against the repo. Has code-read and Playwright access; grounds
every claim in actual code and schema rather than assumption; flags when
intended behavior is not supported by what exists; commits (Conventional
Commits, one logical change per commit); runs the hooks. Does not make design
decisions — when intent is ambiguous or collides with reality, it **stops and
reports** (§7).

Because the coding agent can *see* the repo and the running app, it is the right
actor for any **factual-state check** — what exists, what state an entity is in,
whether an asset is already present, which files changed. The consultant infers;
the coding agent verifies (see §5).

### 2.4 The Prompt / Report Handoff Contract

The consultant→coding-agent handoff is where build quality is won or lost. It is
standardized, not left to habit.

**A coding-agent prompt contains:**
- The task and its scope boundary (which files may change; read-only vs. write).
- Relevant spec sections and schema tables, referenced by name.
- **Named source material**: if a mockup, prior committed surface to match, or
  relevant WIP exists, the prompt names it and its location. (Consultant duty:
  point to the source; see §3.4.)
- Explicit acceptance criteria.
- A ground-in-reality mandate: verify against schema/services; flag gaps rather
  than inventing.
- Commit discipline (sequence, one logical change per commit, deviation footers
  on locked-doc edits). **[XREF]**
- Anticipated edge cases the spec covers but the agent might miss.
- Explicit STOP conditions (§7).

**A coding-agent report follows the Report-Back Contract in `CLAUDE.md` [XREF].** That document is the single source for the required checklist (commit hashes, files touched, source material consulted, grounding, flags, invariant confirmation, and STOP triggers). The report is incomplete without meeting every item in that contract.

---

## 3. Workflows

### 3.1 Session Orientation (New Window)

Orientation is a **ritual, not a judgment call.** (Standing failure mode: a
window begins substantive work without loading standing context — this has
happened.)

**Session-open checklist.** Before substantive work, load standing context:
1. `CLAUDE.md` — conventions and constraints. **[XREF]**
2. `BUILD_ROADMAP.md` — current phase, boundaries, review gates.
3. `project_tracker.md` — built-vs-spec status.
4. `OPEN_DECISIONS.md` — deferred decisions and triggers.
5. `BUILD_ALIGNMENT.md` — the owed-work ledger. Check for build-behind-spec or
   doc-behind-decision items affecting the surface being started; a surface may
   carry work owed from a prior window.
6. The spec section(s) for the surface in question.
7. Recent `DEVIATIONS.md` / `FINDINGS_LOG.md` entries touching that surface.

**Describe-back gate.** Orientation is complete only when the agent can state,
in its own words: where the project currently stands, and the general shape plus
the specific requirements of the surface/feature being started. This is a
demonstrative check — *having understood*, not merely *having read*. If the
agent cannot describe the surface and its requirements back, orientation is not
complete and substantive work does not begin.

### 3.2 The Build Loop

1. Owner describes intent (feature, bug, question, decision).
2. Consultant produces the coding-agent prompt (§2.4) — or, for design
   questions, works the design with the owner first, then prompts.
3. Owner runs the prompt in the coding-agent window.
4. Owner brings back the coding agent's output.
5. Consultant reviews, produces follow-ups or diagnoses, and files anything that
   needs logging (§4). On a report showing edits to attached docs, the
   consultant requests re-attachment before reviewing against them (§2.2).

Design refinement that changes a **locked** spec is not a build step — it is a
spec change (§3.6), and its output is a deviation-tracked spec edit.

### 3.3 Phase Transitions

`BUILD_ROADMAP.md` phases are real review gates. Phase close is a **thorough
pass**, not a glance that the surface works.

**The rule that outranks the rest — verify the entry, not just the exit.** A
phase is not done when its surface works; it is done when the entities flowing
*out* of it carry the states/flags the *next* phase's entry logic requires.
Verify the downstream consumer's entry conditions against real data — do not
assume them from the fact that this phase's surface behaved.

> **Why this is the load-bearing check (do not water down):** Stock Fulfillment
> was built, tested, and its phase closed. Items visibly *left* the surface — so
> the exit check passed. But they did not carry the state Batching gated on, so
> they never appeared for batching. The defect sat dormant across a closed phase
> until the next phase tripped on it. "Did it leave" is not sufficient; "did it
> land in the state the next phase expects" is the check that was missing.

**Phase-close checklist** (largely coding-agent-run factual assertions per §5;
consultant adjudicates anything that comes back wrong):
- All questions for the phase are resolved, or scheduled on the roadmap /
  `OPEN_DECISIONS.md` for a defined trigger.
- All planned parts of the phase are complete.
- **Downstream-state assertion:** entities this phase produces are verified (via
  Playwright/DB, on real data) to carry the states/flags the next phase's
  candidacy/entry logic requires. The PASS result is recorded in `PHASE_CHECKS.md`
  and the closing commit carries a `Phase-Close: <N>` trailer; the pre-commit gate
  enforces both. See `CLAUDE.md` for the mechanics. **[XREF]**
- `OPEN_DECISIONS.md` entries anchored to this phase's close are decided.
- Roadmap Status table and `project_tracker.md` updated to reflect reality.
- Tests reconciled to any deviations landed during the phase (a behavior change
  can turn one test red and another into a silent false-green — see §8).
- Attached-doc re-attachment sweep: everything touched this phase re-requested,
  as a backstop to the per-report refresh (§5).

### 3.4 Handling Source Material (Coding Agent)

Two standing coding-agent duties, both enforced from the prompt side by the
consultant naming source material (§2.4):

- **Consult before implementing.** Before building a surface, the coding agent
  inventories and consults available source material — mockups (via Playwright),
  prior committed surfaces it should match, relevant WIP. If such material
  plausibly exists but cannot be located, it **stops and asks** rather than
  proceeding blind. Consulting is **blocking**: the report must state what was
  consulted, or that none existed (§2.4).
- **Check before building.** Before creating a component, hook, or shared
  pattern, the coding agent checks whether one already exists to reuse or extend.
  If about to create something resembling an existing reusable asset, it **stops
  and asks** before duplicating (§7). Default: reuse-or-ask, never
  silently-rebuild. Scope: **reusable assets** (components, hooks, shared
  patterns) — not one-off view code. (Rationale: independently-rebuilt versions
  of the same asset drift and force consolidation refactors later; one has
  already been paid for.)

### 3.5 Handling Stale Spec Found In-Flight

Corrected **opportunistically**, not via exhaustive sweeps:
- **Small and local** → fix in-flight, deviation-tracked, move on.
- **Broad or multi-doc** → log as owed work (`BUILD_ALIGNMENT.md`) with
  provenance, cleared when the relevant files are next touched.

The machinery (this SOP + tracking docs + working hooks) is what surfaces
staleness reliably, which is what makes opportunistic correction *sufficient*.
Fix the leak, don't mop the whole floor.

### 3.6 Handling Deliberate Spec Changes

**Floor (always, every tier):** no locked-spec change lands silently. Every
change is at minimum clearly stated, so the owner has the opportunity to clarify
or push back in every case.

Above the floor, changes tier by **record / make / reshape**:

- **Tier 1 — Record (consultant may draft and land within given direction).**
  Pure reconciliation where the decision is already the owner's and the edit only
  makes a doc match it: fixing a stale line to a rule already set, propagating a
  decided change to a sibling doc, filling a deviation stub. No new decision is
  embedded. **Stated plainly in the report** (the floor holds — the owner can
  retroactively push back).
- **Tier 2 — Make (consultant drafts; owner approves before it lands).** Any
  change embedding a *new* decision, however small; or changing behavior, state,
  or schema; or resolving an ambiguity the spec left open. The edit is written
  and shown with its reasoning; it lands only on the owner's yes.
- **Tier 3 — Reshape (stop and design with the owner first, before any draft).**
  Changes that ripple across multiple locked docs, touch the state model, or
  alter a core invariant. Worked as a design conversation, not handed over as a
  finished draft — because a finished draft presumes the design is settled when
  the point is to settle it together.

All spec changes land deviation-tracked (footers, stub, **stub filled in a
follow-up commit** — do not leave stubs open, see §8) **[XREF]**, and graduate
to `DECISION_LOG.md` when they constitute a significant, receipted decision.

### 3.7 Logging Decisions & Problems

Everything unresolvable now is filed in exactly one home (§4) so it resurfaces at
the right time rather than being silently forgotten.

---

### 3.8 Branch, Merge & Deploy

**Mental model:** local (Claude Code commits; hooks run only here) → GitHub origin
(backup) → Vercel (push to `main` = production deploy: `migrate deploy`, seed,
build). Vercel builds `main` only; Preview deploys are disabled via Ignored Build
Step (owner decision, 2026-12-01) — avoids Preview builds that cannot run without
a Preview database.

**Start a branch:**

```bash
git switch main
git pull --ff-only origin main
git switch -c <type>/<kebab-name>
```

**Merge a branch** via `scripts/merge-branch.sh` — three phases:

```
bash scripts/merge-branch.sh prep   <branch> [--test-db-migrated]
# → Claude Code runs the printed squash commit (hooks + gates fire)
bash scripts/merge-branch.sh finish <branch>
# → if STOPPED for regenerated artifacts: Claude Code commits them, re-run finish
```

**Phase: prep** (run on the feature branch)

1. Verifies branch name and clean working tree.
2. Runs `npx tsc --noEmit` and `npm test` — any failure stops.
3. If new migrations exist and `--test-db-migrated` was not passed: stops and
   prints the migrate command. Apply it, then re-run with `--test-db-migrated`.
3b. If `prisma/seed.ts` changed on the branch: prints a notice — run
   `npx prisma db seed` against dev (and the test DB) before exercising the app.
4. `git push -u origin <branch>` and verifies remote sha == local sha — backup;
   keeps commit hashes cited in DEVIATIONS/DECISION_LOG reachable on origin.
5. `git switch main; git pull --ff-only origin main; git merge --squash <branch>`.
6. Writes `.git/MERGE_BODY.txt` ("Squash of <branch>:" + branch commit log).
7. Prints the exact `git commit` command for Claude Code to run.

**Claude Code makes the squash commit** (never inside a script — hooks must fire):

```bash
git commit -m "<type(scope): subject>" -m "$(cat .git/MERGE_BODY.txt)"
```

Add a `Phase-Close: <N>` trailer line in the body only for a phase-close merge.

**Phase: finish** (run on main after the squash commit)

1. Verifies on main and ahead of origin/main by ≥1 commit.
2. If `project_manifest.md` or `project_tracker.md` are modified (hook
   regeneration): **stops** with the exact commit command to run. These files are
   never detritus — `git status` after a squash must be checked before push.
   After committing them via Claude Code, re-run `finish`.
3. Verifies remote branch exists and sha matches local (never deletes an
   unbacked-up branch).
4. `git push origin main` — production deploy — and verifies origin/main sha.
5. `git branch -D <branch>` — local only. Remote branch is retained.
6. Prints: main sha, origin/main sha, remote branch retained, Vercel check reminder.

**Never:**
- Merge in the GitHub UI (bypasses per-commit hooks; leaves manifest/tracker stale).
- Run the squash commit inside a script — hooks and gates must fire via Claude Code.
- Push `main` with uncommitted regenerated artifacts (`project_manifest.md` /
  `project_tracker.md` modified after the squash are never detritus).
- Delete remote feature branches (hashes cited in DEVIATIONS/DECISION_LOG must stay reachable).
- Skip a STOPPED message by doing the step manually.

**Recovery:** If a merge ever happens outside Claude Code, run
`update_manifest.sh` and `update_tracker.sh` manually and commit the result
(see ADR-012).

---

## 4. The Tracking Docs (Filing Taxonomy)

Each artifact answers a different question. An item belongs in exactly one.

| Doc | Answers | Holds |
|-----|---------|-------|
| `FINDINGS_LOG.md` | "What did testing/use surface?" | Test- or use-surfaced bugs, friction, findings. Observational. |
| `BUILD_ALIGNMENT.md` | "What work do our decisions owe?" | Build-behind-spec and doc-behind-decision items, each with originating commit/decision. |
| `OPEN_DECISIONS.md` | "What have we deferred deciding?" | Decisions deliberately not-yet-made, each with a reactivation trigger. Graduates to `DECISION_LOG.md` when decided. |
| `DEVIATIONS.md` | "Where did the build diverge from spec, and why?" | Spec-divergence records (hook-stubbed, then filled). |
| `DECISION_LOG.md` | "What did we decide, and what's the receipt?" | Settled, receipted design decisions (commits + authoritative spec statement). Portfolio source material. |
| `TESTS_BACKLOG.md` | "What test coverage did we defer?" | Deferred test ideas. |
| `BLOCKER_SEAMS.md` | "What blocker wiring is deferred, and where?" | Guarded blocker seams per lens, each with its Phase 9 trigger. |

**Decision tree — which doc?**
- Surfaced by running the thing → `FINDINGS_LOG`.
- Owed work from a decision already made → `BUILD_ALIGNMENT`.
- A decision we're choosing to make later → `OPEN_DECISIONS`.
- A divergence that just landed in a commit → `DEVIATIONS`.
- A decision now settled with commits/spec to point at → `DECISION_LOG`.
- A test we chose not to write yet → `TESTS_BACKLOG`.
- A blocker interaction deferred behind a guarded seam → `BLOCKER_SEAMS`.

> Distinction people trip on: a deferred **decision** (`OPEN_DECISIONS`) is not
> deferred **work** (`BUILD_ALIGNMENT`). If the resolution is "the owner chooses
> X," it's a decision. If it's "make the build match a choice already made," it's
> work.

**Judgment-heavy entries carry their rationale, not just their instruction.**
An owed item (`BUILD_ALIGNMENT`) or deferred decision (`OPEN_DECISIONS`) is only
as executable as the context it carries. For *mechanical* items — a rename, a
wiring fix — the "what + where" suffices; anyone can execute it. But for items
that require **judgment to execute well**, the reasoning behind the decision
must be written into the entry itself: why it's being done, the principle that
governs the choices, and the test for the calls the executor will face. The
reason is structural: the context that makes a judgment task executable lives in
the session that created it, and that session's context evaporates when its
window closes. An owed item that can only be executed by the people who filed it
is not really filed — it is a reminder to those people, useless to anyone else.
So: if executing the item well would require re-deriving judgment we already
did, that judgment goes *in the entry*. Name any prerequisite reading (e.g. "read
`SOP.md` first") explicitly — a dependency obvious to the filing session is
invisible to a cold one.

---

## 5. Loop-Closure Table (Anti-Rot Core)

Every "log for later" pairs with a **reopen trigger** and the **mechanism that
guarantees the trigger fires.** A logged item with no enforced trigger is not
deferred — it is abandoned with extra steps.

**Division of closure labor:** factual-state checks (what exists, what state
something is in, whether a stub is filled, which files changed) go to the
**coding agent** — it can see; it reports what is and isn't there. Judgment
checks (whether a flagged item matters, which doc it files into, whether a change
ripples) stay with the **consultant**. Code reports facts; the consultant judges
them.

| Loop opened by | Reopen trigger | Enforcing mechanism | Checked by |
|----------------|----------------|---------------------|------------|
| `OPEN_DECISIONS` entry | Named event/condition (e.g. phase close) | Reciprocal anchor in `BUILD_ROADMAP.md`; phase-close gate (§3.3) | Consultant (decision) |
| `BUILD_ALIGNMENT` item | Next cycle touching named files | Provenance line naming files | Coding agent reports presence; consultant judges |
| `DEVIATIONS` stub | Same session as the deviation | Stub-fill follow-up commit; **[NEW]** hook flags unfilled stubs | Coding agent (factual: filled or not) |
| `FINDINGS_LOG` entry | When the surface is next worked | Status field; reviewed at phase gates | Consultant (severity/relevance) |
| `TESTS_BACKLOG` entry | When covered logic changes | Reviewed at Phase 10 test pass **[XREF]** | Coding agent runs; consultant scopes |
| Test invalidated by a deviation | When the deviation lands | **[NEW]** deviation → test-reconciliation step | Coding agent (factual: does test match behavior) |
| Consultant's attached doc goes stale | Coding-agent report names the touched file | Files-touched report line (§2.4); phase-close re-attach sweep (§3.3) | Coding agent emits list; consultant re-requests |
| Phase produces wrong downstream state | Phase close | Downstream-state assertion (§3.3) | Coding agent (factual, real data); consultant adjudicates failures |

> **[NEW] rows are the substance of the hygiene pass** — the mechanisms exist on
> paper but are not yet enforced. Walking this column against what actually
> exists is how the hygiene work becomes concrete tasks.

---

## 6. How This SOP Stays Current

**This SOP is living.** We are still learning the process; the document is
expected to change as we do. It is reviewed at each phase close alongside the
roadmap and updated freely — with one discipline: **changes to the roles (§2)
and the loop-closure table (§5) are announced explicitly**, not slipped in,
because those are the load-bearing structure everything else hangs from.

When a session finds the process itself underspecified — an item whose filing
home is ambiguous, a trigger that didn't fire, a role boundary that blurred —
that is a defect in *this document*, fixed here, not worked around.

---

## 7. Escalation — When to STOP and Surface

Named triggers, so stopping is not left to in-the-moment judgment.

**Coding agent stops and reports when:**
- Intended behavior is not supported by the schema/services as they exist.
- A prompt's intent is ambiguous or self-contradictory.
- An edit appears to require changing a locked invariant (e.g. a new StepState).
- Scope would exceed the files the prompt authorized.
- **It is about to create a reusable asset that may already exist** (§3.4) —
  stop and ask before duplicating.
- **It cannot locate source material that plausibly exists** (§3.4).

**Consultation agent stops and surfaces when:**
- The owner's intent collides with a locked spec decision (§2.2 — surface
  context, then defer).
- A change ripples past its stated scope into the state model, other locked
  docs, or multiple specs (Tier 3, §3.6).
- The concern touches data integrity, state-model correctness, security, or
  correctness — push hardest here, defer last.

**Either agent, always:** a red or ambiguous test result, a partial-commit /
rollback anomaly, or any correctness signal outranks the task in flight.

---

## 8. Known Process Gaps (Hygiene Inventory Pointer)

The **[NEW]** items above are not yet proven practice. Their implementations —
the session-open ritual enforcement, the tracker-hook correctness fix,
deviation-stub closure enforcement, the test-reconciliation-on-deviation step,
the downstream-state phase-close assertion, and the requirement that the test
suite run clean in the standard environment — are the substance of the
process-hygiene pass, with the `FINDINGS_LOG` 2026-07-08 inventory as input.
This SOP is the *spec* for that pass; the hooks and checklists are its
*implementation.*
