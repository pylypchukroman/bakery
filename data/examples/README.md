# Example Order Sheets

Fictional data for development and tests. No real customers. Real bakery data goes in `data/samples/`, which git ignores.

## Files

- `orders-example.xlsx`: a valid Order Sheet.
  - 12 weeks of history (2026-09-28 to 2026-12-20, Monday to Saturday), plus a few Orders already in for 22 to 24 December.
  - 8 Customers and 10 Products, with Friday and Saturday peaks.
  - Built-in cases for the Forecast:
    - **Juniper & Oak Café** stops ordering after 2026-11-21.
    - **Bluegum Kitchen** starts on 2026-11-10, so it has a short history.
    - **Pebble Point Kiosk** (Saturdays only) grows about 4% a week.
    - **2026-11-03** is a public-holiday Tuesday: most Customers skip delivery and the hotel halves its order. It is a natural Exceptional Day.
    - About 3% of deliveries are skipped at random, and about 8% of Orders have a one-off extra Product.
  - In the upcoming dates, only some Orders are in, as they would be before the Order Cutoff.
- `orders-example-modified.xlsx`: `orders-example.xlsx` with one Order changed (Fernwood Café on 2026-12-01: first quantity raised by 5, last line removed). Re-importing it replaces exactly that Order.
- `orders-example-layout.xlsx`: a small valid sheet laid out loosely: a "Read me" sheet before the `Orders` sheet, shuffled columns, headers in odd case and spacing, an extra column, blank rows, and both a date cell and `yyyy-mm-dd` text dates. 2 Orders, 3 lines for Fernwood Café.
- `orders-example-errors.xlsx`: 12 rows. Each row's Notes column says what is wrong with it, or "Valid row". Use it to test import validation.
- `orders-example-no-quantity.xlsx`: two otherwise valid rows in a sheet with no `Quantity` column. It gives one file-level error.
- `orders-example-names.xlsx`: a small valid sheet (2 Orders, 4 lines) whose names differ from the catalog: Customer "Fernwood Cafe" (no accent) and Product "Sourdough" (twice, once as "sourdough "). It imports once they are matched to Fernwood Café and Sourdough Loaf.

## Format

The sheet named `Orders` is imported (any case); a workbook with a single sheet may name it anything. Other sheets are ignored. The first row holds the headers; headers are matched ignoring case and spaces, in any order, and unknown columns are ignored. Blank rows are ignored. Row numbers in error messages are the row numbers Excel shows.

One row is one Product on one Order. An Order is all rows with the same Customer and Delivery Date.

| Column | Required | Rule |
|---|---|---|
| Delivery Date | yes | A real date: an Excel date cell, or text written `yyyy-mm-dd`. Stored as a calendar date with no time: a date cell is read as the date it shows, with no timezone shift. |
| Customer | yes | A known Customer, or a name matched to one once. Case and leading and trailing spaces are ignored. |
| Product | yes | A known, active Product, or a name matched to one once, compared the same way. |
| Quantity | yes | A whole number greater than zero. |
| Source | yes | `Ordermentum`, `Phone`, `WhatsApp`, `Email` or `Other` (any case); the same for every row of one Order. |
| Order Ref | no | A reference from another system, such as an Ordermentum order number. At most one distinct value per Order. |
| Notes | no | Free text, kept per line. |

A Product may appear only once in an Order.

The preview reports every problem at once: file errors (such as a missing required column), row errors with the column and the Excel row number, and Order errors (the same Product twice, different Sources, different Order Refs). A row with a row error still counts towards its Order's Source and Order Ref checks, so fixing the rows doesn't reveal new errors. Any error blocks the whole import.

The preview lists each unknown Customer and Product name once, with how many rows use it. Staff match each one once: a Product name to an existing Product, a Customer name to an existing Customer or as a new Customer. The match is remembered for the whole Organization and used by every later import. Unmatched names block the import; nothing is skipped silently.

Files must be `.xlsx` and at most 5 MB.

Importing shows a preview first and writes nothing until confirmed. The import then saves everything in one step, or nothing if anything fails. Re-importing replaces the Source, Order Ref and lines of each Order (Customer + Delivery Date) the sheet contains, and leaves every other Order alone. It never duplicates them: an identical Order counts as unchanged. The preview warns about Orders that will be replaced after someone edited them by hand.

## Regenerating

```sh
python3 -m venv .venv && .venv/bin/pip install openpyxl
.venv/bin/python data/examples/generate_orders.py
```

The seed is fixed, so the output is the same every time. The app's tests read these files, and the development seed imports `orders-example.xlsx`.
