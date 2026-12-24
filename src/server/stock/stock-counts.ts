import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { isUniqueViolation } from "../catalog/names";
import { getDb, type Queryable } from "../db/client";
import { NotFoundError, ValidationError } from "../errors";
import { getOrganization } from "../organizations";
import { stockCount, stockCountLine, stockItem } from "../db/schema";
import { ROLES } from "../organizations/roles";
import { requireRole, type RequestContext } from "../request-context";
import type { StockUnit } from "./values";

/** Decimals a counted quantity may have, by unit. */
const COUNT_DECIMALS: Record<StockUnit, number> = { kg: 3, l: 3, each: 2 };

/** A Stock Item's most recent counted quantity, and the date of that Stock Count. */
export type LatestCount = { stockItemId: string; name: string; unit: StockUnit; quantity: string; date: string };

export type StockCountSummary = { id: string; date: string; itemCount: number };
export type StockCountLine = { stockItemId: string; name: string; unit: StockUnit; quantity: string };
export type StockCount = { id: string; date: string; lines: StockCountLine[] };

/** Roles that record and see Stock Counts. Latest counts on /stock are for every role. */
const COUNT_ROLES = ["org_admin", "production"] as const;

export type StockCountInput = {
  /** Set to edit that Stock Count; leave out to record a new one. */
  id?: string;
  /** yyyy-mm-dd; the count is taken at the end of this date. */
  date: string;
  /** Only the Stock Items counted this time; quantities as typed, in each Stock Item's unit. */
  lines: { stockItemId: string; quantity: string }[];
};

/** The Organization's Stock Counts, newest first, with how many Stock Items each counted. */
export async function listStockCounts(ctx: RequestContext): Promise<StockCountSummary[]> {
  requireRole(ctx, ...COUNT_ROLES);
  return getDb()
    .select({ id: stockCount.id, date: stockCount.date, itemCount: count(stockCountLine.id) })
    .from(stockCount)
    .leftJoin(stockCountLine, eq(stockCountLine.stockCountId, stockCount.id))
    .where(eq(stockCount.organizationId, ctx.organizationId))
    .groupBy(stockCount.id)
    .orderBy(desc(stockCount.date));
}

export async function getStockCount(ctx: RequestContext, id: string): Promise<StockCount> {
  requireRole(ctx, ...COUNT_ROLES);
  const [head] = await getDb().select({ id: stockCount.id, date: stockCount.date }).from(stockCount).where(ownCount(ctx, id));
  if (!head) throw new NotFoundError("Stock Count");
  const lines = await getDb()
    .select({
      stockItemId: stockCountLine.stockItemId,
      name: stockItem.name,
      unit: stockItem.unit,
      quantity: stockCountLine.quantity,
    })
    .from(stockCountLine)
    .innerJoin(stockItem, eq(stockItem.id, stockCountLine.stockItemId))
    .where(eq(stockCountLine.stockCountId, id))
    .orderBy(asc(stockItem.nameKey));
  return { ...head, lines: lines.map((line) => ({ ...line, quantity: plainDecimal(line.quantity) })) };
}

/**
 * Records a new Stock Count, or replaces the date and lines of an existing one.
 * At most one Stock Count per date; the date can't be after today in the Organization's timezone.
 */
export async function saveStockCount(ctx: RequestContext, input: StockCountInput): Promise<{ id: string }> {
  requireRole(ctx, ...COUNT_ROLES);
  await assertCountDate(ctx, input.date);
  const id = input.id ?? randomUUID();
  try {
    await getDb().transaction(async (tx) => {
      if (input.id) {
        const updated = await tx
          .update(stockCount)
          .set({ date: input.date, updatedAt: new Date() })
          .where(ownCount(ctx, input.id))
          .returning({ id: stockCount.id });
        if (updated.length === 0) throw new NotFoundError("Stock Count");
      } else {
        await tx.insert(stockCount).values({ id, organizationId: ctx.organizationId, date: input.date });
      }
      const lines = await checkedLines(ctx, tx, id, input.lines);
      await tx.delete(stockCountLine).where(eq(stockCountLine.stockCountId, id));
      await tx.insert(stockCountLine).values(
        lines.map((line) => ({
          id: randomUUID(),
          organizationId: ctx.organizationId,
          stockCountId: id,
          stockItemId: line.stockItemId,
          quantity: line.quantity,
        })),
      );
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw dateTaken(input.date);
    throw error;
  }
  return { id };
}

async function assertCountDate(ctx: RequestContext, date: string) {
  if (!isRealDate(date)) throw new ValidationError("The count date must be a real date (yyyy-mm-dd).");
  const { timezone } = await getOrganization(ctx);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  if (date > today) throw new ValidationError("The count date can't be after today.");
}

/**
 * The lines with quantities checked and normalised. Stock Items must be the Organization's own,
 * appear once, and be active unless this Stock Count already holds them.
 */
async function checkedLines(ctx: RequestContext, tx: Queryable, countId: string, lines: StockCountInput["lines"]) {
  if (lines.length === 0) throw new ValidationError("Enter a quantity for at least one Stock Item.");
  const ids = [...new Set(lines.map((l) => l.stockItemId))];
  const found = await tx
    .select({ id: stockItem.id, name: stockItem.name, unit: stockItem.unit, active: stockItem.active })
    .from(stockItem)
    .where(and(eq(stockItem.organizationId, ctx.organizationId), inArray(stockItem.id, ids)));
  const items = new Map(found.map((item) => [item.id, item]));
  const alreadyCounted = new Set(
    (
      await tx
        .select({ id: stockCountLine.stockItemId })
        .from(stockCountLine)
        .where(eq(stockCountLine.stockCountId, countId))
    ).map((row) => row.id),
  );
  const seen = new Set<string>();
  return lines.map((line) => {
    const item = items.get(line.stockItemId);
    if (!item) throw new NotFoundError("Stock Item");
    if (seen.has(item.id)) throw new ValidationError(`${item.name} is on the count twice.`);
    seen.add(item.id);
    if (!item.active && !alreadyCounted.has(item.id)) {
      throw new ValidationError(`${item.name} is inactive and can't be counted.`);
    }
    const quantity = countQuantity(line.quantity, COUNT_DECIMALS[item.unit]);
    if (quantity === null) {
      const places = COUNT_DECIMALS[item.unit];
      throw new ValidationError(`${item.name}: enter 0 or more ${item.unit}, with at most ${places} decimals.`);
    }
    return { stockItemId: item.id, quantity };
  });
}

/** A quantity of 0 or more written as plain digits with at most `places` decimals, else null. */
function countQuantity(raw: string, places: number): string | null {
  const text = raw.trim();
  const pattern = new RegExp(`^\\d{1,9}(\\.\\d{1,${places}})?$`);
  return pattern.test(text) ? text : null;
}

/** A real calendar date written yyyy-mm-dd. */
function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function dateTaken(date: string): ValidationError {
  return new ValidationError(`There is already a Stock Count for ${date}. Edit that one instead.`);
}

/** Deletes a Stock Count; each Stock Item it counted falls back to its previous count. */
export async function deleteStockCount(ctx: RequestContext, id: string): Promise<void> {
  requireRole(ctx, ...COUNT_ROLES);
  const deleted = await getDb().delete(stockCount).where(ownCount(ctx, id)).returning({ id: stockCount.id });
  if (deleted.length === 0) throw new NotFoundError("Stock Count");
}

/** The Stock Count with this id in the caller's Organization; another Organization's id matches nothing. */
function ownCount(ctx: RequestContext, id: string) {
  return and(eq(stockCount.id, id), eq(stockCount.organizationId, ctx.organizationId));
}

/** For each Stock Item that has ever been counted, its latest count; by name. Every role may see them. */
export async function latestCounts(ctx: RequestContext): Promise<LatestCount[]> {
  requireRole(ctx, ...ROLES);
  const rows = await getDb()
    .selectDistinctOn([stockCountLine.stockItemId], {
      stockItemId: stockCountLine.stockItemId,
      name: stockItem.name,
      nameKey: stockItem.nameKey,
      unit: stockItem.unit,
      quantity: stockCountLine.quantity,
      date: stockCount.date,
    })
    .from(stockCountLine)
    .innerJoin(stockCount, eq(stockCount.id, stockCountLine.stockCountId))
    .innerJoin(stockItem, eq(stockItem.id, stockCountLine.stockItemId))
    .where(eq(stockCountLine.organizationId, ctx.organizationId))
    .orderBy(asc(stockCountLine.stockItemId), desc(stockCount.date));
  return rows
    .sort((a, b) => a.nameKey.localeCompare(b.nameKey))
    .map((row) => ({
      stockItemId: row.stockItemId,
      name: row.name,
      unit: row.unit,
      quantity: plainDecimal(row.quantity),
      date: row.date,
    }));
}

/** "12.5000" → "12.5", "0.0000" → "0". */
function plainDecimal(stored: string): string {
  return stored.includes(".") ? stored.replace(/\.?0+$/, "") : stored;
}
