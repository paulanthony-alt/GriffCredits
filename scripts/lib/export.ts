import { createRequire } from "node:module";
import type { ReportData, ReportLine } from "../../src/report/data";

const require = createRequire(import.meta.url);
const JSZip = require("jszip");

// The data export: a password-locked Excel workbook of everything logged in
// a period, alongside a password-locked PDF (see scripts/export.ts).

/** Minutes east of UTC that `timeZone` is at `at` (e.g. -300 for New York in winter). */
function offsetMinutes(at: Date, timeZone: string): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName")!.value; // "GMT-05:00" or "GMT"
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}

/** Calendar date (year, month 1–12, day) at `at` in `timeZone`. */
function localDate(at: Date, timeZone: string): [number, number, number] {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(at)
    .split("-")
    .map(Number);
  return [parts[0], parts[1], parts[2]];
}

/** Midnight at the start of the same calendar day `months` months before `now`, in `timeZone`. */
export function monthsBefore(now: Date, months: number, timeZone: string): Date {
  const [y, m, d] = localDate(now, timeZone);
  const target = new Date(Date.UTC(y, m - 1 - months, 1));
  // Clamp the day (e.g. Dec 31 minus 1 month = Nov 30).
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  const guess = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, lastDay));
  // Shift from UTC midnight to local midnight (re-check the offset in case it changes around DST).
  let at = guess - offsetMinutes(new Date(guess), timeZone) * 60_000;
  at = guess - offsetMinutes(new Date(at), timeZone) * 60_000;
  return new Date(at);
}

/** "2026-10-15" for file names and headings. */
export function isoDay(at: Date, timeZone: string): string {
  return localDate(at, timeZone).map((n, i) => String(n).padStart(i ? 2 : 4, "0")).join("-");
}

/** "2026-10-15 19:42": sorts correctly as text and reads the same in any spreadsheet app. */
function localDateTime(at: Date | null, timeZone: string): string {
  if (!at) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

const MONEY = "#,##0.00";
const status = (l: ReportLine) => (l.isUndo ? "Undo" : l.undone ? "Undone" : "");

/** Builds the workbook and returns it encrypted with `password` (Excel's AES "agile" encryption). */
export async function buildExportWorkbook(data: ReportData, password: string): Promise<Buffer> {
  if (!password) throw new Error("A password is required: exports contain customer names.");
  const XlsxPopulate = require("xlsx-populate");
  const wb = await XlsxPopulate.fromBlankAsync();
  const tz = data.timeZone;
  const from = isoDay(data.periodStart, tz);
  const to = isoDay(data.generatedAt, tz);
  const w = data.week;

  // Summary
  const summary = wb.sheet(0).name("Summary");
  const rows: [string, string | number][] = [
    ["Griff Credits data export", ""],
    ["Period", `${from} to ${to} (${tz})`],
    ["Generated", `${localDateTime(data.generatedAt, tz)} (${tz})`],
    ["", ""],
    ["Credits out there at the start", w.startCents / 100],
    ["Loaded in the period", w.loadedCents / 100],
    ["Spent in the period", w.spentCents / 100],
    ["Undos in the period (net)", w.undoCents / 100],
    ["Credits out there now", w.endCents / 100],
    ["", ""],
    ["Customers", data.customerCount],
    ["Customers holding credit", data.customersWithCredit],
    ["Entries in the period", data.weekLines.length],
  ];
  rows.forEach(([k, v], i) => {
    summary.cell(i + 1, 1).value(k);
    summary.cell(i + 1, 2).value(v);
    if (i >= 4 && i <= 8) summary.cell(i + 1, 2).style("numberFormat", MONEY);
  });
  summary.cell(1, 1).style({ bold: true, fontSize: 14 });
  summary.cell(9, 1).style("bold", true);
  summary.column("A").width(34);
  summary.column("B").width(40);

  // Activity: one row per load, spend or undo, oldest first.
  const act = wb.addSheet("Activity");
  const head = ["When", "Customer", "Customer notes", "What", "Loaded", "Spent", "Balance after", "By", "Status"];
  head.forEach((h, c) => act.cell(1, c + 1).value(h).style("bold", true));
  const notesOf = new Map(data.balances.map((c) => [c.id, c.notes]));
  data.weekLines.forEach((l, i) => {
    const r = i + 2;
    act.cell(r, 1).value(localDateTime(l.date, tz));
    act.cell(r, 2).value(l.customerName);
    act.cell(r, 3).value(notesOf.get(l.customerId) ?? "");
    act.cell(r, 4).value(l.description);
    if (l.amountCents > 0) act.cell(r, 5).value(l.amountCents / 100).style("numberFormat", MONEY);
    else act.cell(r, 6).value(-l.amountCents / 100).style("numberFormat", MONEY);
    act.cell(r, 7).value(l.balanceAfterCents / 100).style("numberFormat", MONEY);
    act.cell(r, 8).value(l.by);
    act.cell(r, 9).value(status(l));
  });
  const last = data.weekLines.length + 1;
  const totalRow = last + 1;
  act.cell(totalRow, 4).value("Total").style("bold", true);
  for (const col of ["E", "F"]) {
    act.cell(`${col}${totalRow}`).formula(last >= 2 ? `SUM(${col}2:${col}${last})` : "0").style({ bold: true, numberFormat: MONEY });
  }
  act.freezePanes(0, 1);
  [17, 24, 24, 26, 11, 11, 13, 16, 9].forEach((wd, c) => act.column(c + 1).width(wd));

  // Balances: everyone, A–Z.
  const bal = wb.addSheet("Balances");
  ["Customer", "Notes", "Balance"].forEach((h, c) => bal.cell(1, c + 1).value(h).style("bold", true));
  data.balances.forEach((c, i) => {
    bal.cell(i + 2, 1).value(c.name);
    bal.cell(i + 2, 2).value(c.notes);
    bal.cell(i + 2, 3).value(c.balanceCents / 100).style("numberFormat", MONEY);
  });
  const bTotal = data.balances.length + 2;
  bal.cell(bTotal, 1).value("Total").style("bold", true);
  bal.cell(bTotal, 3).value(data.outstandingCents / 100).style({ bold: true, numberFormat: MONEY });
  bal.freezePanes(0, 1);
  [28, 32, 13].forEach((wd, c) => bal.column(c + 1).width(wd));

  // xlsx-populate leaves empty <fill/> entries in the styles, which Excel and
  // LibreOffice accept but stricter readers reject. Fill them in, then lock.
  const zip = await JSZip.loadAsync(await wb.outputAsync());
  const styles = await zip.file("xl/styles.xml")!.async("string");
  zip.file("xl/styles.xml", styles.replace(/<fill\/>/g, '<fill><patternFill patternType="none"/></fill>'));
  const fixed = await XlsxPopulate.fromDataAsync(await zip.generateAsync({ type: "nodebuffer" }));
  return fixed.outputAsync({ password });
}
