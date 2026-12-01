import type { PurchasingRowWire } from "@/lib/api/purchasing";

export type MatSubGroup = {
  materialSpecName: string;
  rows: PurchasingRowWire[];
};

export type VendorGroup = {
  vendorName: string;
  subGroups: MatSubGroup[];
};

export function groupRows(rows: PurchasingRowWire[]): VendorGroup[] {
  // Sort by Priority (asc, nulls last) then Due Date (asc, nulls last)
  const sorted = [...rows].sort((a, b) => {
    const pa = a.priority ?? 9999;
    const pb = b.priority ?? 9999;
    if (pa !== pb) return pa - pb;
    const da = a.dueDate ?? "9999-99-99";
    const db = b.dueDate ?? "9999-99-99";
    return da < db ? -1 : da > db ? 1 : 0;
  });

  const vendorMap = new Map<string, Map<string, PurchasingRowWire[]>>();
  for (const row of sorted) {
    const vendor = row.effectiveVendorName ?? "(No Vendor)";
    const material = row.materialSpecName ?? "(No Material)";
    if (!vendorMap.has(vendor)) vendorMap.set(vendor, new Map());
    const matMap = vendorMap.get(vendor)!;
    if (!matMap.has(material)) matMap.set(material, []);
    matMap.get(material)!.push(row);
  }

  const result: VendorGroup[] = [];
  for (const [vendorName, matMap] of vendorMap) {
    const subGroups: MatSubGroup[] = [];
    for (const [materialSpecName, rows] of matMap) {
      subGroups.push({ materialSpecName, rows });
    }
    result.push({ vendorName, subGroups });
  }
  return result;
}
