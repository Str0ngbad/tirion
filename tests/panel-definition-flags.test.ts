import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PanelDefinitionFlags } from "@/components/detail-panel/sections/panel-definition-flags";
import type { DetailDefinitionFlag } from "@/lib/detail/types";
import { PROCESS_CODES, type ProcessCode } from "@/lib/process-types";

const FLAG = {
  flagId: 1,
  changeDescription: "Component added",
  createdAt: new Date("2026-12-22T12:00:00Z"),
  createdByDisplayName: "Test User",
} as DetailDefinitionFlag;

function render(processCode?: ProcessCode) {
  return renderToStaticMarkup(createElement(PanelDefinitionFlags, { flags: [FLAG], processCode }));
}

describe("PanelDefinitionFlags — resolution buttons while the endpoint is a 501 stub", () => {
  for (const label of ["Dismiss", "Accept Change"]) {
    it(`${label} is disabled on the Assemble step, with muted text and a hover reason`, () => {
      const button = render(PROCESS_CODES.ASSEMBLE)
        .match(/<button[^>]*>[^<]*<\/button>/g)
        ?.find((b) => b.includes(`>${label}<`));
      expect(button).toContain('disabled=""');
      expect(button).toContain('title="Flag resolution is not available here yet"');
      expect(button).toContain("text-muted-foreground");
    });
  }

  it("shows the flag without buttons for other steps and for batches (no process code)", () => {
    for (const html of [render(PROCESS_CODES.MACHINE), render()]) {
      expect(html).toContain("Component added");
      expect(html).not.toContain("Dismiss");
    }
  });
});
