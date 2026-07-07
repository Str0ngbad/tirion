# FINDINGS_LOG

Persistent log of bugs, friction, and findings surfaced during manual or workflow
testing. Entries survive across sessions and context turnover.

**Distinct from:**
- `TESTS_BACKLOG.md` — deferred test *ideas*
- `DEVIATIONS.md` — spec-divergence discoveries

**Severity tags:** `[BUG]` `[FINDING]` `[PERF]` `[POLISH]` `[UX]`
**Status:** `Open` | `Fixed-this-session` | `Deferred`

---

## 2026-07-06 — Purchasing SO processing + Receiving surface verification

### Purchasing surface — friction found while processing SOs

- **[BUG, data-loss] Cost field clears qty on SO line item — Open**
  Editing the cost field on an SO line item silently resets the preset qty in
  its qty field. Correctness issue — someone edits cost, qty resets unnoticed,
  SO is created with wrong quantities. SO draft panel. Priority: highest of this
  batch.

- **[BUG, small] Cost field allows 3+ decimal places — Open**
  Currency should be constrained to 2 decimal places. SO draft panel cost input.
  Bundle with the cost-wipes-qty fix (same field).

- **[PERF] Multi-WO / batch SO create takes >10s — Open**
  Single-WO SO creation is 1–2s; batch SO creation scales to >10s with WO/line
  count. Likely an N+1 query or a per-line write loop in the SO create
  transaction. Candidate fix: batched write / `createMany` instead of per-item
  loop. Purchasing SO create path.

- **[POLISH] Draft SO panel line-item order differs from card/grid view — Open**
  Draft panel lists line items in a different order than the card/grid view.
  Likely different sort keys (draft = insertion/ID order; grid = grouping sort).
  Align draft panel sort to the grid. Low priority.

---

### Receiving surface verification — bugs fixed this session

- **[FIXED] `useRecordPartialReceipt` sent `receivedQty` as a string**
  Route schema requires `z.number()`; hook was passing the raw string value.
  Fixed with `parseFloat` before `JSON.stringify`. `lib/api/receiving.ts`.

- **[FIXED] `useSetException` / `useClearException` used POST; route exports PATCH**
  Both hooks called `method: "POST"` but the route handler only exports `PATCH`,
  returning 405. Changed both to `method: "PATCH"`. `lib/api/receiving.ts`.

- **[FIXED] `useSetException` sent `{ note }`; route schema expects `{ exceptionNote }`**
  Field name mismatch caused 400 validation error. Renamed to `exceptionNote: note`.
  `lib/api/receiving.ts`.

---

### Receiving surface verification — findings to investigate

- **[FINDING, critical — data integrity] Prisma interactive transaction partial commit — Open**
  During the Distribute test (before `StepDistributed` AuditAction was seeded),
  `prisma.$transaction` committed the `workOrderStep.update` (stamping `distributedAt`)
  but did NOT roll back when a later `findUniqueOrThrow` threw
  `PrismaClientKnownRequestError` — leaving `distributedAt` set with no
  corresponding AuditLog entry. Steps 441/872 confirmed via 409
  `STEP_ALREADY_DISTRIBUTED` on retry. This should not happen — an interactive
  transaction must roll back fully on throw. **Investigate Prisma v7.8.0
  interactive-transaction rollback semantics. HIGH priority** — if transactions
  aren't rolling back atomically, this affects every multi-write transaction in
  the codebase, not just distribute. `lib/detail/wo-detail-service.ts`,
  `markDistributed` in distribution service.

- **[FINDING] `clearLineException` may not null `exceptionNote` on the SO line — Open**
  After clearing an exception, `hasException` is correctly `false` but the GET
  response still returns the original `exceptionNote` text. Confirm intent: we
  decided clear *preserves* the original note for audit context. If so, the real
  question is whether the GET response should surface a preserved-but-inactive
  note. Verify intent vs. bug. `lib/receiving/service.ts` `clearLineException`.

- **[UX, minor] Exception "Clear" popover textarea is unlabeled — Open**
  The resolution note textarea in the clear-exception popover has no visible label.
  Add a "Resolution note" label. Minor friction.

---

## 2026-07-07 — Stage 2b: Receiving migrated onto shared LensGrid

### Column reorder deferred (disableColumnReorder flag)

- **[DEFERRED, not a design choice] Column reorder is disabled on the Receiving grid
  (`disableColumnReorder` flag) because Receiving has no column-order state wired yet —
  dragging a column would snap back. Column reorder is a general grid-view capability
  (not card-view) that BOTH Purchasing and Receiving grids should have, like Parts.
  Deferred to a dedicated pass AFTER Stage 2c (Purchasing's extraction), so
  column-order state can be wired into both execution-lens grids in one consistent
  pass and the flag removed from both. NOT a permanent design decision — the flag
  masks missing state, it doesn't express fixed columns.**

---

## 2026-07-07 — Stage 2c-card: Purchasing card view extracted to shared LensCardView

### Grid expansion consistency cleanup — deferred

- **[CONSISTENCY CLEANUP, deferred] Grid's vendor expansion uses expanded-set + guard;
  card uses cleaner inverted collapsed-set model — Open**
  The grid's `gridExpandedVendors` (from 2c-grid) uses an expanded-set model seeded
  at mount with a guarded effect to avoid the fill-on-rerender loop. The card's
  `collapsedCardVendors` (2c-card) uses an inverted collapsed-set — empty by default
  means all expanded, new vendors auto-expand by absence, no seeding effect needed.
  Same problem solved two ways; the card's is better (removes the loop cause vs.
  guarding it). Convert the grid's `gridExpandedVendors` to a collapsed-set model
  to match the card and drop the guarded effect. Bundle with the deferred
  column-reorder pass (both are execution-lens grid state cleanup).

---

### Process / prerequisite notes

- **Dev server must be restarted after `prisma generate` following a migration.**
  The Receiving surface hit `PrismaClientValidationError: Unknown argument 'distributedAt'`
  because the running dev server (Turbopack) had a stale Prisma WASM client from
  before the migration. `npx prisma generate` alone does not update the in-process
  engine; a full server restart is required. Recurring gotcha — worth a `CLAUDE.md`
  note if not already present.

- **AuditAction rows must be in the DB before service code that references them runs.**
  `StepDistributed` existed in `prisma/seed.ts` but the dev DB hadn't been re-seeded
  after the entry was added, causing distribute 500s until `npx prisma db seed` ran.
  Prod deployment checklist should verify seed is current before deploying code that
  references new AuditAction names.

---

## 2026-07-07 — Stage 2c-grid: Purchasing grid migrated onto shared LensGrid

### Vendor override batch cascade — data gap

- **[UNVERIFIED — data gap] Purchasing vendor-override BATCH CASCADE could not be verified
  on the migrated grid because the dev dataset currently has no batch rows (all 44 rows
  are standalone WOs, `batchId: null`). The cascade SERVICE logic is unchanged by the
  grid migration and was verified when built (batch-scoped audit, all-members write);
  only the grid-render-of-a-moved-batch-row is unverified against real data. Seed a
  batch row and confirm the override cascades correctly AND the batch row renders and
  shows the amber `(ov)` indicator post-migration when convenient. Low risk (unchanged
  service path). `lib/purchasing/service.ts` `setVendorOverride`.**
