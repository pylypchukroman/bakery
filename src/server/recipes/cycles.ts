import { and, eq, isNotNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Tx } from "../db/client";
import { prep, recipeLine } from "../db/schema";
import type { RequestContext } from "../request-context";

/**
 * The refusal for a Prep whose Recipe, with these Prep components in place of its
 * current ones, would contain the Prep itself, or null. The message shows one loop by
 * name: "Levain can't contain itself: Levain → Sourdough → Levain."
 */
export async function cycleProblem(
  tx: Tx,
  ctx: RequestContext,
  prepId: string,
  componentPrepIds: string[],
): Promise<string | null> {
  const owner = alias(prep, "owner");
  const edges = await tx
    .select({ from: recipeLine.prepId, to: recipeLine.componentPrepId })
    .from(recipeLine)
    .where(and(eq(recipeLine.organizationId, ctx.organizationId), isNotNull(recipeLine.componentPrepId)));
  const children = new Map<string, string[]>();
  for (const { from, to } of edges) {
    if (!from || !to || from === prepId) continue;
    children.set(from, [...(children.get(from) ?? []), to]);
  }
  children.set(prepId, componentPrepIds);

  const path = loopFrom(prepId, children);
  if (!path) return null;
  const names = new Map(
    (await tx.select({ id: owner.id, name: owner.name }).from(owner).where(eq(owner.organizationId, ctx.organizationId))).map(
      (row) => [row.id, row.name],
    ),
  );
  const shown = path.map((id) => names.get(id) ?? "?");
  return `${shown[0]} can't contain itself: ${shown.join(" → ")}.`;
}

/** A path start → … → start through `children`, or null. Each Prep is explored once. */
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
