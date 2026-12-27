import { sql } from "drizzle-orm";
import { addDays, todayIn } from "../dates";
import { getDb } from "../db/client";
import { prep, product, recipeLine } from "../db/schema";
import { getOrganization } from "../organizations";
import { ROLES } from "../organizations/roles";
import { requireRole, type RequestContext } from "../request-context";
import { plainDecimal } from "./decimals";
import { listStockLevels, type StockLevel } from "./levels";
import { type StockItemKind, type StockUnit } from "./values";

// Stock on Hand today, calculated on every read and never stored (ADR-0004, ADR-0005): a Stock Item's
// latest Stock Count (dated up to today) minus its usage since, plus the Purchase Orders received
// after that count's date and up to today. Until the Production Plan exists, usage is the Orders
// delivered after that count's date and up to today, multiplied through Recipes. The arithmetic
// lives in levels.ts, shared with the Purchase List so the two pages can't disagree.
//
// "Used since" is rounded once to the unit's display decimals and "on hand" is the count plus
// received minus that rounded figure, so the numbers on screen always add up (received quantities
// are already at the unit's decimals). Whether the Stock Item is short is decided before rounding.
//
// Projected Stock on Hand runs on to the end of the horizon (today + 7 days), charging each day
// after today its Demand × Recipe (ADR-0005): Orders once the Order Cutoff has passed, the larger
// of Orders and Forecast before it, so days whose Orders aren't in yet still use flour and butter.
// It adds the open Purchase Orders expected from today to the horizon end; one whose expected date
// has passed never arrived and adds nothing until it is received. "Will we run out of butter this week?"

/** A quantity left, and whether the Stock Item is short there; "-0" when short by less than the display shows. */
export type Remaining = { value: string; short: boolean };

/** One Stock Item's last count, usage since, Stock on Hand today and Projected Stock on Hand. */
export type StockItemOnHand = {
  stockItemId: string;
  name: string;
  kind: StockItemKind;
  unit: StockUnit;
  active: boolean;
  /** The latest Stock Count of this item, or null if it has never been counted. */
  lastCount: { quantity: string; date: string } | null;
  /** Usage charged since the latest count, rounded to the unit's decimals; null when never counted. */
  usedSince: string | null;
  /** Received on Purchase Orders dated after the latest count and up to today; null when never counted. */
  receivedSince: string | null;
  /** Latest count − used since + received since; null when never counted. */
  onHand: Remaining | null;
  /** Ordered on open Purchase Orders expected from today to the horizon end; null when never counted. */
  onOrder: string | null;
  /** Latest count + received since + on order − usage up to the horizon end; null when never counted. */
  projected: Remaining | null;
};

export type StockOnHand = {
  items: StockItemOnHand[];
  /** The last day the projection charges Demand for (yyyy-mm-dd): today + the horizon. */
  horizonEnd: string;
  /** Active Products with no Recipe lines: their Orders and Demand use up no stock. */
  productsWithoutRecipe: number;
  /** Active Preps with no Recipe lines, by name: Products using them charge nothing for them. */
  prepsWithoutLines: string[];
};

/** Days ahead the projection, and the Purchase List's No Supplier group, look. A setting can come later. */
export const HORIZON_DAYS = 7;

/** Every Stock Item of the Organization, by name, with Stock on Hand today and projected to the horizon end. Every role may see it. */
export async function listStockOnHand(ctx: RequestContext, now: Date = new Date()): Promise<StockOnHand> {
  requireRole(ctx, ...ROLES);
  const org = ctx.organizationId;
  const today = todayIn((await getOrganization(ctx)).timezone, now);
  const horizonEnd = addDays(today, HORIZON_DAYS);
  const levels = await listStockLevels(ctx, { today, now, until: horizonEnd });
  const db = getDb();

  const [missing] = await db.execute<{ products: number; preps: string[] | null }>(sql`
    select
      (select count(*)::int from ${product}
        where ${product.organizationId} = ${org} and ${product.active}
          and not exists (select 1 from ${recipeLine}
                          where ${recipeLine.productId} = ${product.id} and ${recipeLine.organizationId} = ${org})) as products,
      (select array_agg(${prep.name} order by ${prep.nameKey}) from ${prep}
        where ${prep.organizationId} = ${org} and ${prep.active}
          and not exists (select 1 from ${recipeLine}
                          where ${recipeLine.prepId} = ${prep.id} and ${recipeLine.organizationId} = ${org})) as preps
  `);

  return {
    items: levels.map(toRow),
    horizonEnd,
    productsWithoutRecipe: missing?.products ?? 0,
    prepsWithoutLines: missing?.preps ?? [],
  };
}

function toRow(level: StockLevel): StockItemOnHand {
  const base = { stockItemId: level.stockItemId, name: level.name, kind: level.kind, unit: level.unit, active: level.active };
  if (level.count === null) {
    return { ...base, lastCount: null, usedSince: null, receivedSince: null, onOrder: null, onHand: null, projected: null };
  }
  return {
    ...base,
    lastCount: { quantity: plainDecimal(level.count.quantity), date: level.count.date },
    usedSince: plainDecimal(level.usedToday),
    receivedSince: plainDecimal(level.received),
    onOrder: plainDecimal(level.onOrder),
    onHand: remaining(level.held, level.usedToday, level.shortToday),
    projected: remaining(level.heldAtUntil, level.usedToUntil, level.shortAtUntil),
  };
}

/** Held − rounded usage, without trailing zeros; "-0" when short by less than the display shows. */
function remaining(held: string, used: string, short: boolean): Remaining {
  const left = plainDecimal(subtract(held, used));
  return { value: short && left === "0" ? "-0" : left, short };
}

/** a − b for decimal text, exactly: scaled to whole numbers with BigInt. */
function subtract(a: string, b: string): string {
  const places = Math.max(fractionDigits(a), fractionDigits(b));
  const scaled = (value: string) => BigInt(value.replace(".", "") + "0".repeat(places - fractionDigits(value)));
  const difference = scaled(a) - scaled(b);
  const sign = difference < BigInt(0) ? "-" : "";
  const digits = (difference < BigInt(0) ? -difference : difference).toString().padStart(places + 1, "0");
  return places === 0 ? sign + digits : `${sign}${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

function fractionDigits(value: string): number {
  const point = value.indexOf(".");
  return point === -1 ? 0 : value.length - point - 1;
}
