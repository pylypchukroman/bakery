import { sql } from "drizzle-orm";
import { todayIn } from "../dates";
import { getDb } from "../db/client";
import { getOrganization } from "../organizations";
import { ROLES } from "../organizations/roles";
import { requireRole, type RequestContext } from "../request-context";
import { plainDecimal } from "./decimals";
import type { StockItemKind, StockUnit } from "./values";

// Stock on Hand today, calculated on every read and never stored (ADR-0004): a Stock Item's
// latest Stock Count minus its usage since. Until the Production Plan exists, usage is the
// Orders delivered after that count's date and up to today, multiplied through Recipes:
// a Product Recipe is per unit; a Dough Recipe is a batch, so each of its lines counts
// line ÷ yield per kg of Dough used. All arithmetic is exact (Postgres numeric).

export type StockOnHandRow = {
  stockItemId: string;
  name: string;
  kind: StockItemKind;
  unit: StockUnit;
  active: boolean;
  /** The latest Stock Count of this item, or null if it has never been counted. */
  lastCount: { quantity: string; date: string } | null;
  /** Usage charged since the latest count; null when never counted. */
  usedSince: string | null;
  /** Latest count − usage since, possibly negative; null when never counted. */
  onHand: string | null;
};

export type StockOnHand = {
  items: StockOnHandRow[];
  /** Active Products with no Recipe lines: their Orders use up no stock. */
  productsWithoutRecipe: number;
  /** Active Doughs with no Recipe lines, by name: Products using them charge nothing for them. */
  doughsWithoutLines: string[];
};

/** Deepest Dough nesting followed; saves refuse cycles, so this only guards against bad data. */
const MAX_DOUGH_DEPTH = 32;

/** Every Stock Item of the Organization, by name, with today's Stock on Hand. Every role may see it. */
export async function listStockOnHand(ctx: RequestContext): Promise<StockOnHand> {
  requireRole(ctx, ...ROLES);
  const org = ctx.organizationId;
  const today = todayIn((await getOrganization(ctx)).timezone);
  const db = getDb();

  const rows = await db.execute<{
    id: string;
    name: string;
    kind: StockItemKind;
    unit: StockUnit;
    active: boolean;
    count_quantity: string | null;
    count_date: string | null;
    used: string | null;
    on_hand: string | null;
  }>(sql`
    with recursive expand(product_id, dough_id, stock_item_id, factor, depth) as (
      select rl.product_id, rl.component_dough_id, rl.component_stock_item_id, rl.quantity::numeric, 0
      from recipe_line rl
      where rl.organization_id = ${org} and rl.product_id is not null
      union all
      select e.product_id, rl.component_dough_id, rl.component_stock_item_id,
             e.factor * rl.quantity / d.yield_kg, e.depth + 1
      from expand e
      join dough d on d.id = e.dough_id
      join recipe_line rl on rl.dough_id = e.dough_id
      where e.depth < ${MAX_DOUGH_DEPTH}
    ),
    per_unit as (
      select product_id, stock_item_id, sum(factor) as per_unit
      from expand where stock_item_id is not null
      group by product_id, stock_item_id
    ),
    latest as (
      select distinct on (l.stock_item_id) l.stock_item_id, l.quantity, c.date
      from stock_count_line l
      join stock_count c on c.id = l.stock_count_id
      where l.organization_id = ${org}
      order by l.stock_item_id, c.date desc
    ),
    used as (
      select pu.stock_item_id, sum(ol.quantity * pu.per_unit) as used
      from latest la
      join per_unit pu on pu.stock_item_id = la.stock_item_id
      join order_line ol on ol.product_id = pu.product_id
      join "order" o on o.id = ol.order_id
      where o.organization_id = ${org} and o.delivery_date > la.date and o.delivery_date <= ${today}
      group by pu.stock_item_id
    )
    select si.id, si.name, si.kind, si.unit, si.active,
           la.quantity::text as count_quantity,
           la.date::text as count_date,
           case when la.stock_item_id is null then null
                else round(coalesce(u.used, 0), case si.unit when 'each' then 2 else 3 end)::text end as used,
           case when la.stock_item_id is null then null
                else round(la.quantity - coalesce(u.used, 0), case si.unit when 'each' then 2 else 3 end)::text end as on_hand
    from stock_item si
    left join latest la on la.stock_item_id = si.id
    left join used u on u.stock_item_id = si.id
    where si.organization_id = ${org}
    order by si.name_key
  `);

  const [missing] = await db.execute<{ products: number; doughs: string[] | null }>(sql`
    select
      (select count(*)::int from product p
        where p.organization_id = ${org} and p.active
          and not exists (select 1 from recipe_line rl where rl.product_id = p.id)) as products,
      (select array_agg(d.name order by d.name_key) from dough d
        where d.organization_id = ${org} and d.active
          and not exists (select 1 from recipe_line rl where rl.dough_id = d.id)) as doughs
  `);

  return {
    items: rows.map((row) => ({
      stockItemId: row.id,
      name: row.name,
      kind: row.kind,
      unit: row.unit,
      active: row.active,
      lastCount:
        row.count_quantity === null || row.count_date === null
          ? null
          : { quantity: plainDecimal(row.count_quantity), date: row.count_date },
      usedSince: row.used === null ? null : plainDecimal(row.used),
      onHand: row.on_hand === null ? null : plainDecimal(row.on_hand),
    })),
    productsWithoutRecipe: missing?.products ?? 0,
    doughsWithoutLines: missing?.doughs ?? [],
  };
}
