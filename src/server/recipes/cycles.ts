import { and, eq, isNotNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { getDb } from "../db/client";
import { dough, recipeLine } from "../db/schema";
import type { RequestContext } from "../request-context";

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Holds the Organization's Recipe graph still until the transaction ends, so two saves
 * can't each pass the cycle check and together make a loop.
 */
export async function lockDoughGraph(tx: Tx, ctx: RequestContext) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`recipe-graph:${ctx.organizationId}`}))`);
}

/**
 * The refusal for a Dough whose Recipe, with these Dough components in place of its
 * current ones, would contain the Dough itself, or null. The message shows one loop by
 * name: "Levain can't contain itself: Levain → Sourdough → Levain."
 */
export async function cycleProblem(
  tx: Tx,
  ctx: RequestContext,
  doughId: string,
  componentDoughIds: string[],
): Promise<string | null> {
  const owner = alias(dough, "owner");
  const edges = await tx
    .select({ from: recipeLine.doughId, to: recipeLine.componentDoughId })
    .from(recipeLine)
    .where(and(eq(recipeLine.organizationId, ctx.organizationId), isNotNull(recipeLine.componentDoughId)));
  const children = new Map<string, string[]>();
  for (const { from, to } of edges) {
    if (!from || !to || from === doughId) continue;
    children.set(from, [...(children.get(from) ?? []), to]);
  }
  children.set(doughId, componentDoughIds);

  const path = loopFrom(doughId, children);
  if (!path) return null;
  const names = new Map(
    (await tx.select({ id: owner.id, name: owner.name }).from(owner).where(eq(owner.organizationId, ctx.organizationId))).map(
      (row) => [row.id, row.name],
    ),
  );
  const shown = path.map((id) => names.get(id) ?? "?");
  return `${shown[0]} can't contain itself: ${shown.join(" → ")}.`;
}

/** A path start → … → start through `children`, or null. Each Dough is explored once. */
function loopFrom(start: string, children: Map<string, string[]>): string[] | null {
  const explored = new Set<string>();
  const walk = (id: string, path: string[]): string[] | null => {
    for (const child of children.get(id) ?? []) {
      if (child === start) return [...path, child];
      if (explored.has(child)) continue;
      explored.add(child);
      const found = walk(child, [...path, child]);
      if (found) return found;
    }
    return null;
  };
  return walk(start, [start]);
}
