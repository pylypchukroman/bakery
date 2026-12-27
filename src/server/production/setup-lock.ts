import { sql } from "drizzle-orm";
import type { Tx } from "../db/client";
import type { RequestContext } from "../request-context";

/**
 * Holds the Organization's production setup still until the transaction ends. Stage saves and
 * the Shift deactivation guard take it first, so a save can't put a stage on a Shift that a
 * deactivation, checking at the same moment, found unused.
 */
export async function lockProductionSetup(tx: Tx, ctx: RequestContext) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`production-setup:${ctx.organizationId}`}))`);
}
