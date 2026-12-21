import readXlsxFile from "read-excel-file/node";
import { isDeliveryDate, isValidQuantity, optionalText, parseOrderSource } from "./rules";
import { ORDER_SOURCE_LABELS, type OrderSource } from "./sources";

// Order Sheet reading: file bytes in, typed rows and problems out. The xlsx
// library stays inside this file; nothing it returns leaks out.

/** About 5 MB: years of history fit easily (the 12-week example is ~40 KB). */
export const MAX_SHEET_BYTES = 5 * 1024 * 1024;

/** The Order Sheet's columns, as written in the header row. */
export const SHEET_COLUMNS = ["Delivery Date", "Customer", "Product", "Quantity", "Source", "Order Ref", "Notes"] as const;
export type SheetColumn = (typeof SHEET_COLUMNS)[number];
const REQUIRED: SheetColumn[] = ["Delivery Date", "Customer", "Product", "Quantity", "Source"];

/** One problem with one row; `row` is the row number shown in Excel. */
export type RowError = { row: number; column: SheetColumn | null; message: string };

/** A row whose cells all parsed. Names are trimmed but not yet resolved to Customers or Products. */
export type SheetRow = {
  row: number;
  deliveryDate: string;
  customerName: string;
  productName: string;
  quantity: number;
  source: OrderSource;
  orderRef: string | null;
  notes: string | null;
};

/**
 * A row with a row error that still names a Customer or Product: the cells that
 * did parse, so the preview can list its unknown names and, when it has a
 * Customer and Delivery Date, the Order checks can still see it.
 */
export type RejectedRow = Pick<SheetRow, "row" | "orderRef"> & {
  deliveryDate: string | null;
  customerName: string | null;
  productName: string | null;
  source: OrderSource | null;
};

export type SheetReadResult = {
  /** Problems with the file as a whole; when there are any, the other lists are empty. */
  fileErrors: string[];
  rows: SheetRow[];
  rowErrors: RowError[];
  rejectedRows: RejectedRow[];
};

type Cell = string | number | boolean | Date | null;

export async function readOrderSheet(bytes: Uint8Array, fileName: string): Promise<SheetReadResult> {
  const fail = (message: string): SheetReadResult => ({ fileErrors: [message], rows: [], rowErrors: [], rejectedRows: [] });

  if (!/\.xlsx$/i.test(fileName.trim())) return fail("Only .xlsx files can be imported. Save the Order Sheet as an Excel workbook (.xlsx).");
  if (bytes.byteLength > MAX_SHEET_BYTES) return fail("The file is larger than 5 MB. Split it or remove unused sheets and try again.");

  let sheets: { sheet: string; data: Cell[][] }[];
  try {
    sheets = (await readXlsxFile(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))) as typeof sheets;
  } catch {
    return fail("The file couldn't be read as an Excel workbook. Re-export it as .xlsx and try again.");
  }

  const sheet = sheets.find((s) => s.sheet.trim().toLowerCase() === "orders") ?? (sheets.length === 1 ? sheets[0] : null);
  if (!sheet) return fail('The workbook has several sheets and none is named "Orders".');

  const [header = [], ...body] = sheet.data;
  const columns = columnPositions(header);
  const missing = REQUIRED.filter((c) => columns[c] === undefined);
  if (missing.length) {
    return fail(`The sheet is missing the required column${missing.length > 1 ? "s" : ""} ${missing.join(", ")}.`);
  }

  const rows: SheetRow[] = [];
  const rowErrors: RowError[] = [];
  const rejectedRows: RejectedRow[] = [];
  body.forEach((cells, index) => {
    if (cells.every(isBlank)) return;
    const row = index + 2;
    const cell = (column: SheetColumn) => {
      const at = columns[column];
      return at === undefined ? null : (cells[at] ?? null);
    };
    const errors: RowError[] = [];
    const problem = (column: SheetColumn, message: string) => errors.push({ row, column, message });

    const deliveryDate = parseDate(cell("Delivery Date"));
    if (deliveryDate === undefined) problem("Delivery Date", "Delivery Date is missing.");
    else if (deliveryDate === null) problem("Delivery Date", "Delivery Date must be a date (a date cell or yyyy-mm-dd).");

    const customerName = optionalText(textOf(cell("Customer")));
    if (!customerName) problem("Customer", "Customer is missing.");
    const productName = optionalText(textOf(cell("Product")));
    if (!productName) problem("Product", "Product is missing.");

    const quantity = parseQuantity(cell("Quantity"));
    if (typeof quantity === "string") problem("Quantity", quantity);

    const sourceText = optionalText(textOf(cell("Source")));
    const source = sourceText ? parseOrderSource(sourceText) : null;
    if (!sourceText) problem("Source", "Source is missing.");
    else if (!source) problem("Source", `Source must be one of ${Object.values(ORDER_SOURCE_LABELS).join(", ")}.`);

    const orderRef = optionalText(textOf(cell("Order Ref")));
    if (errors.length) {
      rowErrors.push(...errors);
      if (customerName || productName) {
        rejectedRows.push({ row, deliveryDate: deliveryDate ?? null, customerName, productName, source, orderRef });
      }
      return;
    }
    rows.push({
      row,
      deliveryDate: deliveryDate!,
      customerName: customerName!,
      productName: productName!,
      quantity: quantity as number,
      source: source!,
      orderRef,
      notes: optionalText(textOf(cell("Notes"))),
    });
  });
  return { fileErrors: [], rows, rowErrors, rejectedRows };
}

/** Header positions, matched ignoring case and spaces; unknown headers are ignored. */
function columnPositions(header: Cell[]): Partial<Record<SheetColumn, number>> {
  const key = (text: string) => text.replace(/\s+/g, "").toLowerCase();
  const wanted = new Map(SHEET_COLUMNS.map((c) => [key(c), c]));
  const positions: Partial<Record<SheetColumn, number>> = {};
  header.forEach((cell, index) => {
    const column = wanted.get(key(textOf(cell) ?? ""));
    if (column && positions[column] === undefined) positions[column] = index;
  });
  return positions;
}

function isBlank(cell: Cell): boolean {
  return cell === null || (typeof cell === "string" && cell.trim() === "");
}

function textOf(cell: Cell): string | null {
  if (cell === null) return null;
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  return String(cell);
}

/** yyyy-mm-dd; undefined when blank, null when it isn't a date. Date cells have no timezone: read them as written. */
function parseDate(cell: Cell): string | null | undefined {
  if (isBlank(cell)) return undefined;
  if (cell instanceof Date) return Number.isNaN(cell.getTime()) ? null : cell.toISOString().slice(0, 10);
  const text = String(cell).trim();
  return isDeliveryDate(text) ? text : null;
}

/** The quantity, or the reason it isn't one. */
function parseQuantity(cell: Cell): number | string {
  if (isBlank(cell)) return "Quantity is missing.";
  const value = typeof cell === "number" ? cell : typeof cell === "string" && cell.trim() !== "" ? Number(cell.trim()) : NaN;
  if (Number.isNaN(value)) return "Quantity must be a number.";
  if (!Number.isInteger(value)) return "Quantity must be a whole number.";
  if (!isValidQuantity(value)) return "Quantity must be greater than zero.";
  if (value > 2_147_483_647) return "Quantity is too large.";
  return value;
}
