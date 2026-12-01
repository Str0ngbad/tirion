import type { PurchasingRowWire } from "@/lib/api/purchasing";

export type MatSubGroup = {
  materialSpecName: string;
  rows: PurchasingRowWire[];
};

export type VendorGroup = {
  vendorName: string;
  subGroups: MatSubGroup[];
};

// Placeholder sentinel values sort after real names.
const VENDOR_PLACEHOLDER = "(No Vendor)";
const MATERIAL_PLACEHOLDER = "(No Material)";

function vendorSortKey(name: string): string {
  return name === VENDOR_PLACEHOLDER ? "￿" : name;
}

function materialSortKey(name: string): string {
  return name === MATERIAL_PLACEHOLDER ? "￿" : name;
}

function stockSizeSortKey(size: string | null): string {
  return size ?? "￿";
}

/**
 * Groups rows by Vendor (alpha, placeholder last) → Material Spec (alpha, placeholder last).
 * Rows within a material subgroup are sorted by stockSize (string, null last),
 * tiebroken by partNumber.
 *
 * Sort keys are stable attributes — no Priority or Due Date ordering — so removing
 * a row never relocates sibling rows or their vendor/material groups.
 *
 * See spec/purchasing_lens_spec.md §"Default Grouping and Sort".
 */
export function groupRows(rows: PurchasingRowWire[]): VendorGroup[] {
  const vendorMap = new Map<string, Map<string, PurchasingRowWire[]>>();

  for (const row of rows) {
    const vendor = row.effectiveVendorName ?? VENDOR_PLACEHOLDER;
    const material = row.materialSpecName ?? MATERIAL_PLACEHOLDER;
    if (!vendorMap.has(vendor)) vendorMap.set(vendor, new Map());
    const matMap = vendorMap.get(vendor)!;
    if (!matMap.has(material)) matMap.set(material, []);
    matMap.get(material)!.push(row);
  }

  const result: VendorGroup[] = [];

  const sortedVendors = [...vendorMap.keys()].sort((a, b) =>
    vendorSortKey(a).localeCompare(vendorSortKey(b))
  );

  for (const vendorName of sortedVendors) {
    const matMap = vendorMap.get(vendorName)!;

    const sortedMaterials = [...matMap.keys()].sort((a, b) =>
      materialSortKey(a).localeCompare(materialSortKey(b))
    );

    const subGroups: MatSubGroup[] = sortedMaterials.map((materialSpecName) => {
      const subRows = matMap.get(materialSpecName)!.slice().sort((a, b) => {
        const sa = stockSizeSortKey(a.stockSize);
        const sb = stockSizeSortKey(b.stockSize);
        const cmp = sa.localeCompare(sb);
        if (cmp !== 0) return cmp;
        return a.partNumber.localeCompare(b.partNumber);
      });
      return { materialSpecName, rows: subRows };
    });

    result.push({ vendorName, subGroups });
  }

  return result;
}
