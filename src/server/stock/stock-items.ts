import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { cleanName, isUniqueViolation, nameKey } from "../catalog/names";
import { getDb, type Queryable } from "../db/client";
import { stockItem } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { ROLES } from "../organizations/roles";
import { assertNotInRecipes } from "../recipes";
import { requireRole, type RequestContext } from "../request-context";
import { isStockItemKind, isStockUnit, type StockItemKind, type StockUnit } from "./values";

export type StockItem = { id: string; name: string; kind: StockItemKind; unit: StockUnit; active: boolean };

const columns = {
  id: stockItem.id,
  name: stockItem.name,
  kind: stockItem.kind,
  unit: stockItem.unit,
  active: stockItem.active,
};

/** The Organization's Stock Items, active and inactive, by name. Every role may see them. */
export async function listStockItems(ctx: RequestContext): Promise<StockItem[]> {
  requireRole(ctx, ...ROLES);
  return getDb()
    .select(columns)
    .from(stockItem)
    .where(eq(stockItem.organizationId, ctx.organizationId))
    .orderBy(asc(stockItem.nameKey));
}

export async function getStockItem(ctx: RequestContext, id: string): Promise<StockItem> {
  requireRole(ctx, ...ROLES);
  const [row] = await getDb().select(columns).from(stockItem).where(own(ctx, id));
  if (!row) throw new NotFoundError("Stock Item");
  return row;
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
    const [row] = await getDb()
      .insert(stockItem)
      .values({ id: randomUUID(), organizationId: ctx.organizationId, name, nameKey: nameKey(name), kind, unit })
      .returning(columns);
    return row;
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
  const [row] = await db
    .update(stockItem)
    .set({ ...values, updatedAt: new Date() })
    .where(own(ctx, id))
    .returning(columns);
  if (!row) throw new NotFoundError("Stock Item");
  return row;
}

/** Throws if another Stock Item in the Organization already has this name (ignoring case and spaces). */
async function assertNameFree(ctx: RequestContext, name: string, exceptId?: string) {
  const [clash] = await getDb()
    .select(columns)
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
