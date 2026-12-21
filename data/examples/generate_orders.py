"""Generate the example Order Sheets in this folder.

All customers and quantities are fictional. The data is deterministic (fixed seed),
so re-running produces the same files.

Usage: python3 generate_orders.py   (needs openpyxl)
"""

import random
from datetime import date, timedelta
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

HERE = Path(__file__).parent
SEED = 20261222

HISTORY_START = date(2026, 9, 28)  # Monday
HISTORY_END = date(2026, 12, 20)  # Sunday: 12 full weeks
FUTURE_DATES = [date(2026, 12, 22), date(2026, 12, 23), date(2026, 12, 24)]
HOLIDAY = date(2026, 11, 3)  # public-holiday Tuesday: most cafés skip delivery

MON, TUE, WED, THU, FRI, SAT, SUN = range(7)

PRODUCTS = [
    "Sourdough Loaf",
    "Seeded Rye",
    "Baguette",
    "Ciabatta",
    "Focaccia",
    "Croissant",
    "Pain au Chocolat",
    "Almond Croissant",
    "Cinnamon Scroll",
    "Brioche Bun",
]

# name: delivery weekdays, base quantity per product, weekday multipliers,
#       first/last delivery date (None = whole period), main source
CUSTOMERS = {
    "Fernwood Café": dict(
        days=[MON, TUE, WED, THU, FRI, SAT],
        base={"Sourdough Loaf": 8, "Croissant": 24, "Pain au Chocolat": 12, "Almond Croissant": 6},
        mult={FRI: 1.2, SAT: 1.5},
        source="Ordermentum",
    ),
    "Little Lantern Espresso": dict(
        days=[MON, TUE, WED, THU, FRI],
        base={"Croissant": 30, "Pain au Chocolat": 10, "Cinnamon Scroll": 12},
        mult={MON: 0.8, FRI: 1.2},
        source="Ordermentum",
    ),
    "Copperleaf Hotel": dict(
        days=[MON, TUE, WED, THU, FRI, SAT],
        base={"Croissant": 60, "Brioche Bun": 40, "Baguette": 12, "Sourdough Loaf": 10},
        mult={SAT: 1.3},
        source="Ordermentum",
    ),
    "Saltbush Deli": dict(
        days=[TUE, THU, SAT],
        base={"Sourdough Loaf": 14, "Seeded Rye": 8, "Focaccia": 6, "Ciabatta": 10},
        mult={SAT: 1.4},
        source="WhatsApp",
    ),
    "Northgate Grocer": dict(
        days=[MON, WED, FRI],
        base={"Sourdough Loaf": 20, "Seeded Rye": 12, "Baguette": 15},
        mult={FRI: 1.3},
        source="Email",
    ),
    "Juniper & Oak Café": dict(
        days=[MON, TUE, WED, THU, FRI, SAT],
        base={"Croissant": 18, "Almond Croissant": 8, "Cinnamon Scroll": 8, "Focaccia": 4},
        mult={SAT: 1.4},
        last=date(2026, 11, 21),  # stops ordering: tests that the Forecast drops them
        source="Ordermentum",
    ),
    "Bluegum Kitchen": dict(
        days=[TUE, WED, THU, FRI, SAT],
        base={"Brioche Bun": 30, "Ciabatta": 12, "Sourdough Loaf": 6},
        mult={FRI: 1.2, SAT: 1.2},
        first=date(2026, 11, 10),  # new customer: tests short history
        source="Phone",
    ),
    "Pebble Point Kiosk": dict(
        days=[SAT],
        base={"Croissant": 20, "Pain au Chocolat": 15, "Cinnamon Scroll": 15},
        mult={},
        growth_per_week=0.04,  # weekend trade picks up towards summer
        source="Phone",
    ),
}

COLUMNS = ["Delivery Date", "Customer", "Product", "Quantity", "Source", "Order Ref", "Notes"]
WIDTHS = [14, 26, 20, 10, 14, 12, 48]

rng = random.Random(SEED)
order_ref_counter = 104200


def daterange(start, end):
    d = start
    while d <= end:
        yield d
        d += timedelta(days=1)


def order_ref(source):
    global order_ref_counter
    if source != "Ordermentum":
        return None
    order_ref_counter += 1
    return f"OM-{order_ref_counter}"


def lines_for(customer, spec, day):
    if day.weekday() not in spec["days"]:
        return []
    if spec.get("first") and day < spec["first"]:
        return []
    if spec.get("last") and day > spec["last"]:
        return []
    if day == HOLIDAY and customer != "Copperleaf Hotel":
        return []
    if rng.random() < 0.03:  # the odd skipped delivery
        return []

    weeks_in = (day - HISTORY_START).days / 7
    growth = 1 + spec.get("growth_per_week", 0) * weeks_in
    mult = spec["mult"].get(day.weekday(), 1.0) * growth
    if day == HOLIDAY:
        mult *= 0.5

    lines = []
    for product, base in spec["base"].items():
        qty = round(base * mult * rng.uniform(0.85, 1.15))
        if qty > 0:
            lines.append((product, qty))

    # occasional one-off extra product on the same Order
    if rng.random() < 0.08:
        extra = rng.choice([p for p in PRODUCTS if p not in spec["base"]])
        lines.append((extra, rng.choice([4, 6, 8, 10, 12])))
    return lines


def build_rows(dates, partial=False):
    rows = []
    for day in dates:
        for customer, spec in CUSTOMERS.items():
            if partial and rng.random() < 0.4:  # not every Order is in before the cutoff
                continue
            lines = lines_for(customer, spec, day)
            if not lines:
                continue
            source = spec["source"]
            ref = order_ref(source)
            note = None
            if day == HOLIDAY:
                note = "Public holiday: reduced order"
            for i, (product, qty) in enumerate(lines):
                rows.append([day, customer, product, qty, source, ref, note if i == 0 else None])
    return rows


def write_sheet(ws, rows, title="Orders"):
    ws.title = title
    ws.append(COLUMNS)
    header_fill = PatternFill("solid", fgColor="DDE7F0")
    for cell in ws[1]:
        cell.font = Font(bold=True)
        cell.fill = header_fill
    for row in rows:
        ws.append(row)
    for idx, width in enumerate(WIDTHS, start=1):
        ws.column_dimensions[get_column_letter(idx)].width = width
    for cell in ws["A"][1:]:
        if isinstance(cell.value, date):
            cell.number_format = "yyyy-mm-dd"
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions


def add_readme(wb):
    ws = wb.create_sheet("Read me")
    text = [
        "Example Order Sheet: fictional data for development and tests.",
        "",
        "Only the 'Orders' sheet is imported. One row = one Product on one Order.",
        "An Order is one Customer on one Delivery Date: all rows with the same Customer and Delivery Date belong to it.",
        "",
        "Delivery Date: a real date (yyyy-mm-dd). Required.",
        "Customer: the Customer's name, written the same way every time. Required.",
        "Product: the Product's name; names the app doesn't know yet must be matched once before import. Required.",
        "Quantity: whole number of pieces, greater than zero. Required.",
        "Source: Ordermentum, Phone, WhatsApp, Email or Other. Required; the same for every row of one Order.",
        "Order Ref: optional reference from another system, such as an Ordermentum order number.",
        "Notes: optional free text.",
        "",
        "Re-importing a sheet replaces the lines of each Order it contains; it never duplicates them.",
    ]
    for line in text:
        ws.append([line])
    ws["A1"].font = Font(bold=True)
    ws.column_dimensions["A"].width = 110


MODIFIED_DATE = date(2026, 12, 1)


def modify_one_order(rows, customer, day):
    positions = [i for i, r in enumerate(rows) if r[0] == day and r[1] == customer]
    assert len(positions) >= 2, "the modified Order needs at least two lines"
    rows = [list(r) for r in rows]
    rows[positions[0]][3] += 5
    del rows[positions[-1]]
    return rows


def write_layout_example(path):
    """A small valid sheet laid out loosely: tests that the reader tolerates it."""
    wb = Workbook()
    add_readme(wb)
    wb.move_sheet("Read me", offset=-1)  # the Orders sheet is not the first one
    ws = wb["Sheet"]
    ws.title = "Orders"
    # Shuffled columns, odd case and spacing, an extra column, no Order Ref or Notes.
    ws.append(["  customer ", "PRODUCT", "Delivery date", "Driver", "quantity", "source"])
    ws.append(["Fernwood Café", "Croissant", date(2026, 12, 22), "Sam", 24, "ORDERMENTUM"])
    ws.append([])
    ws.append(["fernwood café ", " croissant", "2026-12-23", "Sam", 20, "ordermentum"])
    ws.append(["Fernwood Café", "Sourdough Loaf", "2026-12-23", None, 8, "Ordermentum"])
    ws.append([None, None, None, None, None, None])
    ws["C2"].number_format = "yyyy-mm-dd"
    wb.save(path)


def write_no_quantity_example(path):
    """Valid rows, but the required Quantity column is missing: one file-level error."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Orders"
    ws.append(["Delivery Date", "Customer", "Product", "Source", "Order Ref", "Notes"])
    ws.append([date(2026, 12, 22), "Fernwood Café", "Croissant", "Ordermentum", "OM-200001", None])
    ws.append([date(2026, 12, 22), "Fernwood Café", "Sourdough Loaf", "Ordermentum", "OM-200001", None])
    ws["A2"].number_format = ws["A3"].number_format = "yyyy-mm-dd"
    wb.save(path)


def main():
    history = build_rows(daterange(HISTORY_START, HISTORY_END))
    upcoming = build_rows(FUTURE_DATES, partial=True)

    wb = Workbook()
    write_sheet(wb.active, history + upcoming)
    add_readme(wb)
    wb.save(HERE / "orders-example.xlsx")

    # The same sheet after one Order changed: Fernwood Café on MODIFIED_DATE has
    # its first quantity raised and its last line removed. Every other row is identical.
    modified = modify_one_order(history + upcoming, "Fernwood Café", MODIFIED_DATE)
    wb = Workbook()
    write_sheet(wb.active, modified)
    add_readme(wb)
    wb.save(HERE / "orders-example-modified.xlsx")

    errors = [
        [date(2026, 12, 22), "Fernwood Café", "Croissant", 24, "Ordermentum", "OM-200001", "Valid row"],
        [date(2026, 12, 22), "Fernwood Café", "Sourdough", 8, "Ordermentum", "OM-200001", "Unknown product name: must be matched to Sourdough Loaf"],
        [date(2026, 12, 22), "Fernwood Café", "Croissant", 6, "Ordermentum", "OM-200001", "Same Product twice in one Order"],
        [date(2026, 12, 22), "Saltbush Deli", "Focaccia", "six", "WhatsApp", None, "Quantity is not a number"],
        [date(2026, 12, 22), "Saltbush Deli", "Ciabatta", -4, "WhatsApp", None, "Quantity is not greater than zero"],
        [date(2026, 12, 22), "Saltbush Deli", "Seeded Rye", 8, "Phone", None, "Source differs from the rest of this Order"],
        [date(2026, 12, 23), None, "Baguette", 12, "Email", None, "Customer is missing"],
        ["next Tuesday", "Northgate Grocer", "Baguette", 15, "Email", None, "Delivery Date is not a date"],
        [date(2026, 12, 23), "Northgate Grocer", "Seeded Rye", 12.5, "Email", None, "Quantity is not a whole number"],
        [date(2026, 12, 23), "Northgate Grocer", "Sourdough Loaf", 20, "Fax", None, "Source is not one of the allowed values"],
        [date(2026, 12, 23), "Northgate Grocer ", "Sourdough Loaf", 20, "Email", None, "Customer name has a trailing space: should still match Northgate Grocer"],
        [date(2026, 12, 23), "Bluegum Kitchen", "Brioche Bun", 30, "Phone", None, "Valid row"],
    ]
    wb = Workbook()
    write_sheet(wb.active, errors)
    wb.save(HERE / "orders-example-errors.xlsx")

    write_layout_example(HERE / "orders-example-layout.xlsx")
    write_no_quantity_example(HERE / "orders-example-no-quantity.xlsx")

    # A valid sheet whose names differ from the catalog's: they must be matched once.
    names = [
        [date(2026, 12, 22), "Fernwood Cafe", "Croissant", 24, "Ordermentum", "OM-200002", "Customer name without the accent: match to Fernwood Café"],
        [date(2026, 12, 22), "Fernwood Cafe", "Sourdough", 8, "Ordermentum", "OM-200002", "Unknown product name: match to Sourdough Loaf"],
        [date(2026, 12, 23), "Bluegum Kitchen", "sourdough ", 6, "Phone", None, "Same unknown name, other case and a trailing space"],
        [date(2026, 12, 23), "Bluegum Kitchen", "Brioche Bun", 30, "Phone", None, "Valid row"],
    ]
    wb = Workbook()
    write_sheet(wb.active, names)
    wb.save(HERE / "orders-example-names.xlsx")

    print(f"orders-example.xlsx: {len(history)} history rows, {len(upcoming)} upcoming rows")
    print(f"orders-example-errors.xlsx: {len(errors)} rows")


if __name__ == "__main__":
    main()
