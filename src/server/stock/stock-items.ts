import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { cleanName, isForeignKeyViolation, isUniqueViolation, nameKey } from "../catalog/names";
import { getDb, type Queryable } from "../db/client";
import { purchaseOrderLine, stockCountLine, stockItem, supplier } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { ROLES } from "../organizations/roles";
import { assertNotInRecipes } from "../recipes";
// Deep imports, not the purchasing index: purchasing imports stock, and these two files don't.
import { getActiveSupplier } from "../purchasing/suppliers";
import { canSeePurchasing } from "../purchasing/values";
import { requireRole, type RequestContext } from "../request-context";
import { parseQuantity, plainDecimal, quantityWriting } from "./decimals";
import { COUNTED_DECIMALS, isStockItemKind, isStockUnit, type StockItemKind, type StockUnit } from "./values";

export type StockItem = {
  id: string;
  name: string;
  kind: StockItemKind;
  unit: StockUnit;
  active: boolean;
  /** The preferred Supplier the Purchase List orders this from, or null (always for a baker). */
  supplierId: string | null;
  supplierName: string | null;
  /** One pack, in `unit`, or null when not set (always for a baker). */
  packSize: string | null;
  /** The minimum to keep on the shelves, in `unit`; null only for a baker, who sees none of purchasing. */
  safetyStock: string | null;
};

export type StockItemPurchasing = {
  /** An active Supplier of the Organization, or null for none. */
  supplierId: string | null;
  /** As typed, in the Stock Item's unit; null for none. */
  packSize: string | null;
  /** As typed, in the Stock Item's unit. */
  safetyStock: string;
};

const columns = {
  id: stockItem.id,
  name: stockItem.name,
  kind: stockItem.kind,
  unit: stockItem.unit,
  active: stockItem.active,
  supplierId: stockItem.preferredSupplierId,
  supplierName: supplier.name,
  packSize: stockItem.packSize,
  safetyStock: stockItem.safetyStock,
};

function select(db: Queryable = getDb()) {
  return db.select(columns).from(stockItem).leftJoin(supplier, eq(supplier.id, stockItem.preferredSupplierId));
}

type Row = Omit<StockItem, "safetyStock"> & { safetyStock: string };

/**
 * Decimals as stored ("25.0000") written plainly ("25"). A baker sees none of purchasing, so
 * the preferred Supplier, pack size and Safety Stock read as null for them.
 */
function toStockItem(ctx: RequestContext, row: Row): StockItem {
  if (!canSeePurchasing(ctx.role)) return { ...row, supplierId: null, supplierName: null, packSize: null, safetyStock: null };
  return {
    ...row,
    packSize: row.packSize === null ? null : plainDecimal(row.packSize),
    safetyStock: plainDecimal(row.safetyStock),
  };
}

/** The Organization's Stock Items, active and inactive, by name. Every role may see them. */
export async function listStockItems(ctx: RequestContext): Promise<StockItem[]> {
  requireRole(ctx, ...ROLES);
  const rows = await select()
    .where(eq(stockItem.organizationId, ctx.organizationId))
    .orderBy(asc(stockItem.nameKey));
  return rows.map((row) => toStockItem(ctx, row));
}

export async function getStockItem(ctx: RequestContext, id: string): Promise<StockItem> {
  requireRole(ctx, ...ROLES);
  return read(ctx, id);
}

async function read(ctx: RequestContext, id: string, db: Queryable = getDb()): Promise<StockItem> {
  const [row] = await select(db).where(own(ctx, id));
  if (!row) throw new NotFoundError("Stock Item");
  return toStockItem(ctx, row);
}

/** The unit is chosen here and never changes: Stock Counts and Recipes keep quantities in it. */
export async function createStockItem(
  ctx: RequestContext,
  input: { name: string; kind: string; unit: string },
): Promise<StockItem> {
  requireRole(ctx, "org_admin");
  const name = validName(input.name);
  const kind = validKind(input.kind);
  const unit = validUnit(input.unit);
  await assertNameFree(ctx, name);
  try {
    const id = randomUUID();
    await getDb()
      .insert(stockItem)
      .values({ id, organizationId: ctx.organizationId, name, nameKey: nameKey(name), kind, unit });
    return await read(ctx, id);
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(name);
    throw error;
  }
}

export async function renameStockItem(ctx: RequestContext, id: string, newName: string): Promise<StockItem> {
  requireRole(ctx, "org_admin");
  const name = validName(newName);
  await assertNameFree(ctx, name, id);
  try {
    return await update(ctx, id, { name, nameKey: nameKey(name) });
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(name);
    throw error;
  }
}

export async function setStockItemKind(ctx: RequestContext, id: string, kind: string): Promise<StockItem> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, { kind: validKind(kind) });
}

/** Refused while any Recipe uses the Stock Item; the message names those Recipes' owners. */
export async function deactivateStockItem(ctx: RequestContext, id: string): Promise<StockItem> {
  requireRole(ctx, "org_admin");
  return getDb().transaction(async (tx) => {
    const [item] = await tx.select({ name: stockItem.name }).from(stockItem).where(own(ctx, id));
    if (!item) throw new NotFoundError("Stock Item");
    await assertNotInRecipes(tx, ctx, { componentKind: "stock_item", componentId: id, name: item.name });
    return update(ctx, id, { active: false }, tx);
  });
}

export async function reactivateStockItem(ctx: RequestContext, id: string): Promise<StockItem> {
  requireRole(ctx, "org_admin");
  return update(ctx, id, { active: true });
}

/**
 * Deletes the Stock Item for good. Refused while any Recipe, Stock Count or Purchase Order
 * has it, so stock history stays as it was.
 */
export async function deleteStockItem(ctx: RequestContext, id: string): Promise<void> {
  requireRole(ctx, "org_admin");
  const { name } = await read(ctx, id);
  try {
    await getDb().transaction(async (tx) => {
      await assertNotInRecipes(tx, ctx, { componentKind: "stock_item", componentId: id, name }, "deleting");
      const [counted] = await tx
        .select({ id: stockCountLine.id })
        .from(stockCountLine)
        .where(and(eq(stockCountLine.organizationId, ctx.organizationId), eq(stockCountLine.stockItemId, id)))
        .limit(1);
      if (counted) throw new ValidationError(`${name} is in a Stock Count, so it can't be deleted.`);
      const [ordered] = await tx
        .select({ id: purchaseOrderLine.id })
        .from(purchaseOrderLine)
        .where(and(eq(purchaseOrderLine.organizationId, ctx.organizationId), eq(purchaseOrderLine.stockItemId, id)))
        .limit(1);
      if (ordered) throw new ValidationError(`${name} is on a Purchase Order, so it can't be deleted.`);
      await tx.delete(stockItem).where(own(ctx, id));
    });
  } catch (error) {
    // A Stock Count or Purchase Order saved between the check and the delete: the database keeps the Stock Item.
    if (isForeignKeyViolation(error)) {
      throw new ValidationError(`${name} is in a Stock Count or on a Purchase Order, so it can't be deleted.`);
    }
    throw error;
  }
}

/**
 * Sets the preferred Supplier, pack size and Safety Stock, in the Stock Item's unit and to the
 * decimals it is counted and ordered in (whole pieces for "each"), so the Purchase List never
 * suggests a quantity the Purchase Order form refuses. The Supplier must be the Organization's and active, unless it is already this item's.
 */
export async function setStockItemPurchasing(
  ctx: RequestContext,
  id: string,
  input: StockItemPurchasing,
): Promise<StockItem> {
  requireRole(ctx, "org_admin");
  const item = await read(ctx, id);
  const places = COUNTED_DECIMALS[item.unit];
  const packSize = input.packSize === null ? null : parseQuantity(input.packSize, places, { zero: false });
  if (input.packSize !== null && packSize === null) throw badQuantity("The pack size", "more than 0", item.unit, places);
  const safetyStock = parseQuantity(input.safetyStock, places, { zero: true });
  if (safetyStock === null) throw badQuantity("The Safety Stock", "0 or more", item.unit, places);
  if (input.supplierId !== null && input.supplierId !== item.supplierId) {
    await getActiveSupplier(ctx, input.supplierId, "chosen as a Supplier");
  }
  return update(ctx, id, { preferredSupplierId: input.supplierId, packSize, safetyStock });
}

function badQuantity(what: string, range: string, unit: StockUnit, places: number): ValidationError {
  return new ValidationError(`${what}: enter ${range} ${unit}, ${quantityWriting(places)}.`);
}

/** The Stock Item with this id in the caller's Organization; another Organization's id matches nothing. */
function own(ctx: RequestContext, id: string) {
  return and(eq(stockItem.id, id), eq(stockItem.organizationId, ctx.organizationId));
}

async function update(
  ctx: RequestContext,
  id: string,
  values: Partial<typeof stockItem.$inferInsert>,
  db: Queryable = getDb(),
) {
  const updated = await db
    .update(stockItem)
    .set({ ...values, updatedAt: new Date() })
    .where(own(ctx, id))
    .returning({ id: stockItem.id });
  if (updated.length === 0) throw new NotFoundError("Stock Item");
  return read(ctx, id, db);
}

/** Throws if another Stock Item in the Organization already has this name (ignoring case and spaces). */
async function assertNameFree(ctx: RequestContext, name: string, exceptId?: string) {
  const [clash] = await getDb()
    .select({ id: stockItem.id, name: stockItem.name })
    .from(stockItem)
    .where(and(eq(stockItem.organizationId, ctx.organizationId), eq(stockItem.nameKey, nameKey(name))));
  if (clash && clash.id !== exceptId) throw nameTaken(clash.name);
}

function validName(raw: string): string {
  const name = cleanName(raw);
  if (!name) throw new ValidationError("Stock Item name can't be empty.");
  return name;
}

function validKind(raw: string): StockItemKind {
  if (!isStockItemKind(raw)) throw new ValidationError("A Stock Item is an Ingredient or Packaging.");
  return raw;
}

function validUnit(raw: string): StockUnit {
  if (!isStockUnit(raw)) throw new ValidationError("A Stock Item's unit is kg, l or each.");
  return raw;
}

function nameTaken(existingName: string): ValidationError {
  return new ValidationError(`A Stock Item named "${existingName}" already exists.`);
}
