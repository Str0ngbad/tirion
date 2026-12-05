import React from "react";

export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" });
}

export function formatCardDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const yy = String(d.getFullYear()).slice(-2);
  return `${mm}/${dd}/${yy}`;
}

/**
 * Formats a priority number for display: whole numbers as "2", decimals as "1.5".
 * String() already handles both — this is a named formatter so all display sites
 * share the same behavior when the formatting requirement changes.
 */
export function formatPriority(p: number | null): string | null {
  if (p === null) return null;
  return String(p);
}

export function setTitleIfTruncated(e: React.MouseEvent<HTMLElement>): void {
  const el = e.currentTarget;
  el.title = el.scrollWidth > el.offsetWidth ? (el.textContent ?? "") : "";
}
