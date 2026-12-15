import { initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { Timestamp, type Firestore as AdminFirestore } from "firebase-admin/firestore";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildExportWorkbook, isoDay, monthsBefore } from "../scripts/lib/export";
import { adminDb } from "../scripts/lib/firestore";
import { loadReportData, renderReportPdf } from "../scripts/lib/report";

const require = createRequire(import.meta.url);
const XlsxPopulate = require("xlsx-populate");
const JSZip = require("jszip");
const TZ = "America/New_York";

describe("monthsBefore", () => {
  it("goes back to local midnight on the same day, across a daylight-saving change", () => {
    // Dec 15 (EST, UTC-5) back 2 months -> Oct 15 00:00 EDT (UTC-4) = 04:00 UTC.
    expect(monthsBefore(new Date("2026-12-15T17:00:00Z"), 2, TZ).toISOString()).toBe("2026-10-15T04:00:00.000Z");
    // Late evening in New York is already the next day in UTC; the local date is what counts.
    expect(isoDay(new Date("2026-12-16T03:30:00Z"), TZ)).toBe("2026-12-15");
  });

  it("clamps to the end of shorter months and crosses years", () => {
    expect(isoDay(monthsBefore(new Date("2026-12-31T17:00:00Z"), 1, TZ), TZ)).toBe("2026-11-30");
    expect(isoDay(monthsBefore(new Date("2027-01-10T17:00:00Z"), 2, TZ), TZ)).toBe("2026-11-10");
  });
});

describe("data export", () => {
  const PROJECT = "demo-griff-credits";
  const NOW = new Date("2026-12-15T17:00:00Z");
  const PASSWORD = "correct horse battery staple";
  let env: RulesTestEnvironment;
  let db: AdminFirestore;
  const ts = (iso: string) => Timestamp.fromDate(new Date(iso));

  beforeAll(async () => {
    env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: readFileSync("firestore.rules", "utf8") } });
    db = adminDb(PROJECT);
  });
  afterAll(() => env.cleanup());
  beforeEach(async () => {
    await env.clearFirestore();
    await db.doc("staff/sam").set({ username: "sam", name: "Sam Barker", role: "staff" });
    await db.doc("customers/dave").set({ name: "Dave Smith", notes: "darts", balanceCents: 2935, lastTxId: "t4", createdBy: "sam" });
    await db.doc("customers/zoe").set({ name: "Zoe Park", notes: "", balanceCents: 0, lastTxId: null, createdBy: "sam" });
    const tx = (id: string, iso: string, amountCents: number, balanceAfterCents: number, note: string, extra = {}) =>
      db.doc(`customers/dave/transactions/${id}`).set({ amountCents, balanceAfterCents, note, createdBy: "sam", createdAt: ts(iso), ...extra });
    await tx("t0", "2026-08-01T20:00:00Z", 5000, 5000, "Summer load"); //          before the 2 months: left out
    await tx("t1", "2026-10-20T20:00:00Z", -1565, 3435, "2 pints");
    await tx("t2", "2026-11-05T20:00:00Z", -500, 2935, "Crisps");
    await tx("undo-t2", "2026-11-05T20:05:00Z", 500, 3435, "Undo: Crisps", { reversesTxId: "t2" });
    await tx("t4", "2026-12-01T20:00:00Z", -500, 2935, "Wine");
  });

  it("writes a locked Excel file with the period's activity, balances and summary", async () => {
    const data = await loadReportData(db, NOW, TZ, monthsBefore(NOW, 2, TZ));
    const xlsx = await buildExportWorkbook(data, PASSWORD);

    // Encrypted Office files are an OLE container ("D0 CF 11 E0"), not a readable zip ("PK").
    expect(xlsx.subarray(0, 4).toString("hex")).toBe("d0cf11e0");
    for (const secret of ["Dave", "Smith", "darts", "pints", "Sam"]) expect(xlsx.toString("latin1")).not.toContain(secret);
    await expect(XlsxPopulate.fromDataAsync(xlsx, { password: "wrong" })).rejects.toThrow();

    const wb = await XlsxPopulate.fromDataAsync(xlsx, { password: PASSWORD });
    const act = wb.sheet("Activity");
    const rows = act.usedRange().value() as unknown[][];
    expect(rows[0]).toEqual(["When", "Customer", "Customer notes", "What", "Loaded", "Spent", "Balance after", "By", "Status"]);
    expect(rows.slice(1, 5).map((r) => [r[0], r[3], r[4] ?? null, r[5] ?? null, r[6], r[8] ?? ""])).toEqual([
      ["2026-10-20 16:00", "2 pints", null, 15.65, 34.35, ""],
      ["2026-11-05 15:00", "Crisps", null, 5, 29.35, "Undone"],
      ["2026-11-05 15:05", "Undo: Crisps", 5, null, 34.35, "Undo"],
      ["2026-12-01 15:00", "Wine", null, 5, 29.35, ""],
    ]);
    expect(rows.flat()).not.toContain("Summer load"); // older than 2 months
    expect(act.cell("E6").formula()).toBe("SUM(E2:E5)");
    expect(act.cell("F6").formula()).toBe("SUM(F2:F5)");

    expect(wb.sheet("Balances").usedRange().value()).toEqual([
      ["Customer", "Notes", "Balance"],
      ["Dave Smith", "darts", 29.35],
      ["Zoe Park", undefined, 0],
      ["Total", undefined, 29.35],
    ]);
    const summary = Object.fromEntries((wb.sheet("Summary").usedRange().value() as unknown[][]).map((r) => [r[0], r[1]]));
    expect(summary).toMatchObject({
      Period: "2026-10-15 to 2026-12-15 (America/New_York)",
      "Credits out there at the start": 50, //   29.35 now - (0 loaded - 25.65 spent + 5 undone)
      "Loaded in the period": 0,
      "Spent in the period": 25.65,
      "Undos in the period (net)": 5,
      "Credits out there now": 29.35,
      "Entries in the period": 4,
    });

    // Strict readers (e.g. Python's openpyxl) reject the empty <fill/> styles
    // xlsx-populate leaves behind.
    const unlocked = await JSZip.loadAsync(await wb.outputAsync());
    const styles = await unlocked.file("xl/styles.xml").async("string");
    expect(styles).toContain("<fills");
    expect(styles).not.toContain("<fill/>");
  });

  it("writes a locked PDF covering the period", async () => {
    const data = await loadReportData(db, NOW, TZ, monthsBefore(NOW, 2, TZ));
    const pdf = (await renderReportPdf(data, PASSWORD, { periodName: "period" })).toString("latin1");
    expect(pdf).toMatch(/\/Encrypt \d+ 0 R/);
    expect(pdf).toMatch(/\/V 5/); // AES-256
    for (const secret of ["Dave", "Smith", "pints"]) expect(pdf).not.toContain(secret);
  });

  it("refuses to write an unlocked workbook", async () => {
    const data = await loadReportData(db, NOW, TZ, monthsBefore(NOW, 2, TZ));
    await expect(buildExportWorkbook(data, "")).rejects.toThrow(/password is required/);
  });
});
