import { and, asc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { addDays } from "../dates";
import type { Queryable } from "../db/client";
import { prep, recipeLine, shift, stage, stockItem } from "../db/schema";
import { nameOrder } from "../catalog/names";
import { recipeGraphWalk } from "../recipes";
import { UNIT_DECIMALS, type StockUnit } from "../stock/values";
import { Ratio } from "./ratio";
import type { StageType } from "./values";

// The Prep side of the Production Plan. A Prep's planned quantity comes from walking the Recipe graph (the
// walk Stock on Hand shares) from each Product's planned pieces for a Delivery Date. Its stages
// count back from the earliest stage of what uses it: for a Product, its Delivery Date minus its
// largest days before; for a Prep, that Prep's own earliest stage, the same rule one level up. So
// a Prep reached through Preps P1…Pk from a Product delivered on D has its stage s on
//   D − (Product's largest days before) − Σ (each Pi's largest days before) − s's days before.
// Only the date matters for that count: a Prep stage's work date is its user's earliest date minus
// its days before, whatever Shift the user's earliest stage is on. Stages on inactive Shifts are off
// the plan, so they count for nothing here. A path through an inactive Prep or a Prep without stages
// on the plan can't be timed, so the Preps beyond it aren't planned from that path.

/** One Prep stage's work on the plan: how much to make, in the Prep's yield unit, and its Recipe scaled to that. */
export type PrepPlanLine = {
  kind: "prep";
  prepId: string;
  name: string;
  stageType: StageType;
  note: string | null;
  /** Exact, never rounded up: how much of it the planned Products (and Preps) use, shown to the unit's decimals. */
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
type PrepStageRow = {
  prepId: string;
  type: StageType;
  daysBefore: number;
  shiftId: string;
  shiftActive: boolean;
  note: string | null;
  position: number;
};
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
        shiftActive: shift.active,
        note: stage.note,
        position: stage.position,
      })
      .from(stage)
      .innerJoin(shift, eq(shift.id, stage.shiftId))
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

/**
 * A Prep's largest days before among its stages on active Shifts: how far its earliest stage on
 * the plan is before what uses it. Undefined when none of its stages is on the plan.
 */
function leadDays(graph: PrepGraph, prepId: string): number | undefined {
  return maxLeadDays(graph.stages.get(prepId) ?? []);
}

/** The largest days before among stages on active Shifts (stages on inactive ones are off the plan), or undefined. */
export function maxLeadDays(stages: { daysBefore: number; shiftActive: boolean }[]): number | undefined {
  const onPlan = stages.filter((s) => s.shiftActive).map((s) => s.daysBefore);
  return onPlan.length === 0 ? undefined : Math.max(...onPlan);
}

/** Whether every Prep on the way to a path's Prep is active and has stages on the plan, so the path can be timed. */
function timeable(graph: PrepGraph, path: WalkRow): boolean {
  return path.via.every((id) => graph.preps.get(id)?.active && leadDays(graph, id) !== undefined);
}

/** Days from a Product's earliest stage back to the earliest stage of the Prep the path ends at, through the Preps on the way. */
function viaLeadDays(graph: PrepGraph, path: WalkRow): number {
  return path.via.reduce((days, id) => days + (leadDays(graph, id) ?? 0), 0);
}

/** How far ahead of the work date Demand is read so that Products with these largest days before plan all their Preps. */
export function prepLookaheadDays(graph: PrepGraph, productLeadDays: Map<string, number>): number {
  let most = 0;
  for (const [productId, lead] of productLeadDays) {
    for (const path of graph.paths.get(productId) ?? []) {
      const own = leadDays(graph, path.prepId);
      if (graph.preps.get(path.prepId)?.active && own !== undefined && timeable(graph, path)) {
        most = Math.max(most, lead + viaLeadDays(graph, path) + own);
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
      const userEarliest = addDays(earliest, -viaLeadDays(graph, path));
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
    .sort((a, b) => nameOrder(a.prep, b.prep) || a.stage.position - b.stage.position)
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
  return [...found.values()].sort((a, b) => nameOrder(a, b)).map(named);
}

/**
 * Active Preps with stages that the Recipe graph reaches from these Products only through an
 * active Prep without stages, so they can't be timed from that path: each with the outermost such
 * Prep in the way; by name, then by the Prep in the way.
 */
export function prepsInsidePrepsWithoutStages(
  graph: PrepGraph,
  productIds: Iterable<string>,
): { prepId: string; name: string; withoutStages: { prepId: string; name: string } }[] {
  const found = new Map<string, { prep: PrepRow; blocker: PrepRow }>();
  for (const productId of productIds) {
    for (const path of graph.paths.get(productId) ?? []) {
      const p = graph.preps.get(path.prepId);
      if (!p?.active || !graph.stages.has(path.prepId)) continue;
      if (!path.via.every((id) => graph.preps.get(id)?.active)) continue;
      const blockerId = path.via.find((id) => !graph.stages.has(id));
      if (blockerId === undefined) continue;
      const blocker = graph.preps.get(blockerId) as PrepRow;
      found.set(`${p.prepId}|${blockerId}`, { prep: p, blocker });
    }
  }
  return [...found.values()]
    .sort((a, b) => nameOrder(a.prep, b.prep) || nameOrder(a.blocker, b.blocker))
    .map(({ prep: p, blocker }) => ({ ...named(p), withoutStages: named(blocker) }));
}

function named(p: PrepRow): { prepId: string; name: string } {
  return { prepId: p.prepId, name: p.name };
}

export function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return groups;
}

