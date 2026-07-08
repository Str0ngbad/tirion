# OPEN_DECISIONS.md

Decisions deliberately deferred, not yet made. Each carries a reactivation trigger so it
surfaces for decision at the right moment rather than being silently forgotten. When a
decision is MADE, it graduates to DECISION_LOG.md with its receipt; the entry here is then
marked resolved and removed.

---

## OD-1 — Supply Order Exception visibility: Rev 1 or defer further

- **Trigger:** Close of Phase 9 (roadmap numbering — Project View / WIP + Batching Open Row
  + Blocker workflows), before moving to Phase 10. NOTE: "Phase 9" here = BUILD_ROADMAP.md
  numbering; project_tracker.md currently numbers phases differently (see FINDINGS_LOG
  2026-07-08). Anchor is the roadmap's Phase 9.
- **What's being decided:** Whether to wire Supply Order Exception visibility (white-flag
  surfacing, Purchasing/Receiving/Operations/Project View re-surfacing) into Rev 1, or defer
  it further. Not a Rev 2 commitment — a within-Rev-1 timing decision.
- **What's already true:** `hasException` field, White Flag Row Indicator, and per-lens
  applicability are all speced and structurally present (`terminology_lock.md` Cluster 9).
  Wiring is unbuilt. White Flag terminology was deliberately left intact during the
  receiving fold, not stripped — so folding it into Rev 1 is a wiring task, not a re-spec.
- **Why deferred:** By close of Phase 9 the user will have full management-view context
  (Project View built) to judge whether the visibility gap justifies the wiring — a judgment
  that can't be made well before the management surfaces exist. If the need forces itself
  earlier during the build, decide then.
- **Roadmap anchor:** BUILD_ROADMAP.md Phase 9 (reciprocal note added there).
