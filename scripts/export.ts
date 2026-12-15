// Usage: FIREBASE_PROJECT_ID=... REPORT_PASSWORD=... [EXPORT_MONTHS=2] [REPORT_TIMEZONE=America/New_York] \
//          tsx scripts/export.ts <output-folder>
// Writes everything logged in the last EXPORT_MONTHS months as a password-locked
// Excel workbook and PDF. A password is always required: the repository is public.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildExportWorkbook, isoDay, monthsBefore } from "./lib/export";
import { adminDb } from "./lib/firestore";
import { loadReportData, renderReportPdf } from "./lib/report";

const outDir = process.argv[2];
if (!outDir) throw new Error("Usage: tsx scripts/export.ts <output-folder>");
const password = process.env.REPORT_PASSWORD;
if (!password) throw new Error("REPORT_PASSWORD must be set: exports contain customer names.");
const months = Number(process.env.EXPORT_MONTHS || 2);
if (!Number.isInteger(months) || months < 1 || months > 24) throw new Error("EXPORT_MONTHS must be a whole number from 1 to 24.");
const timeZone = process.env.REPORT_TIMEZONE || "UTC";

const now = new Date();
const start = monthsBefore(now, months, timeZone);
const data = await loadReportData(adminDb(), now, timeZone, start);
const base = `griff-credits-${isoDay(start, timeZone)}-to-${isoDay(now, timeZone)}`;

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, `${base}.xlsx`), await buildExportWorkbook(data, password));
writeFileSync(
  join(outDir, `${base}.pdf`),
  await renderReportPdf(data, password, { periodName: "period", historyTitle: "History by customer (this period)" }),
);
// Counts only: job logs on a public repository are public.
console.log(`Exported ${data.weekLines.length} entries for ${data.customerCount} customers (${months} months) to ${outDir}/${base}.{xlsx,pdf}, password-protected.`);
console.log(`EXPORT_BASE=${base}`);
