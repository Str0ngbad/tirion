# ADR-015: Screen-shaped GET Endpoints for Management View Screens

**Status:** Accepted
**Date:** 2026-12-02
**Phase:** 9

## Context

Management view screens (Project View, Operations Lens, Machining Lens, etc.) need
to fetch a fully-prepared row set for display. Two design options exist: (1) the
client assembles the display state from multiple granular endpoints (fetch WOs,
then fetch blockers, then compute derived columns), or (2) a single endpoint
returns the complete, pre-derived row set shaped for the screen.

The first approach is standard resource-oriented REST. It makes the client
responsible for understanding derivation logic (status signal priority, BOM order,
readiness fractions) and forces multiple round trips — a problem on screens that
display hundreds of rows with complex cross-row calculations like cumulative demand.

## Decision

Management view screens use a single server-shaped GET endpoint that returns a
complete, pre-derived row set. All derivation logic runs server-side in
`/lib/<lens>/service.ts` before the row is serialized. The route handler is thin:
it calls the service function and serializes the result.

The endpoint returns a bare object with a `data` array plus any supporting
lookup tables (e.g., `processTypes`) the client needs for display. No
pagination in Rev 1 — the full scope is returned.

Derivation functions that do not touch the database live in a co-located
`/lib/<lens>/derivations.ts` and are unit-tested separately from the service.

## Consequences

**Positive:**

- The client has no derivation logic to maintain. Status signals, BOM order,
  readiness fractions, and similar cross-row calculations are computed once,
  server-side, in a testable pure function.
- A single network round trip fetches all display data. At hundreds of rows,
  this is meaningfully better than N+1 client-driven fetches. Measured on the
  Project View endpoint against dev data (511 rows / 10 projects): 806 KB raw,
  35 KB gzipped, warm median response time ~370ms (3 sequential requests after
  one warmup, same Node process, local dev server).
- Derivation functions are pure (no DB dependencies) and independently unit-testable.
- The server-shaped response is a natural seam for a future headless Rev 2:
  external consumers get a fully-computed view, not raw relational data.

**Negative:**

- The endpoint is screen-specific, not reusable as a generic resource endpoint.
  External consumers in Rev 2 may need a more granular API for some use cases.
- Derivation logic must be updated whenever display requirements change.
  With the spec as the source of truth and derivations in a dedicated module,
  this is acceptable maintenance cost.

## Response envelope

View endpoints return a bare object with `data` as the primary row array and any
supporting lookup tables as sibling keys at the same level:

```json
{
  "data": [...rows],
  "projects": [...projectInfo],
  "processTypes": [...processTypeInfo]
}
```

This matches the Assembly lens GET pattern and allows the client to access reference
data without additional requests. The `data` key always holds the primary display rows;
sibling keys hold stable lookup tables the client needs to render cells (project colors,
process labels, etc.).

## Measured payload sizes

**Project View** (`GET /api/v1/project-view`), dev data, 511 rows / 10 projects:
~806 KB raw, ~35 KB gzipped, warm median ~370 ms.

**Operations Lens** (`GET /api/v1/operations-view`), dev data, 302 rows (9 batch / 293 WO):
~406 KB raw, ~22 KB gzipped, warm range 262–353 ms.

Both measured against the Neon dev branch, 3 sequential warm requests after one
warmup, same Node process, local dev server.

## Alternatives considered

- **Multiple granular endpoints with client-side assembly:** Standard REST
  decomposition. Rejected because it moves derivation logic to the client,
  requires multiple round trips, and makes cross-row calculations (cumulative
  demand, BOM order) harder to implement correctly and test.
- **GraphQL:** Would let the client request exactly what it needs. Rejected
  per ADR-003 — REST is the deliberate choice for this project. The screen-shaped
  endpoint achieves a similar result (all needed data in one fetch) without the
  GraphQL layer.
