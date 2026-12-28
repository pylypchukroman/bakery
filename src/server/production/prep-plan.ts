import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { addDays } from "../dates";
import type { Queryable } from "../db/client";
import { shift, stage } from "../db/schema";
import { nameOrder } from "../catalog/names";
import type { PrepPath, PrepPaths, PrepWithRecipe } from "../recipes";
import { COUNTED_DECIMALS, UNIT_DECIMALS, usedUp, type StockUnit } from "../stock/values";
import { Ratio } from "../ratio";
import type { StageType } from "./values";

// The Prep side of the Production Plan. A Prep's planned quantity comes from Recipe usage's paths (the
// recipes module, which Stock on Hand shares) and each Product's planned pieces for a Delivery Date. Its stages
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
  /** ≈ batches: quantity ÷ the Recipe's yield, to one decimal; "< 0.1" when above 0 but below a tenth. */
  batches: string;
  /** The Prep's Recipe scaled to the quantity: Stock Items and Preps in their units, "each" rounded up to whole pieces. */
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

/** Prep id → the Prep and its batch Recipe (the recipes module's listPrepsWithRecipes). */
export type PrepsById = Map<string, PrepWithRecipe>;

type PrepStageRow = {
  prepId: string;
  type: StageType;
  daysBefore: number;
  shiftId: string;
  shiftActive: boolean;
  note: string | null;
  position: number;
};

/** Prep id → its stages, in stage order. */
export type PrepStages = Map<string, PrepStageRow[]>;

/** Every Prep stage of the Organization, by Prep, in stage order. */
export async function loadPrepStages(db: Queryable, organizationId: string): Promise<PrepStages> {
  const rows = await db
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
    .where(and(eq(stage.organizationId, organizationId), isNotNull(stage.prepId)))
    .orderBy(asc(stage.position));
  return groupBy(rows, (s) => s.prepId);
}

/**
 * A Prep's largest days before among its stages on active Shifts: how far its earliest stage on
 * the plan is before what uses it. Undefined when none of its stages is on the plan.
 */
function leadDays(stages: PrepStages, prepId: string): number | undefined {
  return maxLeadDays(stages.get(prepId) ?? []);
}

/** The largest days before among stages on active Shifts (stages on inactive ones are off the plan), or undefined. */
export function maxLeadDays(stages: { daysBefore: number; shiftActive: boolean }[]): number | undefined {
  const onPlan = stages.filter((s) => s.shiftActive).map((s) => s.daysBefore);
  return onPlan.length === 0 ? undefined : Math.max(...onPlan);
}

/** Whether every Prep on the way to a path's Prep is active and has stages on the plan, so the path can be timed. */
function timeable(preps: PrepsById, stages: PrepStages, path: PrepPath): boolean {
  return path.via.every((id) => preps.get(id)?.active && leadDays(stages, id) !== undefined);
}

/** Days from a Product's earliest stage back to the earliest stage of the Prep the path ends at, through the Preps on the way. */
function viaLeadDays(stages: PrepStages, path: PrepPath): number {
  return path.via.reduce((days, id) => days + (leadDays(stages, id) ?? 0), 0);
}

/** How far ahead of the work date Demand is read so that Products with these largest days before plan all their Preps. */
export function prepLookaheadDays(
  paths: PrepPaths,
  preps: PrepsById,
  stages: PrepStages,
  productLeadDays: Map<string, number>,
): number {
  let most = 0;
  for (const [productId, lead] of productLeadDays) {
    for (const path of paths.get(productId) ?? []) {
      const own = leadDays(stages, path.prepId);
      if (preps.get(path.prepId)?.active && own !== undefined && timeable(preps, stages, path)) {
        most = Math.max(most, lead + viaLeadDays(stages, path) + own);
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
  paths: PrepPaths,
  preps: PrepsById,
  stages: PrepStages,
  planned: PlannedPieces[],
  workDate: string,
  activeShifts: Set<string>,
): { shiftId: string; line: PrepPlanLine }[] {
  const building = new Map<string, Building>();
  for (const p of planned) {
    const earliest = addDays(p.deliveryDate, -p.leadDays);
    for (const path of paths.get(p.productId) ?? []) {
      if (!preps.get(path.prepId)?.active || !timeable(preps, stages, path)) continue;
      const userEarliest = addDays(earliest, -viaLeadDays(stages, path));
      for (const s of stages.get(path.prepId) ?? []) {
        if (!activeShifts.has(s.shiftId) || addDays(userEarliest, -s.daysBefore) !== workDate) continue;
        const key = `${path.prepId}|${s.position}`;
        const line = building.get(key) ?? { prepId: path.prepId, stage: s, quantity: Ratio.zero, deliveryDates: new Set(), final: true };
        line.quantity = line.quantity.plus(path.perUnit.times(new Ratio(BigInt(p.pieces))));
        line.deliveryDates.add(p.deliveryDate);
        line.final &&= p.final;
        building.set(key, line);
      }
    }
  }
  return [...building.values()]
    .map((b) => ({ ...b, prep: preps.get(b.prepId) as PrepWithRecipe }))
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
          batches: aboutBatches(batches),
          recipe: p.lines.map((r) => ({
            componentKind: r.componentKind,
            componentId: r.componentId,
            name: r.name,
            quantity: usedUp(batches.times(Ratio.parse(r.quantity)), r.unit).format(COUNTED_DECIMALS[r.unit]),
            unit: r.unit,
          })),
          deliveryDates: [...deliveryDates].sort(),
          final,
        },
      };
    });
}

const TENTH = new Ratio(BigInt(1), BigInt(10));

/** ≈ batches to one decimal, or "< 0.1" for more than none but less than a tenth, which would round to 0.0 or up to 0.1. */
function aboutBatches(batches: Ratio): string {
  return batches.isGreaterThan(Ratio.zero) && TENTH.isGreaterThan(batches) ? "< 0.1" : batches.format(1, { fixed: true });
}

/**
 * Active Preps the Recipe graph reaches, through active Preps, from these Products, that have no
 * stages and so are planned nowhere; by name.
 */
export function prepsWithoutStages(
  paths: PrepPaths,
  preps: PrepsById,
  stages: PrepStages,
  productIds: Iterable<string>,
): { prepId: string; name: string }[] {
  const found = new Map<string, PrepWithRecipe>();
  for (const productId of productIds) {
    for (const path of paths.get(productId) ?? []) {
      const p = preps.get(path.prepId);
      if (!p?.active || stages.has(path.prepId)) continue;
      if (path.via.every((id) => preps.get(id)?.active)) found.set(p.prepId, p);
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
  paths: PrepPaths,
  preps: PrepsById,
  stages: PrepStages,
  productIds: Iterable<string>,
): { prepId: string; name: string; withoutStages: { prepId: string; name: string } }[] {
  const found = new Map<string, { prep: PrepWithRecipe; blocker: PrepWithRecipe }>();
  for (const productId of productIds) {
    for (const path of paths.get(productId) ?? []) {
      const p = preps.get(path.prepId);
      if (!p?.active || !stages.has(path.prepId)) continue;
      if (!path.via.every((id) => preps.get(id)?.active)) continue;
      const blockerId = path.via.find((id) => !stages.has(id));
      if (blockerId === undefined) continue;
      const blocker = preps.get(blockerId) as PrepWithRecipe;
      found.set(`${p.prepId}|${blockerId}`, { prep: p, blocker });
    }
  }
  return [...found.values()]
    .sort((a, b) => nameOrder(a.prep, b.prep) || nameOrder(a.blocker, b.blocker))
    .map(({ prep: p, blocker }) => ({ ...named(p), withoutStages: named(blocker) }));
}

function named(p: PrepWithRecipe): { prepId: string; name: string } {
  return { prepId: p.prepId, name: p.name };
}

export function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return groups;
}

