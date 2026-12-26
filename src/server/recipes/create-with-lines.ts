import { randomUUID } from "node:crypto";
import { getDb, type Tx } from "../db/client";
import { ValidationError } from "../errors";
import type { RequestContext } from "../request-context";
import { lockRecipeGraph } from "./graph-lock";
import { checkLines, replaceLines, type RecipeOwner } from "./recipe-lines";
import type { RecipeLineInput } from "./values";

/**
 * Creates a Recipe owner (a Prep or a Product) and its lines together, in one transaction
 * under the Recipe-graph lock. `check` vets the owner's own fields; `extra` may add
 * problems that need the submitted lines (a Prep's loop check). Anything wrong creates
 * nothing, and the ValidationError lists every problem: the owner's fields, then the
 * lines, then `extra`'s. At least one line is required (`noLines` is that problem).
 */
export async function createWithLines<Values, Created>(
  ctx: RequestContext,
  lines: RecipeLineInput[],
  spec: {
    owner: (id: string) => RecipeOwner;
    noLines: string;
    check: (tx: Tx) => Promise<{ values: Values | null; problems: string[] }>;
    extra?: (tx: Tx, id: string) => Promise<string | null>;
    insert: (tx: Tx, id: string, values: Values) => Promise<Created>;
  },
): Promise<Created> {
  return getDb().transaction(async (tx) => {
    await lockRecipeGraph(tx, ctx);
    const checked = await spec.check(tx);
    // The new owner's id is chosen now, so its (still empty) Recipe is the owner the lines are checked for.
    const id = randomUUID();
    const owner = spec.owner(id);
    const { lines: stored, problems } = await checkLines(tx, ctx, owner, lines);
    if (lines.length === 0) problems.push(spec.noLines);
    const extra = await spec.extra?.(tx, id);
    if (extra) problems.push(extra);
    const all = [...checked.problems, ...problems];
    if (checked.values === null || all.length > 0) throw new ValidationError(all);
    const created = await spec.insert(tx, id, checked.values);
    await replaceLines(tx, ctx, owner, stored);
    return created;
  });
}
