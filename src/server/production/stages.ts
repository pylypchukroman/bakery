import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb, type Queryable, type Tx } from "../db/client";
import { product, shift, stage } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { lockProductionSetup } from "./setup-lock";
import {
  isStageType,
  MAX_STAGE_DAYS_BEFORE,
  MAX_STAGE_NOTE_LENGTH,
  PRODUCTION_READ_ROLES,
  type StageType,
} from "./values";

/** One step of making a Product (or, later, a Prep), timed as days before plus a Shift. */
export type Stage = {
  type: StageType;
  /** Whole days before the Delivery Date (0–14). */
  daysBefore: number;
  shiftId: string;
  shiftName: string;
  /** A short instruction for the bench, or null. */
  note: string | null;
};

/** A stage as submitted: unchecked, as a form gives it. */
export type StageInput = { type: string; daysBefore: number; shiftId: string; note: string };

/** Whose stages: exactly one of a Product or a Prep, as the table's check constraint demands. */
export type StageOwner = { productId: string } | { prepId: string };

export async function getProductStages(ctx: RequestContext, productId: string): Promise<Stage[]> {
  requireRole(ctx, ...PRODUCTION_READ_ROLES);
  const db = getDb();
  await assertOwnProduct(db, ctx, productId);
  return readStages(db, { productId });
}

/**
 * Replaces all of the Product's stages with these, in this order, in one transaction. Any
 * problem saves nothing, and the ValidationError lists every problem found, stage by stage.
 * A Shift from another Organization reads as not found.
 */
export async function saveProductStages(
  ctx: RequestContext,
  productId: string,
  input: { stages: StageInput[] },
): Promise<Stage[]> {
  requireRole(ctx, "org_admin");
  const db = getDb();
  await assertOwnProduct(db, ctx, productId);
  await db.transaction(async (tx) => {
    // Checked under the lock, so a Shift can't be deactivated between the check and the save.
    await lockProductionSetup(tx, ctx);
    const { stages, problems } = await checkStages(tx, ctx, input.stages);
    if (problems.length > 0) throw new ValidationError(problems);
    await replaceStages(tx, ctx, { productId }, stages);
  });
  return readStages(db, { productId });
}

type CheckedStage = { type: StageType; daysBefore: number; shiftId: string; note: string | null };

async function checkStages(
  db: Queryable,
  ctx: RequestContext,
  inputs: StageInput[],
): Promise<{ stages: CheckedStage[]; problems: string[] }> {
  const shiftIds = [...new Set(inputs.map((i) => i.shiftId).filter((id) => id !== ""))];
  const shifts =
    shiftIds.length === 0
      ? []
      : await db
          .select({ id: shift.id, name: shift.name, active: shift.active })
          .from(shift)
          .where(and(eq(shift.organizationId, ctx.organizationId), inArray(shift.id, shiftIds)));
  const shiftById = new Map(shifts.map((s) => [s.id, s]));
  const problems: string[] = [];
  const stages: CheckedStage[] = [];
  for (const [index, input] of inputs.entries()) {
    const n = `Stage ${index + 1}`;
    const before = problems.length;
    if (!isStageType(input.type)) problems.push(`${n}: choose a stage type.`);
    if (!Number.isInteger(input.daysBefore) || input.daysBefore < 0 || input.daysBefore > MAX_STAGE_DAYS_BEFORE) {
      problems.push(`${n}: days before is a whole number from 0 to ${MAX_STAGE_DAYS_BEFORE}.`);
    }
    if (input.shiftId === "") problems.push(`${n}: choose a Shift.`);
    else {
      const found = shiftById.get(input.shiftId);
      if (!found) throw new NotFoundError("Shift");
      if (!found.active) problems.push(`${n}: ${found.name} is inactive; choose an active Shift.`);
    }
    const note = input.note.trim();
    if (note.length > MAX_STAGE_NOTE_LENGTH) problems.push(`${n}: the note is at most ${MAX_STAGE_NOTE_LENGTH} characters.`);
    if (problems.length === before && isStageType(input.type)) {
      stages.push({ type: input.type, daysBefore: input.daysBefore, shiftId: input.shiftId, note: note || null });
    }
  }
  return { stages, problems };
}

function ownerFilter(owner: StageOwner) {
  return "productId" in owner ? eq(stage.productId, owner.productId) : eq(stage.prepId, owner.prepId);
}

async function readStages(db: Queryable, owner: StageOwner): Promise<Stage[]> {
  return db
    .select({ type: stage.type, daysBefore: stage.daysBefore, shiftId: stage.shiftId, shiftName: shift.name, note: stage.note })
    .from(stage)
    .innerJoin(shift, eq(shift.id, stage.shiftId))
    .where(ownerFilter(owner))
    .orderBy(asc(stage.position));
}

async function replaceStages(tx: Tx, ctx: RequestContext, owner: StageOwner, stages: CheckedStage[]) {
  await tx.delete(stage).where(ownerFilter(owner));
  if (stages.length === 0) return;
  await tx.insert(stage).values(
    stages.map((s, position) => ({ id: randomUUID(), organizationId: ctx.organizationId, ...owner, ...s, position })),
  );
}

async function assertOwnProduct(db: Queryable, ctx: RequestContext, productId: string) {
  const [row] = await db
    .select({ id: product.id })
    .from(product)
    .where(and(eq(product.id, productId), eq(product.organizationId, ctx.organizationId)));
  if (!row) throw new NotFoundError("Product");
}

/**
 * The Shift deactivation guard: takes the production-setup lock, then refuses while any active
 * Product's stages use the Shift, naming those Products. Call it in the same transaction as the
 * change, so no stage save can put a stage on the Shift in between.
 */
export async function assertShiftUnused(tx: Tx, ctx: RequestContext, target: { id: string; name: string }) {
  await lockProductionSetup(tx, ctx);
  const users = await tx
    .selectDistinct({ name: product.name, nameKey: product.nameKey })
    .from(stage)
    .innerJoin(product, eq(product.id, stage.productId))
    .where(and(eq(stage.organizationId, ctx.organizationId), eq(stage.shiftId, target.id), eq(product.active, true)))
    .orderBy(asc(product.nameKey));
  if (users.length > 0) {
    throw new ValidationError(
      `${target.name} is used by the stages of ${listNames(users.map((u) => u.name))}. Move those stages to another Shift first.`,
    );
  }
}

/** "A", "A and B", "A, B and C". */
function listNames(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
