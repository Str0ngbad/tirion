# ADR-018: Blockers as a Resource with Action Sub-Resources

**Status:** Accepted  
**Date:** 2026-12-06  
**Phase:** 9 (WS3)

---

## Context

The blocker lifecycle requires five distinct operations: create, mark pending, revert pending, resolve, and read. We needed to decide how to expose these as REST endpoints.

Two options were considered:

**Option A — PATCH with status field**
- `POST /api/v1/blockers` to create
- `PATCH /api/v1/blockers/{id}` with `{ "status": "Pending" }` or `{ "status": "Resolved", ... }` for transitions

**Option B — Action sub-resources (chosen)**
- `POST /api/v1/blockers` → create
- `GET /api/v1/blockers/{id}` → read
- `POST /api/v1/blockers/{id}/pending` → mark pending
- `POST /api/v1/blockers/{id}/pending-revert` → revert to open
- `POST /api/v1/blockers/{id}/resolve` → resolve (Cleared)

## Decision

Option B (action sub-resources) was chosen, consistent with the action-oriented API convention established in CLAUDE.md.

## Rationale

1. **Mirrors the spec vocabulary.** The spec describes `markPending`, `revertPending`, and `resolveCleared` as distinct operations with their own validation rules and audit implications. Action endpoints map 1:1 to these operations.

2. **Each action has a different required payload.** `pending` needs only `note`; `resolve` needs `resolutionType`, `outcomeState`, and `note`. A single PATCH endpoint would need a discriminated union body, adding parse complexity and blurring which fields are required for each transition.

3. **Consistent with existing endpoints.** `POST .../start`, `POST .../cancel`, `POST .../mark-fulfilled` follow the same pattern throughout the Tirion API.

4. **Future extensibility.** Resolution types beyond `Cleared` (e.g., `BatchAdjustment`, `RoutingRollback`, `WOSplit`) may each have different required fields. Action sub-resources keep those as separate endpoints without breaking existing consumers.

## Consequences

- Five route files instead of two, but each is thin (validate → call service → return).
- Future resolution-type variants get new endpoints under `/resolve` (e.g., `/resolve-batch-adjustment`) without changing `/resolve`.
- Integrators targeting a specific transition call a named endpoint, making API intent explicit.
