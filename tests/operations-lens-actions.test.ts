/**
 * Operations Lens — action dispatch mapping tests.
 * Pure unit tests: no rendering, no server calls.
 */

import { describe, it, expect } from "vitest";

// ─── Action dispatch mapping ──────────────────────────────────────────────────
// Mirrors the CurrentStepActionCell dispatch logic.

type StepState = "Ready" | "Started" | "Waiting" | "Blocked";
type ProcessCode = "MACH" | "3DPRINT" | "ASSEMBLE" | "WELD" | "PAINT" | "BLACKEN" | "DIST" | "PURCHASE" | "RECEIVE";

type ActionKind =
  | { kind: "start" }
  | { kind: "complete-dialog" }
  | { kind: "paint-complete" }
  | { kind: "send-dialog" }
  | { kind: "receive-dialog" }
  | { kind: "link"; href: string }
  | { kind: "none" };

function dispatchAction(processCode: ProcessCode, state: StepState): ActionKind {
  if (state === "Waiting" || state === "Blocked") return { kind: "none" };

  if (processCode === "DIST") return { kind: "link", href: "/distribution" };
  if (processCode === "PURCHASE") return { kind: "link", href: "/purchasing" };
  if (processCode === "RECEIVE") return { kind: "link", href: "/receiving" };

  if (processCode === "PAINT") {
    return state === "Ready" ? { kind: "paint-complete" } : { kind: "none" };
  }

  if (processCode === "BLACKEN") {
    if (state === "Ready") return { kind: "send-dialog" };
    if (state === "Started") return { kind: "receive-dialog" };
    return { kind: "none" };
  }

  const startStop: ProcessCode[] = ["MACH", "3DPRINT", "ASSEMBLE", "WELD"];
  if (startStop.includes(processCode)) {
    if (state === "Ready") return { kind: "start" };
    if (state === "Started") return { kind: "complete-dialog" };
  }

  return { kind: "none" };
}

describe("dispatchAction — processCode × state → action", () => {
  const startStopCodes: ProcessCode[] = ["MACH", "3DPRINT", "ASSEMBLE", "WELD"];

  for (const code of startStopCodes) {
    it(`${code} Ready → start`, () => {
      expect(dispatchAction(code, "Ready")).toEqual({ kind: "start" });
    });
    it(`${code} Started → complete-dialog`, () => {
      expect(dispatchAction(code, "Started")).toEqual({ kind: "complete-dialog" });
    });
    it(`${code} Waiting → none`, () => {
      expect(dispatchAction(code, "Waiting")).toEqual({ kind: "none" });
    });
    it(`${code} Blocked → none`, () => {
      expect(dispatchAction(code, "Blocked")).toEqual({ kind: "none" });
    });
  }

  it("PAINT Ready → paint-complete (no dialog)", () => {
    expect(dispatchAction("PAINT", "Ready")).toEqual({ kind: "paint-complete" });
  });
  it("PAINT Started → none (PAINT has no Started state in practice)", () => {
    expect(dispatchAction("PAINT", "Started")).toEqual({ kind: "none" });
  });

  it("BLACKEN Ready → send-dialog", () => {
    expect(dispatchAction("BLACKEN", "Ready")).toEqual({ kind: "send-dialog" });
  });
  it("BLACKEN Started → receive-dialog", () => {
    expect(dispatchAction("BLACKEN", "Started")).toEqual({ kind: "receive-dialog" });
  });
  it("BLACKEN Waiting → none", () => {
    expect(dispatchAction("BLACKEN", "Waiting")).toEqual({ kind: "none" });
  });

  it("DIST → link /distribution (regardless of state)", () => {
    expect(dispatchAction("DIST", "Ready")).toEqual({ kind: "link", href: "/distribution" });
    expect(dispatchAction("DIST", "Started")).toEqual({ kind: "link", href: "/distribution" });
  });
  it("PURCHASE → link /purchasing", () => {
    expect(dispatchAction("PURCHASE", "Ready")).toEqual({ kind: "link", href: "/purchasing" });
  });
  it("RECEIVE → link /receiving", () => {
    expect(dispatchAction("RECEIVE", "Ready")).toEqual({ kind: "link", href: "/receiving" });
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
