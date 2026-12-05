import { PROJECT_COLOR_MAP } from "@/components/batching/project-chip";

type Props = {
  projectNumber: string;
  color: string | null;
};

/**
 * Colored project-key badge used in Management lens grids (Operations Lens,
 * Project View project column). Shows `projectNumber` with the project's
 * accent color as a full background.
 */
export function ProjectKeyChip({ projectNumber, color }: Props) {
  const colorEntry = color ? PROJECT_COLOR_MAP[color as keyof typeof PROJECT_COLOR_MAP] : undefined;
  const bg = colorEntry?.hex ?? "#6b7280";
  const textColor = colorEntry?.text === "black" ? "#000" : "#fff";
  return (
    <span
      className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium shrink-0 font-mono"
      style={{ backgroundColor: bg, color: textColor }}
    >
      {projectNumber}
    </span>
  );
}
