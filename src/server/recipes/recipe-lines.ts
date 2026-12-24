import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/client";
import { recipeLine, stockItem } from "../db/schema";
import { NotFoundError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import type { StockUnit } from "../stock/values";
import { parsePositiveDecimal, shiftDecimal, trimDecimal } from "./decimals";
import {
  COMPONENT_KINDS,
  type ComponentKind,
  type EntryUnit,
  type RecipeComponent,
  type RecipeLine,
  type RecipeLineInput,
} from "./values";

// Recipe lines shared by both Recipe kinds: reading them in entry units, checking a
// submitted set of lines, and replacing an owner's lines. The owner is a Dough here;
// a Product owner (#18) uses the same functions with `productId`.

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Whose Recipe: exactly one of a Dough or a Product, as the table's check constraint demands. */
export type RecipeOwner = { doughId: string } | { productId: string };

/** A checked line, ready to store: `quantity` is in the component's base unit. */
export type StoredLine = { componentKind: ComponentKind; componentId: string; quantity: string };

type Component = { kind: ComponentKind; id: string; name: string; unit: StockUnit; active: boolean };

const ENTRY_UNITS: Record<StockUnit, EntryUnit> = { kg: "g", l: "ml", each: "each" };

/** How far the point moves from entry unit to base unit: g and ml are thousandths of kg and l. */
const TO_BASE: Record<EntryUnit, number> = { g: -3, ml: -3, each: 0 };

/** Entry precision: g and ml to 0.1, each to 0.01. */
const ENTRY_PLACES: Record<EntryUnit, number> = { g: 1, ml: 1, each: 2 };

/** Digits before the point in the entry unit, so the base value fits numeric(14, 4). */
const ENTRY_INTEGER_DIGITS = 9;

/** What a new Recipe line can use: the active Stock Items, by name. Doughs as components come with #26. */
export async function listRecipeComponents(ctx: RequestContext): Promise<RecipeComponent[]> {
  requireRole(ctx, "org_admin", "production");
  const rows = await getDb()
    .select({ componentId: stockItem.id, name: stockItem.name, unit: stockItem.unit })
    .from(stockItem)
    .where(and(eq(stockItem.organizationId, ctx.organizationId), eq(stockItem.active, true)))
    .orderBy(asc(stockItem.nameKey));
  return rows.map((row) => ({
    componentKind: "stock_item",
    componentId: row.componentId,
    name: row.name,
    entryUnit: ENTRY_UNITS[row.unit],
  }));
}

function ownerFilter(owner: RecipeOwner) {
  return "doughId" in owner ? eq(recipeLine.doughId, owner.doughId) : eq(recipeLine.productId, owner.productId);
}

/** The owner's lines in the order they were entered, each in its entry unit. */
export async function readLines(db: Db | Tx, owner: RecipeOwner): Promise<RecipeLine[]> {
  const rows = await db
    .select({ componentId: stockItem.id, name: stockItem.name, unit: stockItem.unit, quantity: recipeLine.quantity })
    .from(recipeLine)
    .innerJoin(stockItem, eq(stockItem.id, recipeLine.componentStockItemId))
    .where(ownerFilter(owner))
    .orderBy(asc(recipeLine.position));
  return rows.map((row) => {
    const entryUnit = ENTRY_UNITS[row.unit];
    return {
      componentKind: "stock_item",
      componentId: row.componentId,
      name: row.name,
      entryUnit,
      quantity: shiftDecimal(trimDecimal(row.quantity), -TO_BASE[entryUnit]),
    };
  });
}

/**
 * Checks submitted lines and converts them to base units. Every problem is collected,
 * in line order, so the caller can refuse once with all of them. A component that
 * isn't in the caller's Organization reads as not found. An inactive component is
 * refused unless the owner's Recipe already has it (data from before the deactivation
 * guard), so editing one line never forces fixing another.
 */
export async function checkLines(
  db: Db,
  ctx: RequestContext,
  owner: RecipeOwner,
  inputs: RecipeLineInput[],
): Promise<{ lines: StoredLine[]; problems: string[] }> {
  const problems: string[] = [];
  const lines: StoredLine[] = [];
  const components = await loadComponents(db, ctx, inputs);
  const existing = new Set((await readLines(db, owner)).map((line) => `${line.componentKind}:${line.componentId}`));
  const seen = new Set<string>();
  const reportedTwice = new Set<string>();
  for (const input of inputs) {
    if (!isComponentKind(input.componentKind)) {
      problems.push("A Recipe line uses a Stock Item or a Dough.");
      continue;
    }
    if (input.componentKind === "dough") {
      problems.push("Doughs can't be added to a Recipe yet.");
      continue;
    }
    const component = components.get(input.componentId);
    if (!component) throw new NotFoundError("Stock Item");
    const entryUnit = ENTRY_UNITS[component.unit];
    const quantity = parsePositiveDecimal(input.quantity, ENTRY_PLACES[entryUnit], ENTRY_INTEGER_DIGITS);
    if (!quantity) problems.push(quantityProblem(component.name, entryUnit));
    const key = `${component.kind}:${component.id}`;
    if (!component.active && !existing.has(key)) {
      problems.push(`${component.name} is inactive and can't be added to a Recipe.`);
    }
    if (seen.has(key)) {
      if (!reportedTwice.has(key)) problems.push(`${component.name} appears more than once; give it one line.`);
      reportedTwice.add(key);
    }
    seen.add(key);
    if (quantity) lines.push({ componentKind: component.kind, componentId: component.id, quantity: shiftDecimal(quantity, TO_BASE[entryUnit]) });
  }
  return { lines, problems };
}

/** Replaces all of the owner's lines with these, in this order. */
export async function replaceLines(tx: Tx, ctx: RequestContext, owner: RecipeOwner, lines: StoredLine[]) {
  await tx.delete(recipeLine).where(ownerFilter(owner));
  if (lines.length === 0) return;
  await tx.insert(recipeLine).values(
    lines.map((line, position) => ({
      id: randomUUID(),
      organizationId: ctx.organizationId,
      ...owner,
      componentStockItemId: line.componentKind === "stock_item" ? line.componentId : null,
      componentDoughId: line.componentKind === "dough" ? line.componentId : null,
      quantity: line.quantity,
      position,
    })),
  );
}

async function loadComponents(db: Db, ctx: RequestContext, inputs: RecipeLineInput[]): Promise<Map<string, Component>> {
  const ids = inputs.filter((i) => i.componentKind === "stock_item").map((i) => i.componentId);
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: stockItem.id, name: stockItem.name, unit: stockItem.unit, active: stockItem.active })
    .from(stockItem)
    .where(and(eq(stockItem.organizationId, ctx.organizationId), inArray(stockItem.id, ids)));
  return new Map(rows.map((row) => [row.id, { kind: "stock_item" as const, ...row }]));
}

function quantityProblem(name: string, unit: EntryUnit): string {
  const places = ENTRY_PLACES[unit];
  const decimals = `at most ${places} decimal${places === 1 ? "" : "s"}`;
  return unit === "each"
    ? `${name}: the quantity is a number greater than 0, with ${decimals}.`
    : `${name}: the quantity is a number of ${unit} greater than 0, with ${decimals}.`;
}

function isComponentKind(value: string): value is ComponentKind {
  return (COMPONENT_KINDS as readonly string[]).includes(value);
}
