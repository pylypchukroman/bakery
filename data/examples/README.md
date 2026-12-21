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
- `orders-example-errors.xlsx`: 12 rows. Each row's Notes column says what is wrong with it, or "Valid row". Use it to test import validation.

## Format

Only the `Orders` sheet is imported. One row is one Product on one Order. An Order is one Customer on one Delivery Date.

| Column | Required | Rule |
|---|---|---|
| Delivery Date | yes | A real date. |
| Customer | yes | The same spelling every time. Leading and trailing spaces are ignored. |
| Product | yes | A known Product, or a name matched to one once. Unmatched names block the import. |
| Quantity | yes | A whole number greater than zero. |
| Source | yes | `Ordermentum`, `Phone`, `WhatsApp`, `Email` or `Other`; the same for every row of one Order. |
| Order Ref | no | A reference from another system, such as an Ordermentum order number. |
| Notes | no | Free text. |

Re-importing replaces the lines of each Order (Customer + Delivery Date) the sheet contains. It never duplicates them.

## Regenerating

```sh
python3 -m venv .venv && .venv/bin/pip install openpyxl
.venv/bin/python data/examples/generate_orders.py
```

The seed is fixed, so the output is the same every time.
