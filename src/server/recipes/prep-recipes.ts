import { randomUUID } from "node:crypto";
import { getDb } from "../db/client";
import { prep } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { trimDecimal } from "./decimals";
import { READ_ROLES } from "./access";
import { checkNewPrep, insertPrep, ownPrep, parseYield, type Prep, yieldProblem } from "./preps";
import { cycleProblem } from "./cycles";
import { lockRecipeGraph } from "./graph-lock";
import { checkLines, readLines, replaceLines } from "./recipe-lines";
import type { RecipeLine, RecipeLineInput } from "./values";

/** A Prep's Recipe: one batch as it's mixed, and how much it yields in the Prep's yield unit. No lines: "No Recipe yet". */
export type PrepRecipe = { yieldQuantity: string; lines: RecipeLine[] };

export async function getPrepRecipe(ctx: RequestContext, prepId: string): Promise<PrepRecipe> {
  requireRole(ctx, ...READ_ROLES);
  const db = getDb();
  const [owner] = await db.select({ yieldQuantity: prep.yieldQuantity }).from(prep).where(ownPrep(ctx, prepId));
  if (!owner) throw new NotFoundError("Prep");
  return { yieldQuantity: trimDecimal(owner.yieldQuantity), lines: await readLines(db, { prepId }) };
}

/**
 * Replaces the Prep's yield and all its lines with these, in one transaction.
 * Lines are typed in their entry unit (g, ml or each). Any problem saves nothing,
 * and the ValidationError lists every problem found. A Recipe that would make the
 * Prep contain itself, directly or through other Preps, is refused.
 */
export async function savePrepRecipe(
  ctx: RequestContext,
  prepId: string,
  input: { yieldQuantity: string; lines: RecipeLineInput[] },
): Promise<PrepRecipe> {
  requireRole(ctx, "org_admin");
  const db = getDb();
  const [owner] = await db.select({ yieldUnit: prep.yieldUnit }).from(prep).where(ownPrep(ctx, prepId));
  if (!owner) throw new NotFoundError("Prep");

  await db.transaction(async (tx) => {
    // Checked under the lock, so the Recipe graph the checks see is the one saved into.
    await lockRecipeGraph(tx, ctx);
    const yieldQuantity = parseYield(input.yieldQuantity, owner.yieldUnit);
    const { lines, problems } = await checkLines(tx, ctx, { prepId }, input.lines);
    if (!yieldQuantity) problems.unshift(yieldProblem(owner.yieldUnit));
    // Every submitted Prep line counts, even one with a bad quantity, so a loop is listed with the other problems.
    const prepIds = input.lines.filter((line) => line.componentKind === "prep").map((line) => line.componentId);
    const loop = await cycleProblem(tx, ctx, prepId, prepIds);
    if (loop) problems.push(loop);
    if (problems.length > 0 || !yieldQuantity) throw new ValidationError(problems);

    await tx.update(prep).set({ yieldQuantity, updatedAt: new Date() }).where(ownPrep(ctx, prepId));
    await replaceLines(tx, ctx, { prepId }, lines);
  });
  return getPrepRecipe(ctx, prepId);
}

/**
 * Creates a Prep and its whole Recipe together, in one transaction under the Recipe-graph
 * lock: the Prep's name, type, yield and yield unit, and its lines in their entry units.
 * Anything wrong creates nothing, and the ValidationError lists every problem: the Prep's
 * fields first, then the lines. At least one line is required. A new Prep can't be in a
 * loop, since nothing uses it yet.
 */
export async function createPrepWithRecipe(
  ctx: RequestContext,
  input: { name: string; type: string; yieldQuantity: string; yieldUnit: string; lines: RecipeLineInput[] },
): Promise<Prep> {
  requireRole(ctx, "org_admin");
  return getDb().transaction(async (tx) => {
    await lockRecipeGraph(tx, ctx);
    const checked = await checkNewPrep(tx, ctx, input);
    // The new Prep's id is chosen now, so its (still empty) Recipe is the owner the lines are checked for.
    const owner = { prepId: randomUUID() };
    const { lines, problems } = await checkLines(tx, ctx, owner, input.lines);
    if (input.lines.length === 0) problems.push("A new Prep needs at least one Recipe line.");
    const all = [...checked.problems, ...problems];
    if (!checked.prep || all.length > 0) throw new ValidationError(all);
    const created = await insertPrep(tx, ctx, { id: owner.prepId, ...checked.prep });
    await replaceLines(tx, ctx, owner, lines);
    return created;
  });
}
