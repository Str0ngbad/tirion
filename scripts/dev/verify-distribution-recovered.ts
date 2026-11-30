/**
 * Verify recovered WOs appear in Distribution lens (getDistributionViewData).
 */
import { getDistributionViewData } from "@/lib/distribution/service";

const HIDDEN_WO_IDS = new Set([
  233, 128, 126, 203, 101, 232, 252, 122, 125, 102,
  306, 304, 236, 105, 204, 132, 127, 124,
]);

async function main() {
  const rows = await getDistributionViewData();
  console.log(`Total distribution rows: ${rows.length}`);

  const recovered: string[] = [];
  const stillMissing: number[] = [];

  for (const row of rows) {
    const matchedIds = row.workOrderIds.filter((id) => HIDDEN_WO_IDS.has(id));
    if (matchedIds.length > 0) {
      recovered.push(`  ${row.rowId} (WOs: ${matchedIds.join(",")}) produced=${row.totalProduced}`);
    }
  }

  for (const woId of HIDDEN_WO_IDS) {
    const found = rows.some((r) => r.workOrderIds.includes(woId));
    if (!found) stillMissing.push(woId);
  }

  console.log(`\nRecovered rows appearing in lens (${recovered.length}):`);
  for (const r of recovered) console.log(r);

  if (stillMissing.length > 0) {
    console.log(`\nStill missing from lens: ${stillMissing.join(", ")}`);
  } else {
    console.log("\nAll 18 WOs now represented in the Distribution lens ✓");
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
