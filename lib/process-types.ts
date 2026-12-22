export type ProcessTypeKey =
  | "Purchase"
  | "Receive"
  | "Machine"
  | "Weld"
  | "Blacken"
  | "Paint"
  | "3D Print"
  | "Assemble"
  | "Distribution";

export const PROCESS_TYPE_META: Record<ProcessTypeKey, { label: string; cssVar: string }> = {
  Purchase:     { label: "Purchase",  cssVar: "--process-purchase" },
  Receive:      { label: "Receive",   cssVar: "--process-receive" },
  Machine:      { label: "Machine",   cssVar: "--process-machine" },
  Weld:         { label: "Weld",      cssVar: "--process-weld" },
  Blacken:      { label: "Blacken",   cssVar: "--process-blacken" },
  Paint:        { label: "Paint",     cssVar: "--process-paint" },
  "3D Print":   { label: "3D Print",  cssVar: "--process-3d-print" },
  Assemble:     { label: "Assemble",  cssVar: "--process-assemble" },
  Distribution: { label: "Dist.",     cssVar: "--process-distribution" },
};

export const ALL_PROCESS_TYPES: ProcessTypeKey[] = [
  "Purchase",
  "Receive",
  "Machine",
  "Weld",
  "Blacken",
  "Paint",
  "3D Print",
  "Assemble",
  "Distribution",
];

/**
 * Seeded ProcessType.processCode values (prisma/seed.ts, spec/schema.md).
 * Compare against these rather than string literals: processCode is a plain
 * string in the database, so a misspelled literal compiles and never matches.
 */
export const PROCESS_CODES = {
  PURCHASE: "PURCHASE",
  RECEIVE: "RECEIVE",
  MACHINE: "MACHINE",
  WELD: "WELD",
  BLACKEN: "BLACKEN",
  PAINT: "PAINT",
  PRINT_3D: "PRINT_3D",
  ASSEMBLE: "ASSEMBLE",
  DISTRIBUTION: "DISTRIBUTION",
} as const;

export type ProcessCode = (typeof PROCESS_CODES)[keyof typeof PROCESS_CODES];

/** Narrows a database/API process code so comparisons with unknown codes fail typecheck. */
export function isProcessCode(code: string): code is ProcessCode {
  return Object.values<string>(PROCESS_CODES).includes(code);
}
