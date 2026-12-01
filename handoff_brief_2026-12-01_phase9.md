# Handoff Brief — 2026-12-01 → entering Phase 9

## Where the project stands
- Execution lenses through Phase 8 are built: Purchasing, Receiving, Machining,
  Blacken, Paint, 3D Print, Assembly, Weld, Distribution.
- Planned Quantity decoupling (WorkOrder.plannedQuantity) shipped and deployed
  this session — the last execution-lens work. main is green on Vercel; the
  migration auto-applied to prod Neon on deploy.
- Next phase: Phase 9 — a large, bundled phase (the roadmap HEADER undersells it
  as "Project View / WIP + Batching Open Row Validation"; full scope below).

## What shipped this session: planned-per-wo
- Gave Planned a per-WO home so a standalone overage persists; reconciled the
  batching-vs-purchasing spec contradiction. effectivePlanned() resolver; demand
  stays the completion floor; Distribution still uses demand (overage→stock).
- Landed as squash 967dd2a on main; manifest/tracker regenerated in 17c03fb.
  Full suite 381 green. DEVIATIONS entry 2026-12-01 (origin commit 3a9b80d).
- Spec reconciled: purchasing_lens_spec, batching_lens_spec §Planned Quantity,
  schema.md.

## Transition gotchas (infra/process — not code)
1. Vercel PREVIEW deploys are broken by an env gap, decision pending. The Preview
   environment has no DATABASE_URL/DIRECT_URL, so every branch preview fails at
   `prisma migrate deploy`. PRODUCTION is unaffected (it has both). Decision not
   made: Option A — leave/disable preview deploys (fits the solo/local workflow);
   Option B — give Preview its own throwaway Neon branch and wire both vars. If B,
   never point Preview at prod Neon (previews would mutate prod schema).
2. Git workflow drift. Local main had diverged 254 granular commits from
   origin/main (which carries the clean squashes). Reset local main to origin/main
   this session. Backup branch backup/local-main-pre-reset-2026-12-01 holds the old
   tip — safe to delete ~1 week out. Going forward local main should track
   origin/main; watch for re-divergence at each merge.
3. GitHub-UI squash-merges bypass the PostToolUse hooks (ADR-012). manifest/tracker
   were manually regenerated this session (17c03fb). Any future GitHub-side merge
   needs the same manual update_manifest.sh / update_tracker.sh recovery.
4. Prisma 7 / prisma.config.ts reads DIRECT_URL for migrations. Both DATABASE_URL
   (Neon pooled, app) and DIRECT_URL (Neon direct, migrations) must be set per
   Vercel environment. Build command is `prisma migrate deploy && next build`, so
   migrations auto-apply on deploy wherever both vars exist.
5. Self-reviewer caveat: the per-commit reviewer emitted a confident false positive
   this session (claimed an open c4eb012 "rationale TBD" stub that does not exist;
   DEVIATIONS has zero open stubs, tracker's _None._ is correct). Treat reviewer
   verdicts as advisory — verify before acting.
6. project_tracker.md is DERIVED entirely from BUILD_ROADMAP.md's Roadmap Status
   table — not independent build-state detection. A stale roadmap table silently
   makes the tracker stale too (that's why it read Phase 7 "In Progress" / Phase 8
   "Not Started" while both were built). Keep the roadmap Status table honest; the
   tracker follows it.

## Next phase — Phase 9 (large, bundled)
Build scope (per BUILD_ROADMAP Phase 9 body + exit criteria):
- Project View / WIP Details.
- Active Project Summary surface + Project Archive (Active and Complete).
- The four active-project primitives — Loss, Rollback, Return to Stock, WO Split
  — all must work correctly (exit criterion).
- Blocker workflows per spec/blocker_spec.md: creation, Pending Resolution,
  Resolution types, preBlockerState capture/restore. "Blocker lifecycle works
  end-to-end" is an exit criterion. BLOCKER_SEAMS.md documents the integration
  seams left in the lenses for this.
- Batching Open Row validation (deferred from Phase 5): headroom calc against
  Case 1/2/3 production state, chip-drop eligibility enforcement.

Deferred decisions / owed work Phase 9 reactivates — load on orientation:
- OD-1 — Supply Order Exception visibility: Rev 1 or defer (trigger: close of Phase 9).
- OD-4 — Receiving panel editability in management views (trigger: Project View /
  Operations exist).
- BUILD_ALIGNMENT — Assembly invariant #6 reverse trigger is UNWIRED; wire
  recomputeAssemblyFirstStepReadiness when Rollback / Return-to-Stock land (Phase 9
  builds exactly those primitives) and decide the Started/Blocked assembly case.
- BUILD_ALIGNMENT — Planned (effectivePlanned) surfacing in Project View /
  Operations; Assembler Review Flag surfacing in Operations Lens.
- BUILD_ALIGNMENT — full recursive parent-ancestry breadcrumb in detail panel is a
  Rev-1 interim (one level only); Project View work may revisit.
- Verify OD-3 (batch overage→stock routing at Distribution) status — trigger was
  the Phase 8 Distribution build.
- Phase-numbering caveat: BUILD_ROADMAP and project_tracker number phases
  differently (OD-1 note / FINDINGS_LOG 2026-07-08). "Phase 9" = roadmap numbering.

## Orientation load
CLAUDE.md, BUILD_ROADMAP.md (Phase 9 body + exit criteria), project_tracker.md,
OPEN_DECISIONS.md (OD-1/OD-4), BUILD_ALIGNMENT.md, spec/project_view_spec.md,
spec/blocker_spec.md, BLOCKER_SEAMS.md, spec/batching_lens_spec.md (Open Row
validation), recent DEVIATIONS/FINDINGS_LOG.
