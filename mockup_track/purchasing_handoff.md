# Purchasing Lens — Implementation Handoff

**Mockup locked:** 2026-06-30  
**Spec:** `spec/purchasing_lens_spec.md`  
**Mockup source:** `app/mockups/purchasing/`  
**Phase:** Rev 1, Stage 9 (Purchasing)

This document is the consolidated handoff from the mockup track to the
implementation track for the Purchasing Lens. It stands alone — the reader
does not need to have followed the session log. Reference the spec as the
authoritative source on business rules; reference this document for gaps,
decisions made during mockup iteration, and implementation guidance.

---

## 1. Surface Overview

The Purchasing Lens is where buyers manage material procurement for Production
Rows that require purchasing. By the time a row appears here, stock fulfillment
has already been evaluated. The surface is a decision-support view: scan
demand, confirm material status, update sub-status, create Supply Orders.

The surface was built across two mockup phases:

- **Phase 1 — Grid and toolbar:** sortable/filterable table with all 20 columns,
  grouped by Material + Vendor, multi-select, column picker, "Create Supply Order"
  toolbar button with placeholder toast.
- **Phase 2 — Dual view modes, side panel, Supply Order panel:** card view as
  default, grid view as secondary, persistent 65/35 split layout in card mode,
  slide-out panel in grid mode, detailed side panel with collapsible sections,
  full Supply Order creation workflow, inline state/sub-status editing on cards.

**In scope for Rev 1 mockup:** dual view modes (card + grid), 65/35 persistent
panel, slide-out grid panel, Supply Order creation panel with line items and
cost update opt-out, side detail panel with 10+ collapsible sections, inline
state/sub-status editing on card rows, On Hand shortcut, vendor override UI in
Vendor section, cost staleness indicator, Blank Length field, Batch Context
section, blocker and definition change flag conditional sections.

**Out of scope for Rev 1 mockup:** actual Supply Order persistence, Receiving
Lens integration, full blocker creation flow (stub buttons only), real
`scrollIntoView` panel navigation to exact section (scroll is to the scrollable
body's own offsetTop — not document.documentElement), material substitution
(deferred to Rev 2 per spec), full where-used ancestry data.

Read `spec/purchasing_lens_spec.md` and `spec/detail_panel_spec.md` in full
before implementing. The visibility rules, sub-status vocabulary, and side
panel structure are all load-bearing.

---

## 2. Spec Gaps to Backfill Before Implementation Begins

These items exist in the locked mockup but are not yet addressed in
`spec/purchasing_lens_spec.md` or `spec/detail_panel_spec.md`. The
implementation track must backfill each (with user approval) before building.

### 2.1 Card view not in spec

**What the spec says:** the spec describes a grid view only. No mention of a
card or list view mode.

**What the mockup uses:** a compact horizontal card layout as the default view.
Each card renders fixed-width data blocks: Part Name + Number | Material + Stock
Size | Vendor + Vendor Part # | Proc Type + Cost | Project + Qty + Due + Priority
| State icon + sub-status abbr + indicators. Card view and grid view are toggled
via a view-mode button pair (LayoutList / TableIcon) in the toolbar.

**Why:** the card layout surfaced a scan-first workflow that the grid cannot
support at reasonable viewport sizes without horizontal scrolling. Cards show
all decision-relevant fields simultaneously in a compact fixed-height row.

**What the implementation track must do:** evaluate the card view against real
buyer usage before committing. If retained, add a Card View section to the spec
describing the data block layout, the inline editing affordances, and the
selection model (checkbox + click-to-open-panel are separate interactions).

### 2.2 Supply Order creation as right-pane panel, not modal

**What the spec says:** "This opens a Supply Order draft" — implied modal
behavior, consistent with the spec's use of "draft modal" language.

**What the mockup uses:** the Supply Order draft renders in the right pane
(the same 35% area as the detail panel), replacing the detail panel while
active. The SO panel and detail panel are mutually exclusive occupants of the
right pane. Closing the SO panel restores the detail panel if a row is still
selected.

**Why:** a right-pane panel allows the buyer to see the row list while editing
the SO draft — critical when the buyer wants to verify they've selected the
right rows without dismissing the draft.

**What the implementation track must do:** update the spec's Supply Order
Creation section to describe the right-pane panel model rather than a modal.
Document the priority rule: SO panel takes precedence over the detail panel
when both would render simultaneously.

### 2.3 On Hand state — implemented (corrected from mockup)

**What the mockup used:** "On Hand" set `purchaseState: "Complete"` and emitted
"Material marked On Hand — Purchasing and Receiving complete." It also
implicitly completed the Receiving step.

**What the implementation does (corrected):** On Hand **skips** — does not
complete — both the Purchase and adjacent Receive steps. The correct state for
a step "bypassed without execution" is Skipped, not Complete. Complete would
falsely record that procurement and receipt were performed when they were
bypassed because the material already existed. This follows the same precedent
as Fulfill-from-Stock (which also skips steps for material already on hand).

**Behavior:**
- Purchase step: current state → Skipped (subStatus cleared)
- Adjacent Receive step: current state → Skipped
- The step after Receive derives Ready automatically (Skipped is equivalent to
  Complete for downstream Ready derivation per state_model.md)
- WO stays Open and proceeds through its remaining production steps
- No SupplyOrderLineAllocation created (no Supply Order)
- Audit: StepStateChanged (Skipped) for each skipped step + WO-level
  PurchaseOnHand entry
- Toast: "Material marked On Hand — Purchasing and Receiving skipped
  (material already in hand)."

**Key difference from Stock Fulfillment:** Stock Fulfillment skips ALL steps
and terminates the WO. On Hand skips only Purchase+Receive — the WO remains
active and the material proceeds through its remaining routing (machining,
assembly, etc.).

### 2.4 Vendor Override in Vendor Details section, not Process-Specific Section

**What the spec says:** the detail panel's Process-Specific Section lists
"Vendor (effective)" as an editable field within the Purchasing-specific
content block.

**What the mockup uses:** vendor override is in the Vendor Details collapsible
section (collapsed by default per spec, but the Override control within it is
always visible when expanded). The Purchasing block does not display a vendor
field. The rationale is that the vendor is metadata about the part, not a
per-procurement action — it lives with the other part-level vendor data
(contact info, purchase history, last cost).

**What the implementation track must do:** decide whether to match the mockup's
placement (Vendor Details section) or the spec's placement (Process-Specific
Section). The mockup placement is preferred — it avoids duplication and keeps
related vendor context together. Update the spec accordingly.

### 2.5 Blank Length / `blankLength` field — not in spec

**What the spec says:** the spec's Grid Columns table does not list a Length
column. The data model does not reference blank length.

**What the mockup uses:** a `blankLength` field (inches per piece) on each
Production Row. It surfaces in:
- Grid view: "Length" column (64px, shown by default)
- Card view: material block shows `{stockSize} @ {blankLength}"` when set
- Side panel Details section: "Blank Length" row (conditional)
- Supply Order table: "Length" column (shown only when any selected row is
  Stock Cut or Pre-Cut)

**Why:** buyers ordering stock material need to specify cut length per piece for
the vendor. Without it, a Stock Cut Supply Order is ambiguous.

**What the implementation track must do:** add `blankLength` to the
`WorkOrder` schema (or to the `WoStep` record for the Purchase step — TBD).
Add it to the spec's Grid Columns table. Determine whether it should be editable
in the side panel (currently read-only in the mockup).

### 2.6 Sub-status abbreviations in card view

**What the spec says:** the spec describes sub-status as a "validated dropdown
+ free text overflow" but does not describe a compact abbreviated display mode.

**What the mockup uses:** `CardSubStatusAbbr` — abbreviated pill rendered on
card rows in the Status block:

| Sub-Status | Abbreviation | Class |
|------------|--------------|-------|
| Stock Checked — No Material | SC | amber background |
| RFQ Pending | RFQ | sky background |
| Quote Received | QR | violet background |
| Order Placed | OP | emerald background |
| Delayed | DLY | red background |
| (blank) | — | muted/30 text, no pill |

The abbreviation chip has a `TooltipProvider` showing the full label on hover.
The `InlineSubStatusPopover` offers all options except "Order Placed" (OP) — OP
is only settable via the full side panel.

**Why Order Placed is excluded from the inline popover:** OP should only be set
after a Supply Order is confirmed. Offering it inline on a card without a Supply
Order context invites setting OP prematurely.

**What the implementation track must do:** add the abbreviated display to the
spec. Document the OP exclusion from the inline popover as an intentional guard.

### 2.7 Cost update opt-out on Supply Order confirm

**What the spec says:** the Supply Order draft section mentions "Unit Cost
(editable)" as a line field but does not describe what happens to the Part's
cost record on confirm.

**What the mockup uses:** a "Update part cost records from this order" checkbox
in the SO panel (checked by default). When checked, `materialCost` and
`costLastUpdatedAt` are updated on each Production Row from the SO line's
confirmed unit cost. When unchecked, existing cost records are preserved.

**Why:** buyers sometimes make anomalous orders (spot purchases, emergency
buys at inflated price) that should not update the Part's baseline cost. The
opt-out checkbox allows this without requiring a separate edit.

**What the implementation track must do:** add the cost update opt-out to the
spec. Confirm that `costLastUpdatedAt` is the correct field to timestamp (vs.
the SO submission date). This may require a new field on `Part` or `WoStep`.

### 2.8 "Planned Qty" field on Production Row

**What the spec says:** the spec lists "Demand Quantity" but does not list
Planned Quantity as a field on Purchasing Lens rows.

**What the mockup uses:** `plannedQty` is a field on `PrProductionRow` and
appears in the Details section of the side panel as a separate row alongside
Demand Qty. In card view, the Project block shows `Qty: {demandQty}→{plannedQty}`.

**Why:** Planned Quantity (set in the Batching Lens) differs from Demand
Quantity when the planner set an overage. The buyer needs to see Planned Qty to
order the correct amount.

**What the implementation track must do:** confirm `plannedQty` is available on
the `WorkOrder` record in the schema. Add it to the spec's grid columns table
and the side panel's Details section. The SO line item should use `plannedQty`
as the default quantity, not `demandQty`.

### 2.9 Cost staleness indicator — 18-month threshold

**What the spec says:** the spec mentions "Last Cost" in the Vendor Details
section but does not define a staleness threshold or visual treatment.

**What the mockup uses:** `isCostStale(costLastUpdatedAt)` returns true when
`costLastUpdatedAt` is more than 18 months before the current date. Stale Last
Cost renders in `text-amber-500` in both the Vendor section of the side panel
and the card view Procurement block.

**What the implementation track must do:** add the 18-month staleness threshold
and amber treatment to the spec. Determine whether the threshold should be
configurable (probably not for Rev 1).

### 2.10 Multi-vendor warning on Supply Order creation

**What the spec says:** the spec states "Vendor (auto-populated from Default
Vendor on the Part record — editable)" but does not describe a multi-vendor
warning when mixed-vendor rows are selected.

**What the mockup uses:** when selected rows span more than one effective vendor
(`uniqueVendors.size > 1`), the SO panel renders an amber banner:
> "Multiple vendors in selection — Consider creating separate Supply Orders per vendor."

An inline warning also appears below the vendor dropdown. The buyer can proceed
despite the warning — it is advisory only.

**What the implementation track must do:** add the multi-vendor advisory to the
spec. Confirm whether the system should soft-block or hard-block multi-vendor
SOs (the mockup uses soft advisory; the spec is silent).

### 2.11 Grid view slide-out panel (pull tab)

**What the spec says:** the spec does not describe the grid-mode panel behavior.

**What the mockup uses:** in grid mode, the content pane occupies 100% width.
A pull tab (primary-colored button, left-chevron, 16px wide) is positioned at
the right edge and slides the panel in/out with a 200ms `translateX` transition.
The grid horizontally expands past its content width when the panel is open
(`minWidth: calc(100% + 35vw)`), allowing horizontal scroll of the grid behind
the panel.

**What the implementation track must do:** add the grid-mode panel behavior to
the spec. The pull tab vs. always-visible split is a view-mode distinction.

### 2.12 `h-full` on page root div — CSS isolation note

**What was discovered:** using `h-screen` (100vh) on the page root div within
a layout that sets `<main class="flex-1 min-h-0 overflow-hidden">` creates a
49px overflow (the height of the GlobalNav). `scrollIntoView()` calls on
elements inside the page can set `main.scrollTop` to 49, hiding the toolbar.

**The fix:** page root div uses `h-full` (fills parent exactly) rather than
`h-screen`. This eliminates the overflow and keeps `main.scrollTop = 0`.

**What the implementation track must do:** all execution-lens pages must use
`h-full` on the page root div. Do not use `h-screen`. This affects every page
that renders inside the app layout — the same bug exists in 7 other mockup
pages and must be fixed there before those mockups are used as implementation
references.

---

## 3. Architecture

### `PrProductionRow` type

```typescript
type PrProductionRow = {
  rowId: string;                         // "B-042" or "WO-10030.03"
  rowType: "Batch" | "WO";
  projects: string[];                    // project IDs
  partId: number;
  partNumber: string;
  partName: string;
  materialSpecName: string;
  stockSize: string;
  procurementType: ProcurementType | null;
  vendorName: string | null;             // Part's Default Vendor
  vendorOverride: string | null;         // WO-level override (takes precedence)
  vendorPartId: string | null;
  priority: number;                      // 1–5
  dueDate: string;                       // ISO date
  demandQty: number;
  plannedQty: number;                    // from Batching Lens
  purchaseState: PurchaseState;
  subStatus: PurchaseSubStatus | null;
  supplyOrderRef: string | null;
  eta: string | null;
  routing: string[];                     // operation names in routing template
  indicators: RowIndicator[];            // "red" | "yellow" | "white"
  materialCost: number | null;
  costLastUpdatedAt: string | null;
  blankLength: number | null;            // inches per piece (Stock Cut / Pre-Cut)
  routingSteps: RoutingStep[];           // full step-level routing data
  vendorDetails: VendorDetails | null;
  purchaseHistory: PurchaseHistoryEntry[];
  processNotes: PanelNote[];
  woNotes: PanelNote[];
  parentAssembly: string | null;
  batchMembers: BatchMember[] | null;    // only for rowType === "Batch"
  definitionChangeFlag: DefinitionChangeFlag | null;
  blocker: Blocker | null;
  supplyOrderException: SupplyOrderException | null;
};
```

### Page-level state

```typescript
// View / panel
viewMode: "card" | "grid"
gridPanelOpen: boolean

// Grid/filter/sort
rows: PrProductionRow[]
visibleCols: Set<ColId>
sortMode: "default" | "column"
activeSortCol: ColId | null
sortAsc: boolean
filters: FiltersState         // Partial<Record<ColId, ColFilter>>
selected: Set<string>
expandedVendors: Set<string>  // which vendor groups are expanded
selectedRowId: string | null
soCounter: number             // increments on each SO confirm

// SO panel (page-level to survive panel swap)
soActive: boolean
soVendor: string
soEta: string
soTrackingNum: string
soOrderRef: string
soUpdateCosts: boolean
soLineEdits: Record<string, { qty: number; unitCost: number }>
```

### Column definitions

20 columns total (`ColId` type). Default visible (12):

| Column | Width | Notes |
|--------|-------|-------|
| partNumber | 100px | |
| partName | 180px | |
| materialSpec | 120px | |
| stockSize | 110px+ | |
| length | 64px | blankLength |
| procType | 110px | |
| vendor | 140px | effective vendor (override takes precedence) |
| demandQty | 60px | numeric |
| plannedQty | 60px | numeric |
| cost | 72px | materialCost |
| projectId | 72px | projects array |
| purchaseState | 44px | icon |
| subStatus | 150px | |
| indicators | 60px | |

Hidden by default (6): vendorPartId, priority, dueDate, supplyOrderRef, eta, routing.

### Filter types

Three filter types: `CatFilter` (multi-select from unique values), `DateFilter`
(before/after/between/isEmpty/isNotEmpty), `RoutingFilter` (includes/excludes
process type keys). Categorical and routing filters use column header popovers;
date filters have a 5-option operation selector.

### Sort modes

Two sort modes: `"default"` (Material + Vendor + Stock Size, non-interactive
chips displayed in toolbar) and `"column"` (single-column sort, asc/desc,
active sort chip with X clear). Column clicks toggle direction; a second click
on a different column switches the active sort column.

### Grouping

Default grouping: Vendor (primary) → Material Spec (secondary). `groupByVendor`
in `_data.ts` returns `VendorGroup[]`:

```typescript
type VendorGroup = {
  vendorName: string;
  subGroups: { materialSpecName: string; rows: PrProductionRow[] }[];
};
```

Grouping is overridden when `sortMode === "column"` (flat list, sorted).

---

## 4. Visual Patterns — Card View

Card view is the default view mode. Navigate to it via the LayoutList icon
button in the toolbar.

### `PurchasingCard` — 7-block horizontal layout

Each card is a flex row with fixed-width data blocks:

| Block | Width | Contents |
|-------|-------|----------|
| Checkbox | 32px | Appears on hover or when checked; `opacity-0 group-hover:opacity-100` |
| Part | flex-1 | Part Name (semibold, truncate) + Part Number (mono, muted, truncate) |
| Material | 160px | `{stockSize} @ {blankLength}"` or stockSize (truncate) + materialSpecName (muted, truncate) |
| Vendor | 140px | Effective vendor name + `(ov)` badge in amber/80 when override set; Vendor Part # below (mono, muted) |
| Procurement | 110px | `ProcurementChip` + unit cost (tabular-nums, amber when stale) |
| Project | 120px | Project badge (color-coded) + `Qty: {demand}→{planned}` | due date (MM/DD/YY) + `Pri: {N}` |
| Status | 90px | `InlineStatePopover` icon + `InlineSubStatusPopover` chip | `IndicatorCell` |

**Active card (panel open):** `border-l-[3px] border-l-blue-400 border-t/r/b-blue-400/40 bg-blue-50/20 dark:bg-blue-950/10`

**Selected (checkbox checked):** `border-l-[3px] border-l-primary/60 bg-primary/5`

**Default:** `border-border hover:bg-muted/40`

### Card grouping — Vendor primary, Material secondary

In default sort mode, cards render in grouped layout:
- `CardVendorGroupHeader` — vendor name + row count, collapsible with chevron,
  `border-b border-border/60`. All vendor groups expanded by default.
- `CardMaterialSubGroupHeader` — material spec + row count, not collapsible,
  muted uppercase label.

In column sort mode (`sortMode === "column"`), cards render flat with no group
headers.

### `InlineStatePopover`

3-option popover anchored to the Purchase State icon:

| Option | Icon | Action |
|--------|------|--------|
| Incomplete | open circle (muted) | sets `purchaseState: "Incomplete"` |
| Blocked | filled octagon (red) | sets `purchaseState: "Blocked"` + toast |
| On Hand | checkmark (emerald) | sets `purchaseState: "Complete"` + success toast |

The popover uses `e.stopPropagation()` on all click events to prevent card
row click from firing. `PopoverContent` click also stops propagation to prevent
the card from toggling the detail panel.

### `InlineSubStatusPopover`

5-option popover anchored to the sub-status abbreviation chip:

| Option | Abbreviation | Available inline? |
|--------|--------------|-------------------|
| (blank) | — | Yes |
| Stock Checked | SC | Yes |
| RFQ Pending | RFQ | Yes |
| Quote Received | QR | Yes |
| Delayed | DLY | Yes |
| Order Placed | OP | **Not available inline** — panel only |

"Order Placed" is excluded from the inline popover. It is only settable in the
full side panel, preventing premature OP assignment without a Supply Order.

### `CardSubStatusAbbr`

Abbreviation pill with `TooltipProvider` showing the full label on hover.
Color classes per sub-status:

| Sub-Status | Background | Text |
|------------|------------|------|
| Stock Checked | `bg-amber-100 dark:bg-amber-900/30` | `text-amber-700 dark:text-amber-300` |
| RFQ Pending | `bg-sky-100 dark:bg-sky-900/30` | `text-sky-700 dark:text-sky-300` |
| Quote Received | `bg-violet-100 dark:bg-violet-900/30` | `text-violet-700 dark:text-violet-300` |
| Order Placed | `bg-emerald-100 dark:bg-emerald-900/30` | `text-emerald-700 dark:text-emerald-300` |
| Delayed | `bg-red-100 dark:bg-red-900/30` | `text-red-700 dark:text-red-300` |

---

## 5. Visual Patterns — Grid View

Grid view exposes all 20 columns with the column picker, header filter/sort
popovers, and grouped or flat display.

### Sub-status in grid

Full sub-status label rendered. Blank sub-status renders as
`text-muted-foreground/40 italic` "— unchecked" (distinct from
"Stock Checked — No Material"). "Delayed" renders as an amber pill
(`bg-amber-100 text-amber-700`). All other set values render as plain text.

### Purchase State in grid

Icon-based display (same icons as inline popover): open circle for Incomplete,
filled octagon for Blocked, checkmark for Complete. Clicking a row opens the
slide-out detail panel (grid mode).

### Column header popover

Each sortable/filterable column header opens a `ColumnHeaderPopover` with:
- Sort ascending / sort descending
- Hide this column
- Filter section (categorical: multi-select checkboxes; date: operation +
  date fields; routing: includes/excludes checkboxes)
- Clear filter (conditional)

### Grid view layout with panel open

When the pull tab panel is open, the grid table wraps in a `div` with
`minWidth: calc(100% + 35vw)`, allowing horizontal scroll of the grid content
behind the 35% overlay panel. The panel is `position: absolute, right: 0,
z-index: 20, width: 35%`. The pull tab is `position: absolute, right: 35%`
when open and `right: 0` when closed, sliding with the panel.

---

## 6. Side Detail Panel

`PurchasingDetailPanel` — renders in the right pane (both card and grid modes).

### Header (fixed, `shrink-0`)

- Part Name (semibold), Part Number (mono, muted), Row ID + optional Batch badge
- WO Status badge ("Open" in emerald) + IndicatorCell
- Jump links (two rows, 4 links each): Purchasing | Details | Vendor | Routing
  and Supply Orders | Notes | Inventory | Audit

Jump link behavior: `scrollIntoView` on the panel's own scrollable `div`
(via `scrollRef.current.querySelector(\`#\${id}\`).scrollIntoView`). This
scrolls within the panel, not the document. Uses `{ behavior: "smooth", block: "start" }`.

### Scrollable body (`flex-1 overflow-y-auto pb-8`)

`pb-8` prevents last section from clipping at the scroll floor.

### Purchasing block (always visible, not collapsible)

Section label "PURCHASING" with decorative divider rule.

Fields:
- **State** — `Select` dropdown (Incomplete / Blocked / On Hand); On Hand maps
  to `purchaseState: "Complete"` in the implementation
- **Sub-Status** — `Select` dropdown with full labels (including "(blank)")
- **Supply Order** — read-only; link button to open SO (stub) or
  "None — use toolbar to create" placeholder
- **ETA** — `<input type="date">`, saves on blur
- **SO Line Exception callout** — amber card showing note + flaggedBy + date +
  "View exception" link; conditional on `row.supplyOrderException`
- **Purchasing Notes** — `NotesBlock` (append-only, newest first, timestamped)

### Conditional sections

- **Blocker** — rendered only when `row.blocker` is set (red flag); shows
  status, note, creator, and three resolution buttons (Cleared / WO Split /
  Routing Rollback) all stubbed with toast
- **Pending Definition Changes** — rendered only when `row.definitionChangeFlag`
  is set (yellow flag); shows description, changer, date, and Dismiss / Accept
  Change buttons stubbed with toast

### Details section (collapsible, expanded by default)

2-column grid: Material | Stock Size | Blank Length (conditional) | Proc Type |
Demand Qty | Planned Qty | Priority | Due Date.

### Vendor section (collapsible, expanded by default)

Two-part structure:

**Primary vendor + override:**
- `Default` label + vendor name + Override button (primary, `h-6 text-[10px]`)
- When Override button clicked: inline input row (aligned at 92px offset)
  with Input + Set button + X dismiss
- When override set: `Override` label + amber vendor name + Remove button
- Vendor Part # row (conditional)
- Last Cost row with amber stale indicator

**Contact info** (conditional on `row.vendorDetails`): 80px label column grid
showing Contact | Email | Phone | Website.

**Purchase History** (inner collapsible, collapsed by default): SO ref (blue
link mono) + date + amount per row.

### Routing section (collapsible, expanded by default)

Process type chips rendered as `ProcessTypeChip` buttons. Active steps (Started,
Ready, Blocked) receive an outline ring using the process type's CSS variable
(`style={{ outline: "2px solid var(${meta.cssVar})", outlineOffset: "2px" }}`).
Skipped steps render with 50% opacity and a horizontal strikethrough overlay.
Clicking a chip fires a toast (stub for lens navigation).

### Remaining sections

- **Inventory** (collapsed by default) — stub text
- **Other Active WOs** (collapsed by default) — stub text
- **Parents / Where-used** (collapsed, conditional) — parent assembly WO ID link
- **Batch Context** (collapsed, conditional on `rowType === "Batch"`) — batch ID,
  member count, member WO table, "Open in Batch Editor" stub button
- **WO Notes** (collapsed) — `NotesBlock` for WO-level notes
- **Audit Log** (collapsed) — stub text

### `CollapsibleSection` component

```typescript
function CollapsibleSection({
  title, id, children, defaultExpanded = true
}: {
  title: string;
  id?: string;
  children: React.ReactNode;
  defaultExpanded?: boolean;
})
```

Renders a chevron toggle button at `px-4 py-2.5`, expanded content at
`px-4 pb-4 pt-1`. The `id` prop is attached to the root div for jump-link
targeting.

---

## 7. Supply Order Panel

`SupplyOrderPanel` — renders in the right pane when `soActive === true`,
replacing the detail panel.

### Activation

Clicking "Create Supply Order (N)" in the toolbar when 1+ rows are selected:
- Sets `soVendor` to the first selected row's effective vendor
- Resets all other SO fields
- Sets `soActive = true`

### Layout

```
Header: "New Supply Order" + soRef (SO-{NNN}) + X close
──────────────────────────────────────────────────────────
Scrollable content:
  Header fields (2-col grid): Vendor* | ETA | Order Ref | Tracking Num
  Multi-vendor banner (conditional)
  Line items table
  Cost update opt-out checkbox
──────────────────────────────────────────────────────────
Footer: Cancel | Confirm Supply Order (disabled if no lines)
```

### Line items table

One `<React.Fragment>` per selected row, each containing:
1. A per-item header `<tr>` spanning all columns: Part # (mono, muted) + Part Name
2. A data `<tr>`: Details cell | [Length cell — conditional] | Qty input | Unit Cost input | Subtotal

**Details cell content by `procurementType`:**
- `"Purchased"` → Vendor Part # + "Purchased" label
- All others → Stock Size + Material Spec

**Length column visibility:** rendered only when `selectedRows.some(r => r.procurementType === "Stock Cut" || r.procurementType === "Pre-Cut")`. The `showLengthCol` boolean drives both the `<th>` and each row's `<td>`, and adjusts `colSpan` on the header row and footer row.

**Qty and Unit Cost inputs:** `type="number"` with spinner UI hidden via
`::-webkit-inner-spin-button` and `MozAppearance: textfield`. Unit Cost has a
`$` prefix absolutely positioned at `left-1.5`.

### `lineEdits` state

`Record<string, { qty: number; unitCost: number }>` stores buyer edits to
quantities and unit costs per row ID. Lines are derived by overlay:

```typescript
const lines: LineItem[] = selectedRows.map(r => ({
  rowId: r.rowId,
  row: r,
  qty: lineEdits[r.rowId]?.qty ?? r.demandQty,
  unitCost: lineEdits[r.rowId]?.unitCost ?? r.materialCost ?? 0,
}));
```

Default qty comes from `demandQty` (not `plannedQty` — see gap 2.8 for why
this should be reconsidered). Default unit cost comes from `materialCost`.

### Confirm behavior

1. Validates `vendor.trim()` is non-empty; returns early with `toast.error` if not
2. Calls `onConfirm(soRef, updateCosts, lines)`
3. `handleSoConfirm` in the page component:
   - For each line: sets `purchaseState: Complete`, clears `subStatus`,
     writes `supplyOrderRef`; optionally updates `materialCost` + `costLastUpdatedAt`
   - Increments `soCounter`
   - Sets `soActive: false`
   - Clears `selected`
   - Shows success toast

### SO reference format

`SO-${String(soCounter).padStart(3, "0")}` — e.g., `SO-102`, `SO-103`.
Starting counter is 102 in seed data (implies prior SOs SO-001 through SO-101).
Real implementation uses database-assigned Supply Order IDs.

---

## 8. Mockup-Only Patterns — Do Not Carry Forward

### Inline state persistence via `useState`

All row state changes (`purchaseState`, `subStatus`, `supplyOrderRef`,
`materialCost`, etc.) are held in a `rows` React state array initialized from
`PURCHASING_ROWS`. Changes are applied via `updateRow(rowId, updates)` which
replaces the affected row in the array. This resets on hard page reload.

The real implementation persists changes to the database via API calls:
- `POST /api/v1/work-orders/{id}/set-purchase-sub-status`
- `POST /api/v1/supply-orders` (SO creation)
- `POST /api/v1/work-orders/{id}/mark-on-hand` (proposed new endpoint)

### `soCounter` as SO reference generator

The mockup increments an in-memory counter to produce SO references. The real
implementation assigns Supply Order IDs via the database.

### Hardcoded vendor contact info on rows

`vendorDetails` is populated on rows in `_data.ts` to simulate vendor contact
data. The real implementation joins `Part.defaultVendorId → Vendor.contactInfo`.

### Mock purchase history

`purchaseHistory` is seeded data. The real implementation queries
`SupplyOrderLine` records for the Part across historical Supply Orders.

### Mock routing steps

`routingSteps` is seeded with hand-crafted step states. The real implementation
reads `WoStep` records for each WO. The `RoutingStep.state` field mirrors
`WoStep.status`.

### Mock blocker, definition change flag, SO exception

These conditional panel sections are activated by boolean-like fields on each
row in `_data.ts`. The real implementation reads:
- `blocker` → `Blocker` entity linked to the WO
- `definitionChangeFlag` → `DefinitionChangeFlag` entity
- `supplyOrderException` → `SupplyOrderLine.hasException` + exception metadata

### `formatDateTime` and `formatDate` are utilities in `_data.ts`

These are local helpers. The real implementation uses shared date formatting
utilities from `/lib/utils` or a date library.

### `isCostStale` threshold is hardcoded at 18 months

```typescript
export function isCostStale(dateStr: string | null): boolean {
  if (!dateStr) return false;
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - 18);
  return new Date(dateStr) < cutoff;
}
```

The real implementation should use the same threshold but source it from a
configuration constant in `/lib/constants`.

---

## 9. Deferred Items

### Real-time sub-status abbreviation popover availability

"Order Placed" (OP) is excluded from `InlineSubStatusPopover`. The real
implementation should enforce this at the API level: the `set-purchase-sub-status`
endpoint should reject "Order Placed" unless a Supply Order is linked. Mockup
enforces it only via UI omission.

### Blocker creation flow

The Blocker section in the side panel shows three stub resolution buttons
(Cleared / WO Split / Routing Rollback) but no blocker creation flow.
Creating a blocker sets `purchaseState: Blocked` — the full blocker creation
form (note required, category selection) is deferred. See `spec/blocker_spec.md`.

### Full definition change flag resolution

The Definition Change section shows Dismiss / Accept Change buttons as stubs.
The full resolution flow (including which user roles can resolve, audit trail,
etc.) is deferred to the Definition Change Flag implementation.

### Supply Order exception detail modal

The "View exception" link in the SO Line Exception callout is a stub. The full
exception detail modal (editable from Receiving Lens) is not built in this mockup.

### Parents / Where-used full ancestry

The panel's Parents/Where-used section shows only the immediate parent assembly
WO ID. The full ancestry chain (all ancestor assemblies up to the top-level
project part) is deferred.

### Free-text sub-status overflow

The spec mentions "free text overflow" for sub-status beyond the validated
dropdown values. Not implemented in the mockup. The implementation track must
decide whether to add a text field alongside the Select or a separate "notes"
field on the Purchase step.

### Receiving Lens handoff from Supply Order confirm

When a Supply Order is confirmed, affected WOs should transition to the
Receiving Lens. The mockup simulates this by marking `purchaseState: Complete`
only. The real state transition also writes `WoStep` records for the Receive
step. This handoff is not modeled in the mockup.

---

## 10. Implementation Dependencies

### Shared components

**`ProcessTypeChip`** — at `app/mockups/users/_components/process-type-chip.tsx`.
The Purchasing Lens imports it directly from the mockup path. In the real
implementation, it must move to `components/ui/` or `components/production/`.

**`PROCESS_TYPE_META`** — at `app/mockups/users/_data.ts`. Used for routing
chip CSS variables and label lookups. Must be extracted to `/lib/constants` or
`/lib/types`.

**`ActiveIndicator`** — `components/ui/active-indicator.tsx`. Not used directly
in the purchasing page, but established in the Parts Master. If this surface ever
shows active/inactive status on parts, use this component.

**`NotesBlock`** — local to `page.tsx`. The Notes section pattern (append-only,
newest-first, author + timestamp) is used in both "Purchasing Notes" and
"WO Notes." This component is a good candidate for extraction to
`components/ui/notes-block.tsx` before implementation.

**`CollapsibleSection`** — local to `page.tsx`. Used throughout the detail panel.
Candidate for extraction to `components/ui/collapsible-section.tsx`.

### Database schema implications

Before implementing, confirm these fields exist in `spec/schema.md`:

- `WorkOrder.blankLength` — new field (see gap 2.5)
- `WorkOrder.plannedQty` — from Batching Lens (should already exist post-Batching)
- `WorkOrder.costLastUpdatedAt` — new field or on the `Part` record (see gap 2.7)
- `Blocker` entity — should exist from the Blocker spec
- `DefinitionChangeFlag` entity — per `definition_change_flag_spec.md`
- `SupplyOrder`, `SupplyOrderLine`, `SupplyOrderLineAllocation` entities
- `WoStep.status` — drives the "On Hand" transition logic

### API endpoints needed

Per the API conventions in `CLAUDE.md`, use action-oriented endpoints:

- `POST /api/v1/work-orders/{id}/set-purchase-sub-status`
- `POST /api/v1/work-orders/{id}/mark-on-hand`
- `POST /api/v1/supply-orders` (create SO with line items)
- `POST /api/v1/supply-orders/{id}/lines/{lineId}/confirm` (if granular)
- `GET /api/v1/purchasing-rows` (collection endpoint with filtering)

---

## 11. Color Discipline

### Purchase State icon colors

The three purchase state icons use fixed color semantics:

| State | Color | Element |
|-------|-------|---------|
| Incomplete | `text-muted-foreground/70` | Open circle SVG |
| Blocked | `text-red-500` | Filled octagon SVG |
| Complete | `text-emerald-500` | Checkmark SVG |

These colors must be consistent across card inline icons, panel State selector
preview icons, and the grid State column. Do not use other colors for these
states.

### Sub-status abbreviation pill colors

Six distinct color slots (see section 4). The color is a semantic mapping:
amber for "needs checking," sky for "waiting on external," violet for
"in review," emerald for "placed," red for "problem." These colors should be
consistent in the real implementation's sub-status display wherever it appears.

### Amber for stale cost and vendor override

Two distinct amber uses:
- `text-amber-500` for stale `materialCost` (cost data warning — soft)
- `text-amber-600 dark:text-amber-400` for vendor override name in the panel
  (draws eye to the deviation from default vendor — informational)

These are two different semantic uses of amber with slightly different shades.
Do not conflate them.

### Blue for active card panel selection

`border-l-blue-400` and `bg-blue-50/20` on the active card (panel open). This
is a "you are viewing this row" indicator. It is distinct from the checkbox
selection color (`border-l-primary/60 bg-primary/5`). Do not use blue for
checkbox-selected state.

### No project color in this surface

The Purchasing Lens uses project identity only as a small colored badge in the
card's Project block (`projectBgClass(pid)`). Project color does not tint
any other card element, row background, or header. The discipline established
by the Batching Lens (project color → chips only) is extended here: project
color → project badge only.

---

## 12. Manual Test Guide

Navigate to `http://localhost:3000/mockups/purchasing` (dev server on port 3000).
The surface loads in card view by default.

---

### Scenario 1 — Card view scan + inline sub-status update

**Starting state:** card view, no rows selected, all vendor groups expanded.

Steps:
1. Verify 10 cards rendered, grouped by vendor (Ryerson, National Aluminum,
   Midwest Metals). Material sub-group headers visible within each vendor group.
2. Locate the B-042 card (Slotted Clamp Bar, Ryerson). Sub-status shows "SC"
   (amber pill — Stock Checked).
3. Click the "SC" chip → `InlineSubStatusPopover` opens. Click "RFQ Pending."
   Chip changes to "RFQ" (sky blue).
4. Click the state icon (open circle) → `InlineStatePopover` opens.
   Verify three options: Incomplete, Blocked, On Hand. Dismiss without change
   (click outside popover).

---

### Scenario 2 — Card row click → detail panel open

Steps:
1. Click the WO-10030.03 card (6061 Flat, National Aluminum). The card gains
   blue left-border ring; detail panel appears at 35% right.
2. Verify panel header: "Precision Block" part name, part number mono, "WO-10030.03"
   row ID, "Open" emerald badge, Yellow Flag indicator.
3. Scroll panel to "Vendor" section. Verify: Default = "National Aluminum,"
   Override button present (no override set).
4. Click Override → inline input row appears. Type "Test Vendor." Click Set →
   input collapses; "Override" label appears in amber with "Test Vendor."
   Override button replaced by Remove button.
5. Click Remove → amber row disappears; Default vendor row restores with Override
   button.
6. Scroll to "Pending Definition Changes" section (yellow flag visible). Verify
   amber callout with description and Dismiss / Accept Change buttons.
7. Click the X close button → panel closes.

---

### Scenario 3 — Supply Order creation

Steps:
1. Check the checkbox on WO-10030.03 (National Aluminum) and WO-10121.05
   (same vendor).
2. Verify "Create Supply Order (2)" button enabled in toolbar.
3. Click → SO panel appears. Verify: "New Supply Order" header, `SO-102` ref,
   Vendor pre-populated to "National Aluminum."
4. Verify line items table shows 2 lines, each with a per-item header row
   (Part # + Part Name) and data row (Details | Qty | Unit Cost | Subtotal).
5. Edit Qty on line 1 to 5. Subtotal updates.
6. Clear vendor → click Confirm → validation fires: "Vendor is required." toast.
7. Re-select vendor. Check the "Update part cost records" checkbox is checked.
   Click "Confirm Supply Order."
8. Toast: "Supply Order SO-102 confirmed — 2 WOs marked complete." Rows marked
   Complete (checkmark icon). Selection cleared.

---

### Scenario 4 — Multi-vendor warning

Steps:
1. Check WO-10030.03 (National Aluminum) and WO-10412.01 (Ryerson).
2. Click "Create Supply Order (2)" → SO panel opens.
3. Verify amber banner "Multiple vendors in selection" visible below header fields.
4. Verify inline amber warning below Vendor dropdown.

---

### Scenario 5 — On Hand shortcut

Steps:
1. Click WO-10489.03 card. Detail panel opens.
2. In Purchasing block, State selector → change to "On Hand."
3. Toast: "Material marked On Hand — Purchasing and Receiving complete."
4. Card state icon changes to checkmark (emerald). Sub-status clears.

---

### Scenario 6 — Grid view + panel pull tab

Steps:
1. Click the Table icon in the toolbar → view switches to grid. Card layout gone;
   table renders. Column picker visible in toolbar.
2. Pull tab visible at right edge (primary-colored left-chevron button).
3. Click any row in grid → detail panel slides in from right (200ms transition).
4. Pull tab moves from right edge to 35% from right.
5. Click pull tab (now right-chevron) → panel slides out. Table expands back.
6. Click table background (not a row) → panel closes.

---

### Scenario 7 — Filter + column sort

Steps:
1. In grid view, click the "Vendor" column header → popover opens.
2. Click "Sort ascending." Toolbar shows "↑ Vendor" active sort chip.
3. Check "Ryerson" in the filter section → "Vendor: Ryerson" filter chip appears.
4. Verify only Ryerson rows visible.
5. Click "Reset" in toolbar → all filters, sort, and column visibility restored.
6. Verify toolbar shows default sort chips (↑ Vendor, ↑ Material, ↑ Stock Size).

---

### Scenario 8 — Blocker row

Steps:
1. Click WO-10412.01 (Slotted Clamp Bar, Ryerson). Red flag indicator visible.
2. Panel opens. Scroll to "Blocker" section (expanded by default below Purchasing
   block). Red callout with note "Material backordered — 12L14 not in stock."
3. Verify three resolution buttons: Cleared / WO Split / Routing Rollback.
   Click each → toast fires.

---

## 13. Known Open Issues

### `blankLength` not editable in side panel

The Blank Length field in the Details section is read-only in the mockup. A
buyer may need to update the cut length before or after creating a Supply Order
(e.g., if the engineer revised the drawing). The real implementation should
determine whether blank length editing is a buyer responsibility or is locked
at the Part record level.

### SO line default quantity uses `demandQty`, not `plannedQty`

SO line items default to `demandQty`. If Planned Qty differs (Batching Lens
overage), the buyer must manually correct the quantity for each line. The
real implementation should default to `plannedQty` — see gap 2.8.

### Jump links scroll the panel body, not the page

`scrollIntoView` in `scrollTo(id)` is called on `scrollRef.current.querySelector(\`#\${id}\`)`,
which scrolls within the panel's scrollable div. This is correct behavior.
However, if the panel is very short (e.g., a WO with no optional sections), some
jump targets may not have enough scroll room to reach the top of the viewport.
The `block: "start"` option is used but it is still subject to available
scroll range.

### `vendorOverrideExpanded` state not preserved across row changes

When the user expands the vendor override input and then clicks a different card
(changing `row.rowId`), the `useEffect([row.rowId])` resets
`vendorOverrideExpanded` to false. This correctly collapses the override input,
but any text typed into the override input before switching rows is silently
discarded. A "you have unsaved changes" guard is not implemented.

### Cost update applies to rows, not to Part records

`handleSoConfirm` with `updateCosts: true` updates `materialCost` on each
`PrProductionRow` in the React state. In the real implementation, the cost update
should go to the `Part` record (not the `WoStep` or `WorkOrder`), since Last Cost
is a part-level datum that all future orders for that part should see.

### 7 other mockup pages still use `h-screen`

`parts/page.tsx`, `stock-fulfillment/page.tsx`, `project-creation/page.tsx`,
`bom-editor/[assemblyId]/page.tsx`, `bom-editor/page.tsx`, and
`project-creation/[id]/page.tsx` use `h-screen` on their root div. All are
subject to the same toolbar-scroll-drift bug documented in gap 2.12. Fix before
using any of these mockups for Playwright-assisted implementation review.

---

## 14. File Inventory

### `app/mockups/purchasing/`

| File | Purpose |
|------|---------|
| `_data.ts` | All mock data and type definitions: `PurchaseSubStatus`, `PurchaseState`, `ProcurementType`, `RowIndicator`, `RoutingStep`, `VendorDetails`, `PurchaseHistoryEntry`, `PanelNote`, `BatchMember`, `DefinitionChangeFlag`, `Blocker`, `SupplyOrderException`, `PrProductionRow`, `VENDOR_DETAILS` (Ryerson, National Aluminum, Midwest Metals), `VENDORS` (3 vendor objects), `PURCHASING_ROWS` (10 production rows), `groupByVendor`, `formatDate`, `formatDateTime`, `isCostStale`, `formatCost` |
| `page.tsx` | The entire Purchasing Lens: column definitions (`COLUMNS`, `ColId`, `ColMeta`), filter types (`CatFilter`, `DateFilter`, `RoutingFilter`, `FiltersState`), filter/sort helpers (`getCatValues`, `getDateValue`, `getSortValue`, `filterRow`, `applyAllFilters`, `sortRows`), `ProcurementChip`, `PurchaseStateIcon`, `CardSubStatusAbbr`, `InlineStatePopover`, `InlineSubStatusPopover`, `IndicatorCell`, `ColHeader` (with `ColumnHeaderPopover`), `ProductionRow`, `VendorGroupHeader`, `MaterialSubGroupHeader`, `ColumnPicker`, `RightPanePlaceholder`, `CollapsibleSection`, `NotesBlock`, panel section IDs (`PANEL_SECTION`), `PurchasingDetailPanel`, `PurchasingCard`, `CardVendorGroupHeader`, `CardMaterialSubGroupHeader`, `CardListView`, `SupplyOrderPanel`, `PurchasingPage` |

### `app/mockups/users/_components/`

| File | Purpose |
|------|---------|
| `process-type-chip.tsx` | `ProcessTypeChip` — imported by purchasing page for routing step chips. Must move to `components/ui/` in implementation. |

### `app/mockups/users/_data.ts`

| Export | Purpose |
|--------|---------|
| `PROCESS_TYPE_META` | CSS variable and label map for process types — used for active-step outline styling on routing chips. Must move to `/lib/constants` or `/lib/types` in implementation. |
| `ProcessTypeKey` | Union type for process type keys. |
