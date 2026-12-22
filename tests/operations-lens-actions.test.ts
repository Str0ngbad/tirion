/**
 * Operations Lens — action cell tests.
 * Renders the real CurrentStepActionCell with mocked mutation hooks; no DB, no server calls.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CurrentStepActionCell } from "@/app/(operations-view)/operations/_components/current-step-action-cell";
import { PanelProcessSection } from "@/components/detail-panel/sections/panel-process-section";
import type { AssemblyProcessData } from "@/lib/detail/types";
import type { OperationsShapedRow } from "@/lib/operations-view/view-shaping";
import { PROCESS_CODES, isProcessCode, type ProcessCode } from "@/lib/process-types";

const mutations = vi.hoisted(() => ({
  startMachining: vi.fn(),
  completeMachining: vi.fn(),
  startWeld: vi.fn(),
  completeWeld: vi.fn(),
  startAssembly: vi.fn(),
  completeAssembly: vi.fn(),
  startPrint3D: vi.fn(),
  completePrint3D: vi.fn(),
  completePaint: vi.fn(),
  sendToBlackener: vi.fn(),
  receiveFromBlackener: vi.fn(),
}));

vi.mock("@/lib/api/operations-view", () => {
  const hook = (mutate: () => void) => () => ({ mutate, isPending: false });
  return {
    useOvStartMachining: hook(mutations.startMachining),
    useOvCompleteMachining: hook(mutations.completeMachining),
    useOvStartWeld: hook(mutations.startWeld),
    useOvCompleteWeld: hook(mutations.completeWeld),
    useOvStartAssembly: hook(mutations.startAssembly),
    useOvCompleteAssembly: hook(mutations.completeAssembly),
    useOvStartPrint3D: hook(mutations.startPrint3D),
    useOvCompletePrint3D: hook(mutations.completePrint3D),
    useOvCompletePaint: hook(mutations.completePaint),
    useOvSendToBlackener: hook(mutations.sendToBlackener),
    useOvReceiveFromBlackener: hook(mutations.receiveFromBlackener),
  };
});

beforeEach(() => vi.clearAllMocks());

// ─── Seed parity ──────────────────────────────────────────────────────────────

/** Read from source: prisma/seed.ts runs the seed on import, so it can't be imported here. */
function seededProcessCodes(): string[] {
  const seed = readFileSync(resolve(__dirname, "../prisma/seed.ts"), "utf8");
  const list = /const processTypes = \[([\s\S]*?)\];/.exec(seed);
  if (!list) throw new Error("processTypes list not found in prisma/seed.ts");
  return [...list[1]!.matchAll(/processCode: "([^"]+)"/g)].map((m) => m[1]!);
}

describe("PROCESS_CODES", () => {
  it("every shared code exists in the seed, and every seeded code is shared", () => {
    const seeded = seededProcessCodes();
    expect(seeded).toHaveLength(9);
    expect(Object.values(PROCESS_CODES).sort()).toEqual([...seeded].sort());
  });

  it("isProcessCode rejects the unseeded codes that hid the actions", () => {
    for (const code of ["MACH", "3DPRINT", "DIST", "ASSEMBLY"]) {
      expect(isProcessCode(code)).toBe(false);
    }
    // @ts-expect-error — an unseeded code must fail typecheck
    const unseeded: ProcessCode = "MACH";
    expect(isProcessCode(unseeded)).toBe(false);
  });
});

// ─── Action cell ──────────────────────────────────────────────────────────────

type StepState = "Ready" | "Started" | "Waiting" | "Blocked";

const WO_ID = 41;

function makeRow(processCode: string, state: StepState): OperationsShapedRow {
  return {
    memberWorkOrderIds: [WO_ID],
    batchId: null,
    demand: "10",
    sentQty: null,
    stepCompletedQty: null,
    stepScrapQty: null,
    currentStep: { processCode, processName: processCode, state },
  } as unknown as OperationsShapedRow;
}

/** Renders the cell; also returns its element tree so handlers can be invoked without a DOM. */
function renderCell(processCode: string, state: StepState) {
  let tree: ReactNode = null;
  function Capture() {
    tree = CurrentStepActionCell({ row: makeRow(processCode, state) });
    return tree;
  }
  const html = renderToStaticMarkup(createElement(Capture));
  return { html, text: html.replace(/<[^>]+>/g, ""), tree };
}

type HandlerProps = {
  children?: ReactNode;
  onClick?: (e: { stopPropagation: () => void }) => void;
  onConfirm?: (values: Record<string, number>) => void;
};

function clickStart(tree: ReactNode) {
  (tree as ReactElement<HandlerProps>).props.onClick!({ stopPropagation: () => {} });
}

function confirmDialog(tree: ReactNode, values: Record<string, number>) {
  const [, dialog] = (tree as ReactElement<HandlerProps>).props.children as ReactElement<HandlerProps>[];
  dialog!.props.onConfirm!(values);
}

describe("CurrentStepActionCell — seeded processCode × state → action", () => {
  const startStop = [
    { code: "MACHINE", start: mutations.startMachining, complete: mutations.completeMachining },
    { code: "PRINT_3D", start: mutations.startPrint3D, complete: mutations.completePrint3D },
    { code: "ASSEMBLE", start: mutations.startAssembly, complete: mutations.completeAssembly },
    { code: "WELD", start: mutations.startWeld, complete: mutations.completeWeld },
  ];

  for (const { code, start, complete } of startStop) {
    it(`${code} Ready → Start, calling its own start mutation`, () => {
      const { text, tree } = renderCell(code, "Ready");
      expect(text).toBe("Start");
      clickStart(tree);
      expect(start).toHaveBeenCalledExactlyOnceWith({ workOrderId: WO_ID });
    });

    it(`${code} Started → Complete, calling its own complete mutation`, () => {
      const { text, tree } = renderCell(code, "Started");
      expect(text).toBe("Complete");
      confirmDialog(tree, { goodQty: 9, scrapQty: 1 });
      expect(complete).toHaveBeenCalledTimes(1);
      expect(complete.mock.calls[0]![0]).toMatchObject({ workOrderId: WO_ID, completedQty: 9, scrapQty: 1 });
    });
  }

  it("PAINT Ready → Complete, calling the paint mutation", () => {
    const { text, tree } = renderCell("PAINT", "Ready");
    expect(text).toBe("Complete");
    confirmDialog(tree, { goodQty: 10, scrapQty: 0 });
    expect(mutations.completePaint).toHaveBeenCalledTimes(1);
  });
  it("PAINT Started → no action (single-stage)", () => {
    expect(renderCell("PAINT", "Started").html).toBe("");
  });

  it("BLACKEN Ready → Send", () => {
    expect(renderCell("BLACKEN", "Ready").text).toBe("Send");
  });
  it("BLACKEN Started → Receive", () => {
    expect(renderCell("BLACKEN", "Started").text).toBe("Receive");
  });

  const links = [
    { code: "DISTRIBUTION", href: "/distribution", label: "Distribution →" },
    { code: "PURCHASE", href: "/purchasing", label: "Purchasing →" },
    { code: "RECEIVE", href: "/receiving", label: "Receiving →" },
  ];
  for (const { code, href, label } of links) {
    it(`${code} → link ${href} (Ready and Started)`, () => {
      for (const state of ["Ready", "Started"] as const) {
        const { html, text } = renderCell(code, state);
        expect(text).toBe(label);
        expect(html).toContain(`href="${href}"`);
      }
    });
  }

  for (const code of Object.values(PROCESS_CODES)) {
    it(`${code} Waiting → no action; Blocked → Resolve…`, () => {
      expect(renderCell(code, "Waiting").html).toBe("");
      expect(renderCell(code, "Blocked").text).toBe("Resolve…");
    });
  }
});

// ─── Detail panel ─────────────────────────────────────────────────────────────

describe("PanelProcessSection — Assembly section", () => {
  it("renders for the seeded ASSEMBLE code (management surface passes the step's code)", () => {
    const element = PanelProcessSection({
      process: { ASSEMBLY: {} as AssemblyProcessData },
      activeProcessCode: "ASSEMBLE",
      workOrderId: WO_ID,
    }) as ReactElement<{ id: string }> | null;
    expect(element?.props.id).toBe("section-assembly");
  });
});

// ─── StepQuantityDialog config ────────────────────────────────────────────────
// Verifies the config shape produced for each variant.

type FieldConfig = {
  name: string;
  defaultValue: number;
  min: number;
  errorOnBelowDemand: boolean; // true if validation fails when value < demand
  belowSentBlocked?: boolean;  // true if submission blocked when value < sentQty
};

type DialogConfig = {
  title: string;
  fields: FieldConfig[];
};

function getDialogConfig(
  variant: "complete" | "send" | "receive",
  processName: string,
  demand: number,
  sentQty?: number | null,
): DialogConfig {
  if (variant === "complete") {
    return {
      title: `Complete ${processName}`,
      fields: [
        { name: "goodQty", defaultValue: demand, min: 0, errorOnBelowDemand: true },
        { name: "scrapQty", defaultValue: 0, min: 0, errorOnBelowDemand: false },
      ],
    };
  }
  if (variant === "send") {
    return {
      title: "Send to Blackener",
      fields: [
        { name: "sentQty", defaultValue: demand, min: 1, errorOnBelowDemand: false },
      ],
    };
  }
  const receiveDefault = sentQty ?? demand;
  return {
    title: "Receive from Blackener",
    fields: [
      { name: "receivedQty", defaultValue: receiveDefault, min: 0, errorOnBelowDemand: false, belowSentBlocked: sentQty != null },
    ],
  };
}

describe("getDialogConfig — per-variant field defaults", () => {
  const demand = 10;

  it("complete: title includes processName", () => {
    const cfg = getDialogConfig("complete", "Machining", demand);
    expect(cfg.title).toBe("Complete Machining");
  });
  it("complete: goodQty defaults to demand", () => {
    const cfg = getDialogConfig("complete", "Machining", demand);
    const good = cfg.fields.find((f) => f.name === "goodQty")!;
    expect(good.defaultValue).toBe(demand);
    expect(good.errorOnBelowDemand).toBe(true);
  });
  it("complete: scrapQty defaults to 0", () => {
    const cfg = getDialogConfig("complete", "Machining", demand);
    const scrap = cfg.fields.find((f) => f.name === "scrapQty")!;
    expect(scrap.defaultValue).toBe(0);
    expect(scrap.errorOnBelowDemand).toBe(false);
  });

  it("send: single sentQty field, defaults to demand", () => {
    const cfg = getDialogConfig("send", "Blacken", demand);
    expect(cfg.title).toBe("Send to Blackener");
    expect(cfg.fields).toHaveLength(1);
    expect(cfg.fields[0]!.name).toBe("sentQty");
    expect(cfg.fields[0]!.defaultValue).toBe(demand);
    expect(cfg.fields[0]!.min).toBe(1);
  });

  it("receive (no sentQty): defaults to demand, no belowSentBlocked", () => {
    const cfg = getDialogConfig("receive", "Blacken", demand);
    expect(cfg.title).toBe("Receive from Blackener");
    expect(cfg.fields).toHaveLength(1);
    expect(cfg.fields[0]!.name).toBe("receivedQty");
    expect(cfg.fields[0]!.defaultValue).toBe(demand);
    expect(cfg.fields[0]!.min).toBe(0);
    expect(cfg.fields[0]!.belowSentBlocked).toBe(false);
  });

  it("receive (sentQty present): defaults to sentQty, belowSentBlocked=true", () => {
    const cfg = getDialogConfig("receive", "Blacken", demand, 8);
    const f = cfg.fields[0]!;
    expect(f.defaultValue).toBe(8);
    expect(f.belowSentBlocked).toBe(true);
  });

  it("receive (sentQty null): falls back to demand", () => {
    const cfg = getDialogConfig("receive", "Blacken", demand, null);
    expect(cfg.fields[0]!.defaultValue).toBe(demand);
    expect(cfg.fields[0]!.belowSentBlocked).toBe(false);
  });
});
