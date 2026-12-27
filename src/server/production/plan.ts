import { and, asc, eq } from "drizzle-orm";
import { addDays, hasPassed, isRealDate, nowIn } from "../dates";
import { getDb } from "../db/client";
import { product, shift, stage } from "../db/schema";
import { listDemand } from "../demand";
import { ValidationError } from "../errors";
import { getOrderCutoff, getOrganization } from "../organizations";
import { requireRole, type RequestContext } from "../request-context";
import { MAX_STAGE_DAYS_BEFORE, PRODUCTION_READ_ROLES, type StageType } from "./values";

/** One Product stage's work on the plan: what to make, how many pieces, and for which Delivery Date. */
export type ProductPlanLine = {
  kind: "product";
  productId: string;
  name: string;
  stageType: StageType;
  note: string | null;
  /** Pieces: Demand plus the Production Buffer, rounded up. */
  quantity: number;
  /** When the Product has pieces per tray: how many trays, and the pieces on the last (full when it divides evenly). */
  trays: { count: number; perTray: number; lastTray: number } | null;
  /** The Delivery Dates this work is for. */
  deliveryDates: string[];
  /** Whether the Order Cutoff has passed for every Delivery Date behind it; otherwise it includes Forecast. */
  final: boolean;
};

/** A line on a bench sheet. Prep lines join Product lines on the mix sheet later. */
export type PlanLine = ProductPlanLine;

/** One active Shift's bench sheets for the work date. */
export type PlanShift = {
  shiftId: string;
  name: string;
  startTime: string;
  endTime: string;
  /** Mix and Laminate stages. */
  mix: PlanLine[];
  /** Shape and Proof stages. */
  shape: PlanLine[];
  /** Bake, Finish and Other stages. */
  bake: PlanLine[];
};

/** Something the plan can't see: an active Product with Demand but no stages, planned nowhere. */
export type PlanWarning = { kind: "product_without_stages"; productId: string; name: string };

export type ProductionPlan = {
  workDate: string;
  /** The active Shifts in Shift order; empty when there is none. */
  shifts: PlanShift[];
  warnings: PlanWarning[];
};

type Sheet = "mix" | "shape" | "bake";

/** Which bench sheet a stage type lands on. A Product's "Other" goes on the bake sheet. */
const SHEET_OF: Record<StageType, Sheet> = {
  mix: "mix",
  laminate: "mix",
  shape: "shape",
  proof: "shape",
  bake: "bake",
  finish: "bake",
  other: "bake",
};

/**
 * The Production Plan for a work date, calculated from today's data as it stands at `now`: for each
 * active Shift in Shift order, its mix, shape and bake sheets, plus warnings. A Product stage lands
 * on work date = Delivery Date − days before, in its Shift. Inactive Products and Shifts are left out.
 */
export async function getProductionPlan(ctx: RequestContext, workDate: string, now: Date = new Date()): Promise<ProductionPlan> {
  requireRole(ctx, ...PRODUCTION_READ_ROLES);
  if (!isRealDate(workDate)) throw new ValidationError("The work date must be a real date, yyyy-mm-dd.");
  const db = getDb();
  const org = ctx.organizationId;
  const [shifts, stages, demand, { timezone }, cutoff, products] = await Promise.all([
    db
      .select({ shiftId: shift.id, name: shift.name, startTime: shift.startTime, endTime: shift.endTime })
      .from(shift)
      .where(and(eq(shift.organizationId, org), eq(shift.active, true)))
      .orderBy(asc(shift.sortOrder), asc(shift.nameKey)),
    db
      .select({
        productId: product.id,
        name: product.name,
        type: stage.type,
        daysBefore: stage.daysBefore,
        shiftId: stage.shiftId,
        note: stage.note,
        bufferPercent: product.productionBufferPercent,
        piecesPerTray: product.piecesPerTray,
      })
      .from(stage)
      .innerJoin(product, eq(product.id, stage.productId))
      .where(and(eq(stage.organizationId, org), eq(product.active, true)))
      .orderBy(asc(product.nameKey), asc(stage.position)),
    listDemand(ctx, { from: workDate, to: addDays(workDate, MAX_STAGE_DAYS_BEFORE) }, now),
    getOrganization(ctx),
    getOrderCutoff(ctx),
    db
      .select({ productId: product.id, name: product.name })
      .from(product)
      .where(and(eq(product.organizationId, org), eq(product.active, true)))
      .orderBy(asc(product.nameKey)),
  ]);
  const wallClock = nowIn(timezone, now);

  const demandOf = new Map(demand.map((d) => [`${d.productId}|${d.deliveryDate}`, d.quantity]));
  const plan: PlanShift[] = shifts.map((s) => ({
    ...s,
    startTime: s.startTime.slice(0, 5),
    endTime: s.endTime.slice(0, 5),
    mix: [],
    shape: [],
    bake: [],
  }));
  const byShift = new Map(plan.map((s) => [s.shiftId, s]));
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
  const withDemand = new Set(demand.map((d) => d.productId));
  const warnings: PlanWarning[] = products
    .filter((p) => withDemand.has(p.productId) && !staged.has(p.productId))
    .map((p) => ({ kind: "product_without_stages", ...p }));
  return { workDate, shifts: plan, warnings };
}

/**
 * ceil(Demand × (1 + buffer %)) in whole pieces, in integer arithmetic so 30 × 1.1 is 33, not 34.
 * Demand is whole or a half (a Forecast median); the buffer has at most one decimal.
 */
function withBuffer(demand: number, bufferPercent: string): number {
  const demandHundredths = Math.round(demand * 100);
  const factorThousandths = 1000 + Math.round(Number(bufferPercent) * 10);
  const scale = 100 * 1000;
  return Math.floor((demandHundredths * factorThousandths + scale - 1) / scale);
}

/** 47 pieces at 12 a tray: 4 trays, the last with 11. */
function trays(pieces: number, perTray: number): { count: number; perTray: number; lastTray: number } {
  const count = Math.ceil(pieces / perTray);
  return { count, perTray, lastTray: pieces - (count - 1) * perTray };
}
