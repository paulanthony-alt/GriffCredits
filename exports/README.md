# Data exports

The **Export data** workflow (Actions → Export data → Run workflow) saves
everything logged in the chosen period here, as two files named after the
dates they cover, e.g. `griff-credits-2026-10-15-to-2026-12-15`:

- **`.xlsx`**: an Excel workbook with three sheets:
  - **Summary**: the totals for the period.
  - **Activity**: every load, spend and undo, with who did it.
  - **Balances**: who has what credit at the time of the export.
- **`.pdf`**: the same information as a printable report.

## Opening them

Both files are **locked with your backup password** (the `BACKUP_PASSWORD`
secret). This repository is public, so anyone can download these files. They
are encrypted (AES-256) so that without the password they're unreadable.

1. Click the file above, then the **Download raw file** button (⬇).
2. Open it and type the backup password when asked.
   - **PDF**: any PDF app (Preview, Adobe Reader, Chrome, the Files app on a phone).
   - **Excel**: Microsoft Excel (computer, phone app or Excel on the web via
     OneDrive), or LibreOffice. Google Sheets and Apple Numbers **can't** open
     password-protected Excel files. Open it in Excel and save an unlocked
     copy somewhere private if you need it there.

Never change `BACKUP_PASSWORD`: these files keep the password they were made with.
