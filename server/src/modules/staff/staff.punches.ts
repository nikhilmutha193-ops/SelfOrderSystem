/**
 * Reading a biometric attendance machine's punch file (the Excel, CSV or text file a machine such as the Secureye
 * S-B8CB writes to a pen drive) into plain punches, and turning a person's punches into attendance days.
 *
 * Machines name their columns differently and some write no header at all (the usual `.dat` text file is just the user
 * id, the date and time, and a few codes), so the columns are recognised from the header when there is one and from
 * what the cells look like when there is not. Nothing here touches the database.
 */

export interface Punch {
  /** The machine's user id, as normalised by `normalizeMachineId`. */
  id: string;
  name?: string;
  /** Calendar date of the punch, YYYY-MM-DD, as the machine recorded it. */
  date: string;
  /** HH:mm. */
  time: string;
  /** The row in the file, counting from 1, for messages. */
  line: number;
}

export interface PunchProblem {
  line: number;
  reason: string;
}

export interface ParsedPunches {
  punches: Punch[];
  problems: PunchProblem[];
  /** Whether the file has a header row naming its columns. */
  headerFound: boolean;
}

/** A machine's user id compared without spaces, a trailing ".0" (Excel) or leading zeros: "00012" is "12". */
export function normalizeMachineId(raw: unknown): string {
  let id = String(raw ?? "").trim().replace(/\.0+$/, "");
  if (/^\d+$/.test(id)) id = id.replace(/^0+(?=\d)/, "");
  return id;
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

const ID_LABELS = new Set([
  "id", "userid", "user", "empid", "empcode", "employeeid", "employeecode", "enrollno", "enrollnumber", "enrollid",
  "enrollmentno", "personid", "badge", "badgenumber", "acno", "accno", "pin", "cardno", "userno", "empno", "staffid",
  "machineid", "biometricid", "usercode", "employeeno",
]);
/** "No" and "Code" are the user id in some exports and a row number in others, so they count only when nothing better is there. */
const WEAK_ID_LABELS = new Set(["no", "code", "sno", "srno", "number"]);
const NAME_LABELS = new Set(["name", "employeename", "username", "empname", "staffname", "personname", "fullname", "person"]);
const WHEN_LABELS = new Set([
  "datetime", "datetimes", "punchtime", "punchdatetime", "checktime", "logtime", "timestamp", "time", "attendancetime",
  "clocktime", "punch", "verifytime", "date", "punchdate", "attdate", "attendancedate", "logdate", "day", "inouttime",
  "intime", "outtime", "dateandtime",
]);

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const pad = (n: number) => String(n).padStart(2, "0");

function validDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

function validTime(h: number, mi: number): string | null {
  return h >= 0 && h < 24 && mi >= 0 && mi < 60 ? `${pad(h)}:${pad(mi)}` : null;
}

/** A date and/or a time out of one cell's text. `serial` also accepts an Excel day number. */
export function parseWhen(text: string, serial = false): { date?: string; time?: string } | null {
  const s = text.trim();
  if (!s) return null;

  // An Excel serial: whole days since 1899-12-30, with the time as the fraction.
  if (serial && /^\d{5}(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n > 30000 && n < 80000) {
      const ms = Math.round((n - 25569) * 86_400_000);
      const d = new Date(ms);
      return {
        date: validDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) ?? undefined,
        time: validTime(d.getUTCHours(), d.getUTCMinutes()) ?? undefined,
      };
    }
  }

  // 20261220093000 or 202612200930, as some machines write it.
  const compact = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?$/.exec(s);
  if (compact) {
    const date = validDate(+compact[1], +compact[2], +compact[3]);
    const time = validTime(+compact[4], +compact[5]);
    return date && time ? { date, time } : null;
  }

  let date: string | null = null;
  let rest = s;
  const take = (re: RegExp, build: (m: RegExpExecArray) => string | null) => {
    const m = re.exec(rest);
    if (!m || date) return;
    const built = build(m);
    if (built) {
      date = built;
      rest = rest.replace(m[0], " ");
    }
  };
  // 2026-12-20, 2026/12/20
  take(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/, (m) => validDate(+m[1], +m[2], +m[3]));
  // 20/12/2026 (day first, as in India), or 12/20/2026 when the second number can only be a day
  take(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/, (m) => {
    const a = +m[1];
    const b = +m[2];
    return b > 12 && a <= 12 ? validDate(+m[3], a, b) : validDate(+m[3], b, a);
  });
  // 20/12/26
  take(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})(?!\d)/, (m) => validDate(2000 + +m[3], +m[2], +m[1]));
  // 20-Dec-2026, 20 Dec 2026
  take(/(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{2,4})/, (m) => {
    const month = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
    const year = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    return month ? validDate(year, month, +m[1]) : null;
  });

  let time: string | null = null;
  const t = /(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*([AaPp][Mm])?/.exec(rest);
  if (t) {
    let h = +t[1];
    if (t[4]) {
      const pm = t[4].toLowerCase() === "pm";
      if (h < 1 || h > 12) return null;
      h = (h % 12) + (pm ? 12 : 0);
    }
    time = validTime(h, +t[2]);
    if (!time) return null;
  }
  if (!date && !time) return null;
  return { date: date ?? undefined, time: time ?? undefined };
}

type Role = "id" | "name" | "when";

/** What a header cell stands for, or null. "Time" and "Date" are both `when`: the cell content says which. */
function roleOf(label: string): { role: Role; weak?: boolean } | null {
  const key = squash(label);
  if (!key) return null;
  if (ID_LABELS.has(key)) return { role: "id" };
  if (WEAK_ID_LABELS.has(key)) return { role: "id", weak: true };
  if (NAME_LABELS.has(key)) return { role: "name" };
  if (WHEN_LABELS.has(key)) return { role: "when" };
  return null;
}

const text = (cell: unknown) => (cell === null || cell === undefined ? "" : String(cell).trim());

interface Layout {
  id: number;
  name: number;
  when: number[];
  firstData: number;
  headerFound: boolean;
}

function findLayout(table: unknown[][]): Layout | null {
  // A header row has an id column and at least one date or time column among its first rows.
  for (let r = 0; r < Math.min(table.length, 12); r++) {
    const cells = table[r].map(text);
    const roles = cells.map((c) => roleOf(c));
    const strong = roles.findIndex((x) => x?.role === "id" && !x.weak);
    const weak = roles.findIndex((x) => x?.role === "id" && x.weak);
    const when = roles.flatMap((x, i) => (x?.role === "when" ? [i] : []));
    const id = strong >= 0 ? strong : weak;
    if (id >= 0 && when.length > 0) {
      return { id, name: roles.findIndex((x) => x?.role === "name"), when, firstData: r + 1, headerFound: true };
    }
  }
  // No header: the id is the first column that is not a date or time, the rest is read from the first data row.
  for (let r = 0; r < Math.min(table.length, 12); r++) {
    const cells = table[r].map(text);
    const when = cells.flatMap((c, i) => (c && parseWhen(c) ? [i] : []));
    if (when.length === 0) continue;
    const id = cells.findIndex((c, i) => c && !when.includes(i) && /^[A-Za-z0-9._-]{1,20}$/.test(c));
    if (id < 0) continue;
    const name = cells.findIndex((c, i) => i !== id && !when.includes(i) && /[A-Za-z]{2}/.test(c));
    return { id, name, when, firstData: r, headerFound: false };
  }
  return null;
}

/**
 * The punches in a table of cells (each row an array, the header row first if there is one). A row that cannot be read
 * is reported and left out; the rest still count.
 */
export function parsePunchTable(table: unknown[][]): ParsedPunches {
  const layout = findLayout(table);
  if (!layout) {
    return {
      punches: [],
      headerFound: false,
      problems: [{ line: 1, reason: "Could not find the user id and the date and time columns in this file" }],
    };
  }
  const punches: Punch[] = [];
  const problems: PunchProblem[] = [];
  for (let r = layout.firstData; r < table.length; r++) {
    const row = table[r];
    const line = r + 1;
    if (row.every((c) => text(c) === "")) continue;
    const id = normalizeMachineId(row[layout.id]);
    if (!id) {
      problems.push({ line, reason: "No user id on this row" });
      continue;
    }
    let date: string | undefined;
    let time: string | undefined;
    for (const col of layout.when) {
      const parsed = parseWhen(text(row[col]), layout.headerFound);
      if (!parsed) continue;
      date = date ?? parsed.date;
      time = time ?? parsed.time;
    }
    if (!date || !time) {
      problems.push({ line, reason: `Could not read the date and time (${text(row[layout.when[0]]) || "empty"})` });
      continue;
    }
    const name = layout.name >= 0 ? text(row[layout.name]) : "";
    punches.push({ id, name: name || undefined, date, time, line });
  }
  return { punches, problems, headerFound: layout.headerFound };
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const fromMinutes = (n: number) => {
  const m = ((n % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};
const dayBefore = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * The attendance day a punch belongs to. A punch earlier than `cutoff` (HH:mm) counts to the day before, so a night
 * shift's last scan at 01:30 closes the shift that began the evening before; "00:00" means calendar days.
 */
export function attendanceDateOf(date: string, time: string, cutoff: string): string {
  return toMinutes(time) < toMinutes(cutoff) ? dayBefore(date) : date;
}

/** Minutes into the attendance day (before the cutoff means past midnight, so it counts after 24:00). */
export function dayMinutes(time: string, cutoff: string): number {
  const n = toMinutes(time);
  return n < toMinutes(cutoff) ? n + 1440 : n;
}

/** Scans this close to the one before are a double tap on the reader, not a new punch. */
export const DOUBLE_SCAN_MINUTES = 5;

export interface DayTimes {
  checkIn: string;
  /** Unset when there was only one punch. */
  checkOut?: string;
}

/** A person's first and last punch of an attendance day, from the minute values of every punch (and times already saved). */
export function firstAndLast(minutes: number[]): { first: number; last: number } {
  const sorted = [...minutes].sort((a, b) => a - b);
  return { first: sorted[0], last: sorted[sorted.length - 1] };
}

export { fromMinutes, toMinutes };
