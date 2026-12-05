# ADR-017: Management-Surface PATCH Endpoints Use Process-Agnostic Resource Routes

**Date:** 2026-12-04  
**Status:** Accepted  
**Deciders:** Tony Carter

---

## Context

The Project View is a management surface that allows inline edits across all
work orders regardless of their process type (Machining, Assembly, Purchasing,
etc.). The edits are:

- **Priority** — a WO-level field, process-agnostic
- **Sub-status** — per step, but addressed by step ID (not by process lens)
- **Vendor override** — a WO-level field, process-agnostic

Each process lens already has its own action-oriented endpoints (e.g.
`POST /api/v1/machining/wos/{id}/sub-status`). The question was: should
Project View reuse those lens-specific endpoints, or introduce its own?

## Decision

Project View uses **process-agnostic RESOURCE endpoints** (`PATCH`) rather
than reusing per-lens action endpoints:

```
PATCH /api/v1/work-orders/{id}                      — priority or vendorOverrideId
PATCH /api/v1/work-orders/{id}/steps/{stepId}        — subStatusId + subStatusNote
```

The body must contain exactly ONE field (priority vs vendorOverrideId); the
route returns 400 otherwise.

## Reasoning

1. **Lens endpoints are lens-scoped.** The machining sub-status endpoint
   validates that the WO is in the machining lens's expected state. Project
   View is process-agnostic; calling machining-specific endpoints for Assembly
   or Purchasing steps would be incorrect.

2. **Sub-status addressed by step ID.** The management surface identifies the
   step to update by `workOrderStepId` directly (the active step), not by
   process type. The generic `updateStepSubStatus` service validates that the
   step belongs to the given WO and that the sub-status belongs to the step's
   process type.

3. **REST correctness.** Priority and vendor override are fields on the WO
   resource itself. PATCH on the resource is semantically correct. Action
   endpoints (`/set-priority`, `/set-vendor`) would be over-engineering for
   simple field updates.

4. **API surface clarity.** The management-surface endpoints are clearly
   separated from lens operation endpoints. Future consumers of the API can
   distinguish "I am a management surface reading across all process types"
   from "I am a process lens operating on its own WOs."

## Tradeoffs

- **Duplication of some validation.** The generic `updateStepSubStatus`
  cannot reuse existing lens-specific sub-status functions because they differ
  in note handling, batch behavior, WO status gates, and input type. Documented
  as a STOP trigger in the Commit 1 message and DEVIATIONS.md.

- **No per-lens editability gates.** The generic PATCH route does not enforce
  "is this WO currently in the machining queue?" before accepting a machining
  sub-status change. Project View is a management surface; that gate is a
  lens concern, not a management concern.

## Alternatives Considered

- **Reuse lens endpoints:** Rejected. Lens endpoints are process-scoped and
  would require dispatching to the right endpoint based on the step's
  processCode — complex and fragile.

- **Action-oriented `/api/v1/work-orders/{id}/set-priority`:** Rejected.
  Standard REST PATCH on the resource is cleaner for a simple field update
  that has no business-rule pre-conditions beyond status gating.
