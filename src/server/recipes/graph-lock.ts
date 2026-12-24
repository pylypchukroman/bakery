import { sql } from "drizzle-orm";
import type { Tx } from "../db/client";
import type { RequestContext } from "../request-context";

/**
 * Holds the Organization's Recipe graph still until the transaction ends. Every Recipe
 * save and every deactivation guard takes it first, so two saves can't each pass the
 * cycle check and together make a loop, and a save can't add a component that a
 * deactivation, checking at the same moment, found unused.
 */
export async function lockRecipeGraph(tx: Tx, ctx: RequestContext) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`recipe-graph:${ctx.organizationId}`}))`);
}
