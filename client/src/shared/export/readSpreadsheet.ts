type Cell = string | number | boolean | Date | null | undefined;

/**
 * Reads the first sheet of an .xlsx file, or a .csv file, into one object per row, keyed by the header in row 1. Used by
 * every "import from Excel" screen; the server decides what the columns mean. `rows` names what is under the header,
 * for the message when there is nothing.
 */
export async function readSpreadsheet(file: File, rows = "rows"): Promise<Record<string, unknown>[]> {
  let table: Cell[][];
  if (/\.csv$/i.test(file.name)) {
    const { parseCsv } = await import("./excel");
    table = parseCsv(await file.text());
  } else {
    const { readSheet } = await import("read-excel-file/browser");
    table = (await readSheet(file)) as Cell[][];
  }
  if (table.length < 2) throw new Error(`The file has a header row but no ${rows} under it`);
  const headers = table[0].map((h) => String(h ?? "").trim());
  return table.slice(1).map((cells) => {
    const row: Record<string, unknown> = {};
    headers.forEach((header, i) => {
      if (!header) return;
      const cell = cells[i];
      row[header] = cell instanceof Date ? cell.toISOString() : (cell ?? "");
    });
    return row;
  });
}

export type TableCell = string | number | boolean | null;

const pad2 = (n: number) => String(n).padStart(2, "0");

/** A date cell as text. Excel readers give the cell's own clock time as the UTC time, so the UTC parts are what was typed. */
function dateText(d: Date) {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

/** Text with columns split by tabs, semicolons, bars or runs of spaces (commas go through the CSV reader). */
function textTable(text: string, parseCsv: (text: string) => string[][]): string[][] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  const sample = lines.slice(0, 20);
  const inEvery = (ch: string) => sample.length > 0 && sample.every((l) => l.includes(ch));
  if (inEvery("\t")) return lines.map((l) => l.split("\t").map((c) => c.trim()));
  if (inEvery(",")) return parseCsv(text);
  if (inEvery(";")) return lines.map((l) => l.split(";").map((c) => c.trim()));
  if (inEvery("|")) return lines.map((l) => l.split("|").map((c) => c.trim()));
  return lines.map((l) => l.trim().split(/\s+/));
}

/** The rows of an HTML table (some machines save an "Excel" file that is really a web page). */
function htmlTable(html: string): string[][] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return Array.from(doc.querySelectorAll("tr")).map((tr) =>
    Array.from(tr.querySelectorAll("th,td")).map((td) => (td.textContent ?? "").trim())
  );
}

/**
 * Every row of a file as cells, with no header assumed: an .xlsx workbook (first sheet), a CSV, or the text a biometric
 * machine writes (tab, space or semicolon separated, with or without a header). The server works out the columns.
 */
export async function readTable(file: File): Promise<TableCell[][]> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  const isOldExcel = head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0;
  if (isOldExcel) {
    throw new Error(
      "This is an old Excel (.xls) file, which can't be read here. Open it in Excel, choose Save As, pick Excel Workbook (.xlsx) or CSV, and choose that file instead."
    );
  }
  let table: TableCell[][];
  if (isZip) {
    const { readSheet } = await import("read-excel-file/browser");
    table = ((await readSheet(file)) as (string | number | boolean | Date | null | undefined)[][]).map((row) =>
      row.map((cell) => (cell instanceof Date ? dateText(cell) : (cell ?? null)))
    );
  } else {
    const text = await file.text();
    if (/^\s*</.test(text)) table = htmlTable(text);
    else {
      const { parseCsv } = await import("./excel");
      table = textTable(text, parseCsv);
    }
  }
  if (table.length === 0) throw new Error("The file is empty");
  return table;
}
