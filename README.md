# BillSift — Offline PDF Invoice & Receipt Matcher for Bank CSVs

**Find missing receipts before your accountant does.** Match PDF invoices to bank statement CSVs, review ambiguous charges, and export the originals in a ZIP. Runs on your computer, with no sign-up, bank connection, inbox access, or subscription.

[中文使用说明](README.zh-CN.md) · [Open the single-file download](BillSift.html) · [Example bank statement](samples/statement.csv) · [MIT license](LICENSE)

**中文**　免费开源的本地发票对账工具。用银行流水 CSV 匹配订阅发票 PDF，查漏票、同额冲突和公司抬头疑点。支持 Wise 风格流水。

![Example statement showing five paired expenses, three to review and two missing receipts](docs/example.svg)

## Try it without installing anything

1. Open [BillSift.html](BillSift.html) on GitHub and click **Download raw file** in the file toolbar. Or use **Code → Download ZIP** and extract the archive.
2. Open the downloaded HTML file in desktop Chrome or Edge. The first screen contains fictional transactions. Use the language button for English or Chinese.
3. Select **Review** and inspect the GitHub receipt. The amount is right, but the sample buyer ID is missing. Check **Notion** for a charge with two matching documents.
4. Select **Import files** to replace the example with a UTF-8 statement CSV and text PDFs. Verify the expense sign and date order before accepting matches.

## Why counting files fails

The included sample has ten expenses and nine PDFs. **Two charges lack a matching document.** Two different PDFs could both belong to one Notion charge. The tool flags that conflict so you can inspect the originals.

| Sample result | What to do |
| --- | --- |
| 5 paired | Check the proposed originals and confirm or correct them. |
| 3 for review | Inspect a missing buyer ID, a foreign-currency amount and two same-total candidates. |
| 2 missing | Check unreadable files first, then use the email draft to request the invoice. Nothing is sent automatically. |

To reproduce the sample from scratch, import [statement.csv](samples/statement.csv) and all nine PDFs from [samples](samples). Enter `Moss Studio` and `DEMO-7788` on separate lines. Use negative expenses, day-first dates and a two-day window. One refund is skipped.

## Your statement

```csv
Date,Merchant,Amount,Currency
2026-11-25,GitHub,-10.00,USD
2026-11-22,Figma,-16.00,USD
```

- Use signed numbers, three-letter currencies and an explicit date column. ISO dates avoid ambiguity. Select positive expenses for cards that record charges as positive.
- Wise-style columns include `TransferWise ID`, `Merchant`, `Description`, `Exchange To` and `Exchange To Amount`. Verify what those fields mean in your export. A foreign-currency candidate always needs review.
- The matcher checks exact amounts and currency, merchant names or aliases, date proximity and optional buyer text. It skips identical PDF copies and flags shared candidates. Matching text does not prove that a tax ID belongs to the buyer.
- One batch accepts a CSV up to 2 MiB, 2,000 expenses, and up to 150 PDFs of 12 MiB each, 60 MiB total.

## Save and hand off

Use **Save / Resume** for your own work. The unencrypted `.billsift` file contains the statement, documents and saved decisions. Keep it private. Reopen it with the same edition.

**Export ZIP** creates a ledger, missing and review lists, an unused-file list and numbered PDF copies. Select **Only include manually confirmed PDFs** to omit automatic suggestions from the attachments. The full ledger still contains excluded rows, notes and original file names. Inspect the archive before sharing.

## Optional Python edition

For more complex text layouts, use Python 3.10+ and a local `pdftotext` executable from Poppler or Xpdf. The Python code uses only the standard library. On Windows you can also double-click `start.cmd`.

```sh
python app.py
```

Use one tab at the printed loopback address. The local server processes one batch at a time. Stop it with Ctrl+C. Do not expose it to other machines. PDFs are written to a temporary directory for extraction. If the executable is missing, real PDFs require manual linking.

To run the batch check without a server, choose a new ZIP path:

```sh
python check.py samples/statement.csv samples sample-report.zip --buyer "Moss Studio" --buyer DEMO-7788
```

## Limits and privacy

The portable reader supports simple text and some compressed streams. The Python edition reads the first five pages. Scans need separate OCR. Custom fonts, ambiguous dates, unlabeled totals or a bare dollar sign may prevent a match. Missing means no usable match was found. Always verify originals. BillSift cannot retrieve invoices from vendors, verify authenticity or determine tax compliance.

Use trusted PDFs and your own project files. The portable file makes no automatic external requests. Optional billing guides open the vendor's website when clicked. Never post real statements, invoice PDFs, saved projects or exported ZIPs in issues. Share a synthetic example instead.

## Develop

Edit the source files, then rebuild the portable HTML. Node.js 20+ is used only for the JavaScript tests.

```sh
python build.py
python -m unittest
node test_portable.js
```

[MIT](LICENSE). All bundled statements and invoices are synthetic. BillSift is independent of the named vendors.
