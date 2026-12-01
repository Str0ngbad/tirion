export type ColumnDataType =
  | "text"
  | "numeric"
  | "currency"
  | "date"
  | "categorical"
  | "boolean"
  | "routing";

export type LensColumnMeta = {
  id: string;
  label: string;
  width: number;
  align: "left" | "right" | "center";
  sortable: boolean;
  filterable: boolean;
  dataType: ColumnDataType;
  /** When true, cells use min-width only (no overflow-hidden), for wrapping content like chip rows. */
  flex?: boolean;
  /** When true, the column header is not draggable (does not participate in column reorder). */
  noDrag?: boolean;
  /** When true, the column header renders no sort/filter/hide menu. */
  noMenu?: boolean;
};
