import { and, asc, eq } from "drizzle-orm";
import { addDays, hasPassed, isRealDate, nowIn } from "../dates";
import { getDb } from "../db/client";
import { product, shift, stage } from "../db/schema";
import { listDemand } from "../demand";
import { ValidationError } from "../errors";
import { getOrderCutoff, getOrganization } from "../organizations";
import { getRecipeUsage, listPrepsWithRecipes } from "../recipes";
import { requireRole, type RequestContext } from "../request-context";
import {
  groupBy,
  loadPrepStages,
  maxLeadDays,
  prepLines,
  prepLookaheadDays,
  prepsInsidePrepsWithoutStages,
  prepsWithoutStages,
  type PlannedPieces,
  type PrepPlanLine,
} from "./prep-plan";
import { Ratio } from "../ratio";
import { listShifts } from "./shifts";
import { MAX_STAGE_DAYS_BEFORE, PRODUCTION_READ_ROLES, type StageType } from "./values";

export type { PrepPlanLine, ScaledRecipeLine } from "./prep-plan";

/** One Product stage's work on the plan: what to make, how many pieces, and for which Delivery Date. */
export type ProductPlanLine = {
  kind: "product";
  productId: string;
  name: string;
  stageType: StageType;
  note: string | null;
  /** Pieces: Demand plus the Production Buffer, rounded up. */
  quantity: number;
  /** When the Product has pieces per tray, its trays; otherwise null. */
  trays: Trays | null;
  /** The Delivery Dates this work is for. */
  deliveryDates: string[];
  /** Whether the Order Cutoff has passed for every Delivery Date behind it; otherwise it includes Forecast. */
  final: boolean;
};

/** How many trays, the pieces per tray, and the pieces on the last (full when it divides evenly). */
export type Trays = { count: number; perTray: number; lastTray: number };

/** A line on a bench sheet: a Product stage's pieces, or a Prep stage's quantity and scaled Recipe. */
export type PlanLine = ProductPlanLine | PrepPlanLine;

/** One active Shift's bench sheets for the work date. */
export type PlanShift = {
  shiftId: string;
  name: string;
  startTime: string;
  endTime: string;
  /** Mix and Laminate stages (and a Prep's Other), Prep lines first. */
  mix: PlanLine[];
  /** Shape and Proof stages. */
  shape: PlanLine[];
  /** Bake, Finish and Other stages. */
  bake: PlanLine[];
};

/**
 * Something the plan can't see, so plans nowhere: an active Product with Demand but no stages, an
 * active Prep in such a Product's Recipe that has no stages, or an active Prep with stages that is
 * reached only through such a Prep, so can't be timed.
 */
export type PlanWarning =
  | { kind: "product_without_stages"; productId: string; name: string }
  | { kind: "prep_without_stages"; prepId: string; name: string }
  | {
      kind: "prep_inside_prep_without_stages";
      prepId: string;
      name: string;
      /** The outermost Prep without stages on the way to it, which keeps it from being timed. */
      withoutStages: { prepId: string; name: string };
    };

export type ProductionPlan = {
  workDate: string;
  /** The active Shifts in Shift order; empty when there is none. */
  shifts: PlanShift[];
  warnings: PlanWarning[];
};

type Sheet = "mix" | "shape" | "bake";

/** Which bench sheet a Product stage type lands on. A Product's "Other" goes on the bake sheet. */
const SHEET_OF: Record<StageType, Sheet> = {
  mix: "mix",
  laminate: "mix",
  shape: "shape",
  proof: "shape",
  bake: "bake",
  finish: "bake",
  other: "bake",
};

/** Which bench sheet a Prep stage type lands on: as for Products, but a Prep's "Other" goes on the mix sheet. */
const PREP_SHEET_OF: Record<StageType, Sheet> = { ...SHEET_OF, other: "mix" };

/**
 * Most days ahead of the work date the plan looks at Demand for: enough for the longest chain of
 * days before from a Product's Delivery Date down to a nested Prep, up to this.
 */
const MAX_LOOKAHEAD_DAYS = 60;

/**
 * The Production Plan for a work date, calculated from today's data as it stands at `now`: for each
 * active Shift in Shift order, its mix, shape and bake sheets, plus warnings. A Product stage lands
 * on work date = Delivery Date − days before, in its Shift; Prep stages count back from what uses
 * them (prep-plan.ts). Inactive Products, Preps and Shifts are left out.
 */
export async function getProductionPlan(ctx: RequestContext, workDate: string, now: Date = new Date()): Promise<ProductionPlan> {
  requireRole(ctx, ...PRODUCTION_READ_ROLES);
  if (!isRealDate(workDate)) throw new ValidationError("The work date must be a real date, yyyy-mm-dd.");
  const db = getDb();
  const org = ctx.organizationId;
  const [shifts, stages, usage, prepList, prepStages, { timezone }, cutoff, products] = await Promise.all([
    listShifts(ctx),
    db
      .select({
        productId: product.id,
        name: product.name,
        type: stage.type,
        daysBefore: stage.daysBefore,
        shiftId: stage.shiftId,
        shiftActive: shift.active,
        note: stage.note,
        bufferPercent: product.productionBufferPercent,
        piecesPerTray: product.piecesPerTray,
      })
      .from(stage)
      .innerJoin(product, eq(product.id, stage.productId))
      .innerJoin(shift, eq(shift.id, stage.shiftId))
      .where(and(eq(stage.organizationId, org), eq(product.active, true)))
      .orderBy(asc(product.nameKey), asc(stage.position)),
    getRecipeUsage(ctx),
    listPrepsWithRecipes(ctx),
    loadPrepStages(db, org),
    getOrganization(ctx),
    getOrderCutoff(ctx),
    db
      .select({ productId: product.id, name: product.name })
      .from(product)
      .where(and(eq(product.organizationId, org), eq(product.active, true)))
      .orderBy(asc(product.nameKey)),
  ]);
  const paths = usage.prepPaths;
  const preps = new Map(prepList.map((p) => [p.prepId, p]));
  const wallClock = nowIn(timezone, now);
  // Each Product's largest days before among its stages on the plan (on active Shifts).
  const productLeadDays = new Map<string, number>();
  for (const [productId, own] of groupBy(stages, (s) => s.productId)) {
    const lead = maxLeadDays(own);
    if (lead !== undefined) productLeadDays.set(productId, lead);
  }
  const lookahead = Math.min(MAX_LOOKAHEAD_DAYS, Math.max(MAX_STAGE_DAYS_BEFORE, prepLookaheadDays(paths, preps, prepStages, productLeadDays)));
  const demand = await listDemand(ctx, { from: workDate, to: addDays(workDate, lookahead) }, now);

  const demandOf = new Map(demand.map((d) => [`${d.productId}|${d.deliveryDate}`, d.quantity]));
  const plan: PlanShift[] = shifts
    .filter((s) => s.active)
    .map((s) => ({ shiftId: s.id, name: s.name, startTime: s.startTime, endTime: s.endTime, mix: [], shape: [], bake: [] }));
  const byShift = new Map(plan.map((s) => [s.shiftId, s]));
  // Prep lines first on each sheet, then the Product lines.
  const bufferOf = new Map(stages.map((s) => [s.productId, s.bufferPercent]));
  const planned: PlannedPieces[] = demand.flatMap((d) => {
    const leadDays = productLeadDays.get(d.productId);
    const bufferPercent = bufferOf.get(d.productId);
    if (leadDays === undefined || bufferPercent === undefined || d.quantity <= 0) return [];
    const final = hasPassed(d.deliveryDate, cutoff, wallClock);
    return [{ productId: d.productId, deliveryDate: d.deliveryDate, pieces: withBuffer(d.quantity, bufferPercent), leadDays, final }];
  });
  for (const { shiftId, line } of prepLines(paths, preps, prepStages, planned, workDate, new Set(byShift.keys()))) {
    byShift.get(shiftId)?.[PREP_SHEET_OF[line.stageType]].push(line);
  }
  for (const s of stages) {
    const sheets = byShift.get(s.shiftId);
    if (!sheets) continue; // an inactive Shift
    const deliveryDate = addDays(workDate, s.daysBefore);
    const demanded = demandOf.get(`${s.productId}|${deliveryDate}`) ?? 0;
    if (demanded <= 0) continue;
    const quantity = withBuffer(demanded, s.bufferPercent);
    sheets[SHEET_OF[s.type]].push({
      kind: "product",
      productId: s.productId,
      name: s.name,
      stageType: s.type,
      note: s.note,
      quantity,
      trays: s.piecesPerTray === null ? null : trays(quantity, s.piecesPerTray),
      deliveryDates: [deliveryDate],
      final: hasPassed(deliveryDate, cutoff, wallClock),
    });
  }

  const staged = new Set(stages.map((s) => s.productId));
  const active = new Set(products.map((p) => p.productId));
  const withDemand = new Set(demand.filter((d) => d.quantity > 0 && active.has(d.productId)).map((d) => d.productId));
  const warnings: PlanWarning[] = [
    ...products
      .filter((p) => withDemand.has(p.productId) && !staged.has(p.productId))
      .map((p) => ({ kind: "product_without_stages" as const, ...p })),
    ...prepsWithoutStages(paths, preps, prepStages, withDemand).map((p) => ({ kind: "prep_without_stages" as const, ...p })),
    ...prepsInsidePrepsWithoutStages(paths, preps, prepStages, withDemand).map((p) => ({ kind: "prep_inside_prep_without_stages" as const, ...p })),
  ];
  return { workDate, shifts: plan, warnings };
}

/**
 * ceil(Demand × (1 + buffer %)) in whole pieces, in exact arithmetic so 30 × 1.1 is 33, not 34.
 * Demand is whole or a half (a Forecast median); the buffer is a stored decimal.
 */
function withBuffer(demand: number, bufferPercent: string): number {
  const factor = Ratio.parse(bufferPercent).plus(HUNDRED).dividedBy(HUNDRED);
  return Number(Ratio.parse(String(demand)).times(factor).ceil());
}

const HUNDRED = new Ratio(BigInt(100));

/** 47 pieces at 12 a tray: 4 trays, the last with 11. */
function trays(pieces: number, perTray: number): Trays {
  const count = Math.ceil(pieces / perTray);
  return { count, perTray, lastTray: pieces - (count - 1) * perTray };
}
