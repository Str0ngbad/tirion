# ADR-014 — AuditAction seed must run on every deploy

**Status:** Accepted  
**Date:** 2026-11-30  
**Deciders:** Tony Carter

---

## Context

Tirion's mutation endpoints look up `AuditAction` rows by name before writing
`AuditLog` entries.  Those rows live in the `audit_actions` table and are
seeded via `prisma/seed.ts` using `upsert` (safe to re-run).

**Three dev-environment 500 errors** (across Phase 6, Phase 7, and Phase 8)
traced to missing `AuditAction` rows that had been added to `seed.ts` but
not yet applied to the target database.  The pattern:

1. Developer adds a new action name to `seed.ts`.
2. Feature is committed and deployed to an environment.
3. The seed is **not re-run** on that environment.
4. First mutation that references the new action name throws `P2025`
   (record not found) → 500 response.

## Decision

**The seed must be re-run on every deploy.**  It is idempotent (`upsert`);
re-running it on a database that already has all rows is a no-op.

Add the seed step to the deploy procedure:

```bash
# 1. Apply pending migrations
npx prisma migrate deploy

# 2. Seed lookup tables (idempotent — safe to run on every deploy)
npx prisma db seed
```

For Vercel: add `npx prisma db seed` to the build command after
`prisma migrate deploy`.

For any manual / CI deploy: document and enforce these two steps in order.

## Consequences

- Seed re-runs are fast (O(rows in lookup tables), currently ~110 rows).
- No risk of data loss; all seed writes are `upsert` on stable `name` keys.
- Skipping the seed step will cause 500s on the first request that touches
  any newly-added `AuditAction` row — the error is loud and immediate, not
  silent.

## Affected tables

- `audit_actions` — primary dependency
- Other lookup tables seeded in `seed.ts` (ProcessType, SubStatus categories,
  etc.) follow the same pattern and benefit from the same run.

## Related

- Three prior incidents: `setVendorOverride` (Phase 6), receiving mutations
  (Phase 7), assembly mutations (Phase 8).
- `prisma/seed.ts` — the seed script.
