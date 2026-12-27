import { and, asc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { addDays } from "../dates";
import type { Queryable } from "../db/client";
import { prep, recipeLine, stage, stockItem } from "../db/schema";
import { recipeGraphWalk } from "../recipes";
import { UNIT_DECIMALS, type StockUnit } from "../stock/values";
import { Ratio } from "./ratio";
import type { StageType } from "./values";

// The Prep side of the Production Plan. A Prep's need comes from walking the Recipe graph (the
// walk Stock on Hand shares) from each Product's planned pieces for a Delivery Date. Its stages
// count back from the earliest stage of what uses it: for a Product, its Delivery Date minus its
// largest days before; for a Prep, that Prep's own earliest stage, the same rule one step up. So
// a Prep reached through Preps P1…Pk from a Product delivered on D has its stage s on
//   D − (Product's largest days before) − Σ (each Pi's largest days before) − s's days before.
// Only the date matters for that count: a Prep stage's work date is its user's earliest date minus
// its days before, whatever Shift the user's earliest stage is on. A path through an inactive Prep
// or a Prep without stages can't be timed, so the Preps beyond it aren't planned from that path.

/** One Prep stage's work on the plan: how much to make, in the Prep's yield unit, and its Recipe scaled to that. */
export type PrepPlanLine = {
  kind: "prep";
  prepId: string;
  name: string;
  stageType: StageType;
  note: string | null;
  /** Exact, never rounded up: what every Product (and Prep) using it needs, shown to the unit's decimals. */
  quantity: string;
  unit: StockUnit;
  /** ≈ batches: quantity ÷ the Recipe's yield, to one decimal. */
  batches: string;
  /** The Prep's Recipe scaled to the quantity: Stock Items and Preps in their units. */
  recipe: ScaledRecipeLine[];
  deliveryDates: string[];
  final: boolean;
};

export type ScaledRecipeLine = {
  componentKind: "stock_item" | "prep";
  componentId: string;
  name: string;
  quantity: string;
  unit: StockUnit;
};

type PrepRow = { prepId: string; name: string; nameKey: string; yieldQuantity: string; yieldUnit: StockUnit; active: boolean };
type PrepStageRow = { prepId: string; type: StageType; daysBefore: number; shiftId: string; note: string | null; position: number };
type WalkRow = { productId: string; prepId: string; amount: Ratio; via: string[] };
type RecipeRow = { prepId: string; componentKind: "stock_item" | "prep"; componentId: string; name: string; unit: StockUnit; quantity: string };

/** The Organization's Preps, their stages and Recipes, and every path from a Product to a Prep. */
export type PrepGraph = {
  preps: Map<string, PrepRow>;
  stages: Map<string, PrepStageRow[]>;
  recipes: Map<string, RecipeRow[]>;
  paths: Map<string, WalkRow[]>;
};

export async function loadPrepGraph(db: Queryable, organizationId: string): Promise<PrepGraph> {
  const componentPrep = alias(prep, "component_prep");
  const [preps, stages, recipes, walk] = await Promise.all([
    db
      .select({
        prepId: prep.id,
        name: prep.name,
        nameKey: prep.nameKey,
        yieldQuantity: prep.yieldQuantity,
        yieldUnit: prep.yieldUnit,
        active: prep.active,
      })
      .from(prep)
      .where(eq(prep.organizationId, organizationId)),
    db
      .select({
        prepId: sql<string>`${stage.prepId}`,
        type: stage.type,
        daysBefore: stage.daysBefore,
        shiftId: stage.shiftId,
        note: stage.note,
        position: stage.position,
      })
      .from(stage)
      .where(and(eq(stage.organizationId, organizationId), sql`${stage.prepId} is not null`))
      .orderBy(asc(stage.position)),
    db
      .select({
        prepId: sql<string>`${recipeLine.prepId}`,
        stockItemId: recipeLine.componentStockItemId,
        componentPrepId: recipeLine.componentPrepId,
        name: sql<string>`coalesce(${stockItem.name}, ${componentPrep.name})`,
        unit: sql<StockUnit>`coalesce(${stockItem.unit}, ${componentPrep.yieldUnit})`,
        quantity: recipeLine.quantity,
      })
      .from(recipeLine)
      .leftJoin(stockItem, eq(stockItem.id, recipeLine.componentStockItemId))
      .leftJoin(componentPrep, eq(componentPrep.id, recipeLine.componentPrepId))
      .where(and(eq(recipeLine.organizationId, organizationId), sql`${recipeLine.prepId} is not null`))
      .orderBy(asc(recipeLine.position)),
    db.execute<{ product_id: string; prep_id: string; amount: string; per: string; via: string[] }>(sql`
      with recursive ${recipeGraphWalk(organizationId)}
      select product_id, prep_id, amount::text as amount, per::text as per, via
      from walk where prep_id is not null
    `),
  ]);
  return {
    preps: new Map(preps.map((p) => [p.prepId, p])),
    stages: groupBy(stages, (s) => s.prepId),
    recipes: groupBy(
      recipes.map((r) => ({
        prepId: r.prepId,
        componentKind: r.stockItemId === null ? ("prep" as const) : ("stock_item" as const),
        componentId: (r.stockItemId ?? r.componentPrepId) as string,
        name: r.name,
        unit: r.unit,
        quantity: r.quantity,
      })),
      (r) => r.prepId,
    ),
    paths: groupBy(
      walk.map((w) => ({
        productId: w.product_id,
        prepId: w.prep_id,
        amount: Ratio.parse(w.amount).dividedBy(Ratio.parse(w.per)),
        via: w.via,
      })),
      (w) => w.productId,
    ),
  };
}

/** A Prep's largest days before among its stages: how far its earliest stage is before what uses it. */
function leadDays(graph: PrepGraph, prepId: string): number {
  return Math.max(...(graph.stages.get(prepId) ?? []).map((s) => s.daysBefore));
}

/** Whether every Prep on the way to a path's Prep is active and has stages, so the path can be timed. */
function timeable(graph: PrepGraph, path: WalkRow): boolean {
  return path.via.every((id) => graph.preps.get(id)?.active && graph.stages.has(id));
}

/** Days from a Product's earliest stage back to a path's Prep's earliest stage. */
function pathLeadDays(graph: PrepGraph, path: WalkRow): number {
  return [...path.via, path.prepId].reduce((days, id) => days + leadDays(graph, id), 0);
}

/** The furthest ahead a Product with these largest days before needs Demand looked at for its Preps. */
export function prepLookaheadDays(graph: PrepGraph, productLeadDays: Map<string, number>): number {
  let most = 0;
  for (const [productId, lead] of productLeadDays) {
    for (const path of graph.paths.get(productId) ?? []) {
      if (graph.preps.get(path.prepId)?.active && graph.stages.has(path.prepId) && timeable(graph, path)) {
        most = Math.max(most, lead + pathLeadDays(graph, path));
      }
    }
  }
  return most;
}

/** A Product's planned pieces for one Delivery Date, and how many days before it its earliest stage is. */
export type PlannedPieces = { productId: string; deliveryDate: string; pieces: number; leadDays: number; final: boolean };

type Building = { prepId: string; stage: PrepStageRow; quantity: Ratio; deliveryDates: Set<string>; final: boolean };

/**
 * The Prep stage lines landing on `workDate` in the given Shifts, added up per Prep stage, each
 * Prep's lines in stage order and the Preps by name.
 */
export function prepLines(
  graph: PrepGraph,
  planned: PlannedPieces[],
  workDate: string,
  activeShifts: Set<string>,
): { shiftId: string; line: PrepPlanLine }[] {
  const building = new Map<string, Building>();
  for (const p of planned) {
    const earliest = addDays(p.deliveryDate, -p.leadDays);
    for (const path of graph.paths.get(p.productId) ?? []) {
      if (!graph.preps.get(path.prepId)?.active || !timeable(graph, path)) continue;
      const userEarliest = addDays(earliest, -path.via.reduce((days, id) => days + leadDays(graph, id), 0));
      for (const s of graph.stages.get(path.prepId) ?? []) {
        if (!activeShifts.has(s.shiftId) || addDays(userEarliest, -s.daysBefore) !== workDate) continue;
        const key = `${path.prepId}|${s.position}`;
        const line = building.get(key) ?? { prepId: path.prepId, stage: s, quantity: Ratio.zero, deliveryDates: new Set(), final: true };
        line.quantity = line.quantity.plus(path.amount.times(new Ratio(BigInt(p.pieces))));
        line.deliveryDates.add(p.deliveryDate);
        line.final &&= p.final;
        building.set(key, line);
      }
    }
  }
  return [...building.values()]
    .map((b) => ({ ...b, prep: graph.preps.get(b.prepId) as PrepRow }))
    .sort((a, b) => compare(a.prep.nameKey, b.prep.nameKey) || a.stage.position - b.stage.position)
    .map(({ prep: p, stage: s, quantity, deliveryDates, final }) => {
      const batches = quantity.dividedBy(Ratio.parse(p.yieldQuantity));
      return {
        shiftId: s.shiftId,
        line: {
          kind: "prep",
          prepId: p.prepId,
          name: p.name,
          stageType: s.type,
          note: s.note,
          quantity: quantity.format(UNIT_DECIMALS[p.yieldUnit]),
          unit: p.yieldUnit,
          batches: batches.format(1, { fixed: true }),
          recipe: (graph.recipes.get(p.prepId) ?? []).map((r) => ({
            componentKind: r.componentKind,
            componentId: r.componentId,
            name: r.name,
            quantity: batches.times(Ratio.parse(r.quantity)).format(UNIT_DECIMALS[r.unit]),
            unit: r.unit,
          })),
          deliveryDates: [...deliveryDates].sort(),
          final,
        },
      };
    });
}

/**
 * Active Preps the Recipe graph reaches, through active Preps, from these Products, that have no
 * stages and so are planned nowhere; by name.
 */
export function prepsWithoutStages(graph: PrepGraph, productIds: Iterable<string>): { prepId: string; name: string }[] {
  const found = new Map<string, PrepRow>();
  for (const productId of productIds) {
    for (const path of graph.paths.get(productId) ?? []) {
      const p = graph.preps.get(path.prepId);
      if (!p?.active || graph.stages.has(path.prepId)) continue;
      if (path.via.every((id) => graph.preps.get(id)?.active)) found.set(p.prepId, p);
    }
  }
  return [...found.values()].sort((a, b) => compare(a.nameKey, b.nameKey)).map((p) => ({ prepId: p.prepId, name: p.name }));
}

function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return groups;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
