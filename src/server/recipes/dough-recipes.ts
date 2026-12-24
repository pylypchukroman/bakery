import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { dough } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import { trimDecimal } from "./decimals";
import { parseYield, YIELD_PROBLEM } from "./doughs";
import { checkLines, readLines, replaceLines } from "./recipe-lines";
import type { RecipeLine, RecipeLineInput } from "./values";

/** A Dough's Recipe: one batch as it's mixed, and the weight in kg that batch yields. No lines: "No Recipe yet". */
export type DoughRecipe = { yieldKg: string; lines: RecipeLine[] };

const READ_ROLES = ["org_admin", "production"] as const;

export async function getDoughRecipe(ctx: RequestContext, doughId: string): Promise<DoughRecipe> {
  requireRole(ctx, ...READ_ROLES);
  const db = getDb();
  const [owner] = await db.select({ yieldKg: dough.yieldKg }).from(dough).where(ownDough(ctx, doughId));
  if (!owner) throw new NotFoundError("Dough");
  return { yieldKg: trimDecimal(owner.yieldKg), lines: await readLines(db, { doughId }) };
}

/**
 * Replaces the Dough's yield and all its lines with these, in one transaction.
 * Lines are typed in their entry unit (g, ml or each). Any problem saves nothing,
 * and the ValidationError lists every problem found.
 */
export async function saveDoughRecipe(
  ctx: RequestContext,
  doughId: string,
  input: { yieldKg: string; lines: RecipeLineInput[] },
): Promise<DoughRecipe> {
  requireRole(ctx, "org_admin");
  const db = getDb();
  const [owner] = await db.select({ id: dough.id }).from(dough).where(ownDough(ctx, doughId));
  if (!owner) throw new NotFoundError("Dough");

  const yieldKg = parseYield(input.yieldKg);
  const { lines, problems } = await checkLines(db, ctx, { doughId }, input.lines);
  if (!yieldKg) problems.unshift(YIELD_PROBLEM);
  if (problems.length > 0 || !yieldKg) throw new ValidationError(problems);

  await db.transaction(async (tx) => {
    await tx.update(dough).set({ yieldKg, updatedAt: new Date() }).where(ownDough(ctx, doughId));
    await replaceLines(tx, ctx, { doughId }, lines);
  });
  return getDoughRecipe(ctx, doughId);
}

function ownDough(ctx: RequestContext, id: string) {
  return and(eq(dough.id, id), eq(dough.organizationId, ctx.organizationId));
}
