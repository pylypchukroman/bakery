import { randomUUID } from "node:crypto";
import { and, between, desc, eq } from "drizzle-orm";
import { nameKey } from "../catalog/names";
import { getDb } from "../db/client";
import { customer, importBatch, order, orderLine, user } from "../db/schema";
import { ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import type { DateRange } from "./rules";
import { loadNameResolver, type CatalogMatch } from "./resolve";
import { readOrderSheet, type RowError, type SheetRow } from "./sheet";
import { ORDER_SOURCE_LABELS } from "./sources";
import { writeOrder, type Tx, type ValidOrder } from "./write";

export type { RowError, SheetColumn } from "./sheet";

/** Roles that may preview and import Order Sheets. */
const IMPORT_ROLES = ["org_admin", "production"] as const;

export type OrderSheetFile = { bytes: Uint8Array; fileName: string };

/** A problem with one Order (all rows with the same Customer and Delivery Date). */
export type OrderError = { customer: string; deliveryDate: string; rows: number[]; message: string };

/** A name in the sheet that matches no Customer or Product, and how many rows use it. */
export type UnknownName = { name: string; rowCount: number };

/** What importing the sheet would do, written nowhere. The import is possible only when `canImport`. */
export type OrderSheetPreview = {
  fileName: string;
  /** The file as a whole: not .xlsx, unreadable, too large, a required column missing. */
  fileErrors: string[];
  /** Rows that can't be read, by Excel row number. */
  rowErrors: RowError[];
  /** Orders whose rows contradict each other. */
  orderErrors: OrderError[];
  unknownCustomers: UnknownName[];
  unknownProducts: UnknownName[];
  created: number;
  replaced: number;
  unchanged: number;
  /** Orders that will be replaced although someone last changed them by hand. */
  handEditedReplaced: { orderId: string; customer: { id: string; name: string }; deliveryDate: string }[];
  /** The Delivery Dates the sheet covers; null when it has no readable rows. */
  dateRange: DateRange | null;
  lineCount: number;
  canImport: boolean;
};

/** One past import. `uploadedBy` is null if that user no longer exists. */
export type ImportBatch = {
  id: string;
  fileName: string;
  uploadedBy: { id: string; name: string } | null;
  importedAt: Date;
  created: number;
  replaced: number;
  unchanged: number;
  lineCount: number;
  dateRange: DateRange | null;
};

/** Reads and checks an Order Sheet against the caller's catalog and Orders. Writes nothing. */
export async function previewOrderSheet(ctx: RequestContext, file: OrderSheetFile): Promise<OrderSheetPreview> {
  requireRole(ctx, ...IMPORT_ROLES);
  const sheet = await readOrderSheet(file.bytes, file.fileName);
  const { preview } = await getDb().transaction((tx) => plan(tx, ctx, file.fileName, sheet));
  return preview;
}

/**
 * Imports an Order Sheet: creates or replaces every Order it contains, in one
 * transaction, and records an ImportBatch. Refuses, writing nothing, while the
 * preview shows any problem.
 */
export async function importOrderSheet(ctx: RequestContext, file: OrderSheetFile): Promise<ImportBatch> {
  requireRole(ctx, ...IMPORT_ROLES);
  const sheet = await readOrderSheet(file.bytes, file.fileName);
  const id = await getDb().transaction(async (tx) => {
    const { preview, writes } = await plan(tx, ctx, file.fileName, sheet);
    if (!preview.canImport) throw new ValidationError(refusal(preview));
    for (const valid of writes) await writeOrder(tx, ctx, valid, "import");
    const [batch] = await tx
      .insert(importBatch)
      .values({
        id: randomUUID(),
        organizationId: ctx.organizationId,
        fileName: file.fileName,
        uploadedByUserId: ctx.userId,
        created: preview.created,
        replaced: preview.replaced,
        unchanged: preview.unchanged,
        lineCount: preview.lineCount,
        dateFrom: preview.dateRange?.from,
        dateTo: preview.dateRange?.to,
      })
      .returning({ id: importBatch.id });
    return batch.id;
  });
  const [batch] = await readImports(ctx, id);
  return batch;
}

/** Past imports of the caller's Organization, newest first. */
export async function listImports(ctx: RequestContext): Promise<ImportBatch[]> {
  requireRole(ctx, ...IMPORT_ROLES);
  return readImports(ctx);
}

async function readImports(ctx: RequestContext, id?: string): Promise<ImportBatch[]> {
  const rows = await getDb()
    .select({
      id: importBatch.id,
      fileName: importBatch.fileName,
      userId: user.id,
      userName: user.name,
      importedAt: importBatch.importedAt,
      created: importBatch.created,
      replaced: importBatch.replaced,
      unchanged: importBatch.unchanged,
      lineCount: importBatch.lineCount,
      dateFrom: importBatch.dateFrom,
      dateTo: importBatch.dateTo,
    })
    .from(importBatch)
    .leftJoin(user, eq(user.id, importBatch.uploadedByUserId))
    .where(and(eq(importBatch.organizationId, ctx.organizationId), id ? eq(importBatch.id, id) : undefined))
    .orderBy(desc(importBatch.importedAt));
  return rows.map(({ userId, userName, dateFrom, dateTo, ...rest }) => ({
    ...rest,
    uploadedBy: userId && userName !== null ? { id: userId, name: userName } : null,
    dateRange: dateFrom && dateTo ? { from: dateFrom, to: dateTo } : null,
  }));
}

function refusal(preview: OrderSheetPreview): string {
  if (preview.fileErrors.length) return preview.fileErrors.join(" ");
  const parts: string[] = [];
  if (preview.rowErrors.length) parts.push(`${count(preview.rowErrors.length, "row error")}`);
  if (preview.orderErrors.length) parts.push(`${count(preview.orderErrors.length, "Order error")}`);
  if (preview.unknownCustomers.length) {
    parts.push(`unknown Customer names: ${preview.unknownCustomers.map((n) => n.name).join(", ")}`);
  }
  if (preview.unknownProducts.length) {
    parts.push(`unknown Product names: ${preview.unknownProducts.map((n) => n.name).join(", ")}`);
  }
  if (!parts.length) return "The Order Sheet has no Orders to import.";
  return `Nothing was imported. Fix these first: ${parts.join("; ")}.`;
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** The preview, plus the Orders to write if the import goes ahead. */
async function plan(
  tx: Tx,
  ctx: RequestContext,
  fileName: string,
  sheet: Awaited<ReturnType<typeof readOrderSheet>>,
): Promise<{ preview: OrderSheetPreview; writes: ValidOrder[] }> {
  const rowErrors = [...sheet.rowErrors];
  const resolve = await loadNameResolver(tx, ctx);
  const unknownCustomers = new Tally();
  const unknownProducts = new Tally();

  // Group rows into Orders by Customer and Delivery Date. Every row whose
  // Customer is known takes part in the Order checks, even one with a row error
  // or an unknown Product; only usable rows become Order Lines.
  type Group = { customer: { id: string; name: string }; deliveryDate: string; rows: CheckedRow[]; lines: ValidOrder["lines"]; source: SheetRow["source"]; orderRef: string | null };
  const groups = new Map<string, Group>();
  const groupFor = (customerRecord: CatalogMatch, deliveryDate: string) => {
    const key = `${customerRecord.id}|${deliveryDate}`;
    const group = groups.get(key) ?? { customer: { id: customerRecord.id, name: customerRecord.name }, deliveryDate, rows: [], lines: [], source: "other", orderRef: null };
    groups.set(key, group);
    return group;
  };
  for (const row of sheet.rows) {
    const customerRecord = resolve.customer(row.customerName);
    const productRecord = resolve.product(row.productName);
    let ok = true;
    if (!customerRecord) {
      unknownCustomers.add(row.customerName);
      ok = false;
    } else if (!customerRecord.active) {
      rowErrors.push({ row: row.row, column: "Customer", message: `${customerRecord.name} is inactive and can't be put on an Order.` });
      ok = false;
    }
    if (!productRecord) {
      unknownProducts.add(row.productName);
      ok = false;
    } else if (!productRecord.active) {
      rowErrors.push({ row: row.row, column: "Product", message: `${productRecord.name} is inactive and can't be put on an Order.` });
      ok = false;
    }
    if (!customerRecord) continue;
    const group = groupFor(customerRecord, row.deliveryDate);
    const hasRowError = !customerRecord.active || (productRecord !== undefined && !productRecord.active);
    group.rows.push({ ...row, productKey: productRecord ? productRecord.id : `name:${nameKey(row.productName)}`, hasRowError });
    if (!ok) continue;
    if (!group.lines.length) {
      group.source = row.source;
      group.orderRef = row.orderRef;
    }
    group.orderRef ??= row.orderRef;
    group.lines.push({ productId: productRecord!.id, quantity: row.quantity, notes: row.notes });
  }
  // Rows with a row error: list their unknown names too, so fixing the row
  // errors never reveals new problems, and let them take part in the Order checks.
  for (const row of sheet.rejectedRows) {
    const customerRecord = row.customerName ? resolve.customer(row.customerName) : undefined;
    const productRecord = row.productName ? resolve.product(row.productName) : undefined;
    if (row.customerName && !customerRecord) unknownCustomers.add(row.customerName);
    if (row.productName && !productRecord) unknownProducts.add(row.productName);
    if (!customerRecord || !row.deliveryDate) continue;
    groupFor(customerRecord, row.deliveryDate).rows.push({ ...row, productKey: productRecord?.id ?? null, hasRowError: true });
  }

  const orderErrors: OrderError[] = [];
  const candidates: ValidOrder[] = [];
  for (const group of groups.values()) {
    const errors = orderProblems(group.rows.sort((a, b) => a.row - b.row)).map(({ message, rows }) => ({
      customer: group.customer.name,
      deliveryDate: group.deliveryDate,
      rows,
      message,
    }));
    orderErrors.push(...errors);
    if (errors.length || !group.lines.length) continue;
    candidates.push({
      customerId: group.customer.id,
      deliveryDate: group.deliveryDate,
      source: group.source,
      orderRef: group.orderRef,
      lines: group.lines,
    });
  }

  const dates = sheet.rows.map((r) => r.deliveryDate).sort();
  const dateRange = dates.length ? { from: dates[0], to: dates.at(-1)! } : null;

  // Compare with the Orders already stored for the same Customers and Delivery Dates.
  const existing = dateRange ? await storedOrders(tx, ctx, dateRange) : new Map<string, StoredOrder>();
  const writes: ValidOrder[] = [];
  const handEditedReplaced: OrderSheetPreview["handEditedReplaced"] = [];
  let created = 0;
  let replaced = 0;
  let unchanged = 0;
  for (const candidate of candidates) {
    const stored = existing.get(`${candidate.customerId}|${candidate.deliveryDate}`);
    if (!stored) {
      created++;
      writes.push(candidate);
    } else if (sameOrder(stored, candidate)) {
      unchanged++;
    } else {
      replaced++;
      writes.push(candidate);
      if (stored.lastChangedVia === "manual") {
        handEditedReplaced.push({
          orderId: stored.id,
          customer: { id: candidate.customerId, name: stored.customerName },
          deliveryDate: candidate.deliveryDate,
        });
      }
    }
  }

  const preview: OrderSheetPreview = {
    fileName,
    fileErrors: sheet.fileErrors,
    rowErrors: rowErrors.sort((a, b) => a.row - b.row),
    orderErrors,
    unknownCustomers: unknownCustomers.list(),
    unknownProducts: unknownProducts.list(),
    created,
    replaced,
    unchanged,
    handEditedReplaced,
    dateRange,
    lineCount: candidates.reduce((n, c) => n + c.lines.length, 0),
    canImport: false,
  };
  preview.canImport =
    !preview.fileErrors.length &&
    !preview.rowErrors.length &&
    !preview.orderErrors.length &&
    !preview.unknownCustomers.length &&
    !preview.unknownProducts.length &&
    candidates.length > 0;
  return { preview, writes };
}

/**
 * One row of an Order, as the Order checks see it. `productKey` is the Product's
 * id, or its name key while the name is unknown; null when the row has no
 * usable Product. `source` is null when the row's Source is invalid.
 */
type CheckedRow = {
  row: number;
  productName: string | null;
  productKey: string | null;
  source: SheetRow["source"] | null;
  orderRef: string | null;
  hasRowError: boolean;
};

/**
 * Rows of one Order that contradict each other. Rows with a row error count
 * towards the Source and Order Ref checks, but not the duplicate-Product check:
 * the row error already says what to fix on that row.
 */
function orderProblems(rows: CheckedRow[]): { message: string; rows: number[] }[] {
  const problems: { message: string; rows: number[] }[] = [];
  const byProduct = Map.groupBy(
    rows.filter((r) => !r.hasRowError && r.productKey !== null),
    (r) => r.productKey,
  );
  for (const same of byProduct.values()) {
    if (same.length > 1) {
      problems.push({
        message: `${same[0].productName} appears ${same.length} times; give it one row.`,
        rows: same.map((r) => r.row),
      });
    }
  }
  const withSource = rows.filter((r) => r.source !== null);
  const sources = new Set(withSource.map((r) => r.source!));
  if (sources.size > 1) {
    const labels = [...sources].map((s) => ORDER_SOURCE_LABELS[s]).join(", ");
    problems.push({ message: `Rows have different Sources (${labels}); an Order has one Source.`, rows: withSource.map((r) => r.row) });
  }
  const refs = new Set(rows.flatMap((r) => (r.orderRef ? [r.orderRef] : [])));
  if (refs.size > 1) {
    problems.push({
      message: `Rows have different Order Refs (${[...refs].join(", ")}).`,
      rows: rows.filter((r) => r.orderRef).map((r) => r.row),
    });
  }
  return problems;
}

/** Counts names case- and space-insensitively, keeping the first spelling seen. */
class Tally {
  private names = new Map<string, UnknownName>();
  add(name: string) {
    const key = nameKey(name);
    const entry = this.names.get(key) ?? { name: name.trim(), rowCount: 0 };
    entry.rowCount++;
    this.names.set(key, entry);
  }
  list(): UnknownName[] {
    return [...this.names.values()].sort((a, b) => a.name.localeCompare(b.name));
  }
}

type StoredOrder = Omit<ValidOrder, "customerId" | "deliveryDate"> & {
  id: string;
  customerName: string;
  lastChangedVia: "manual" | "import";
};

/** The caller's Orders in the date range, with their lines, by "customerId|deliveryDate". */
async function storedOrders(tx: Tx, ctx: RequestContext, range: DateRange): Promise<Map<string, StoredOrder>> {
  const rows = await tx
    .select({
      id: order.id,
      customerId: order.customerId,
      customerName: customer.name,
      deliveryDate: order.deliveryDate,
      source: order.source,
      orderRef: order.orderRef,
      lastChangedVia: order.lastChangedVia,
      productId: orderLine.productId,
      quantity: orderLine.quantity,
      notes: orderLine.notes,
    })
    .from(order)
    .innerJoin(customer, eq(customer.id, order.customerId))
    .innerJoin(orderLine, eq(orderLine.orderId, order.id))
    .where(and(eq(order.organizationId, ctx.organizationId), between(order.deliveryDate, range.from, range.to)));
  const orders = new Map<string, StoredOrder>();
  for (const row of rows) {
    const key = `${row.customerId}|${row.deliveryDate}`;
    const stored = orders.get(key) ?? {
      id: row.id,
      customerName: row.customerName,
      source: row.source,
      orderRef: row.orderRef,
      lastChangedVia: row.lastChangedVia,
      lines: [],
    };
    stored.lines.push({ productId: row.productId, quantity: row.quantity, notes: row.notes });
    orders.set(key, stored);
  }
  return orders;
}

/** Same Source, Order Ref and lines (Product, quantity, notes), in any line order. */
function sameOrder(stored: StoredOrder, candidate: ValidOrder): boolean {
  if (stored.source !== candidate.source || stored.orderRef !== candidate.orderRef) return false;
  if (stored.lines.length !== candidate.lines.length) return false;
  const lines = new Map(stored.lines.map((l) => [l.productId, l]));
  return candidate.lines.every((l) => {
    const s = lines.get(l.productId);
    return s !== undefined && s.quantity === l.quantity && s.notes === l.notes;
  });
}
