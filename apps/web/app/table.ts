/**
 * A CSV or TSV file read as a table, as on the Android app (FilePreview.kt parseTable / TableView): its first row is the
 * heading, the next 5,000 rows show, each column as wide as its longest cell, and a column of numbers lines up on the right.
 */

/** As much of a table file as is read, as the phone reads it: a bigger one shows its first rows and says the rest is in the file. */
export const MAX_TABLE_BYTES = 1_000_000;
/** Rows shown at most under the heading. */
export const MAX_TABLE_ROWS = 5_000;
/** Said under the last row when the file is bigger than what was read, in the phone's words. */
export const TABLE_REST = "… the rest is in the file; save it to see all of it";

export type Table = {
  head: string[];
  rows: string[][];
  /** More rows than are shown. */
  more: boolean;
};

export type TableLayout = Table & {
  columns: number;
  /** Each column's own width in pixels, before it widens to fill the window. */
  widths: number[];
  /** Whether each column holds numbers, so lines up on the right. */
  numeric: boolean[];
  /** The row-number column's width. */
  numberWidth: number;
  /** Only the start of the file was read. */
  cut: boolean;
};

export const isTableName = (name: string) => /\.(csv|tsv)$/i.test(name);
export const separatorOf = (name: string) => (/\.tsv$/i.test(name) ? "\t" : ",");

/** CSV as spreadsheets write it: quoted cells may hold the separator, quotes ("") and line breaks. Rows with nothing in them are left out. */
export function parseTable(text: string, sep: string): Table {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let i = 0;
  // The heading, the rows shown and one more, to know there are more.
  while (i < text.length && rows.length <= MAX_TABLE_ROWS + 1) {
    const c = text[i];
    if (quoted && c === '"' && text[i + 1] === '"') {
      cell += '"';
      i++;
    } else if (c === '"') quoted = !quoted;
    else if (!quoted && c === sep) {
      row.push(cell);
      cell = "";
    } else if (!quoted && (c === "\n" || c === "\r")) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else cell += c;
    i++;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const all = rows.filter((r) => r.some((v) => v.trim() !== ""));
  return { head: all[0] ?? [], rows: all.slice(1, 1 + MAX_TABLE_ROWS), more: all.length - 1 > MAX_TABLE_ROWS };
}

/** A number as Kotlin's toDoubleOrNull reads one: 12, -3.5, .5, 1e6, NaN, Infinity, 2f. */
const NUMBER = /^[+-]?(NaN|Infinity|(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?[fFdD]?)$/;

/** How the table is laid out, worked out once: column widths from the first 200 rows, which columns are numbers. */
export function layTable(t: Table, cut = false): TableLayout {
  const columns = Math.max(t.head.length, ...t.rows.map((r) => r.length), 0);
  const sample = t.rows.slice(0, 200);
  const widths = Array.from({ length: columns }, (_, c) => {
    const longest = Math.max(...[t.head, ...sample].map((r) => r[c]?.length ?? 0));
    return Math.min(260, Math.max(72, longest * 8 + 28));
  });
  // Mostly numbers (8 in 10 of its filled cells) makes a number column, as in a spreadsheet.
  const numeric = Array.from({ length: columns }, (_, c) => {
    const cells = sample.map((r) => r[c]?.trim()).filter((v): v is string => !!v);
    return cells.length > 0 && cells.filter((v) => NUMBER.test(v.replaceAll(",", ""))).length * 10 >= cells.length * 8;
  });
  return { ...t, columns, widths, numeric, numberWidth: String(t.rows.length).length * 9 + 24, cut };
}

/** The start of a table file, read as the phone reads it: a file cut short loses its last, partial line. */
export function readTable(bytes: Uint8Array, sep: string, cut: boolean): TableLayout {
  let text = new TextDecoder().decode(bytes);
  if (cut && text.includes("\n")) text = text.slice(0, text.lastIndexOf("\n"));
  return layTable(parseTable(text, sep), cut);
}
