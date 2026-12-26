import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, type Queryable, type Tx } from "../db/client";
import { prep, recipeLine, stockItem } from "../db/schema";
import { NotFoundError } from "../errors";
import { requireRole, type RequestContext } from "../request-context";
import type { StockUnit } from "../stock/values";
import { READ_ROLES } from "./access";
import { parsePositiveDecimal, shiftDecimal, trimDecimal } from "./decimals";
import {
  COMPONENT_KIND_NAMES,
  COMPONENT_KINDS,
  componentKey,
  type ComponentKind,
  type EntryUnit,
  type RecipeComponent,
  type RecipeLine,
  type RecipeLineInput,
} from "./values";

// Recipe lines shared by both Recipe kinds: reading them in entry units, checking a
// submitted set of lines, and replacing an owner's lines. The owner is a Prep or a Product.

/** Whose Recipe: exactly one of a Prep or a Product, as the table's check constraint demands. */
export type RecipeOwner = { prepId: string } | { productId: string };

/** A checked line, ready to store: `quantity` is in the component's base unit. */
export type StoredLine = { componentKind: ComponentKind; componentId: string; quantity: string };

type Component = RecipeComponent & { active: boolean };

/** The recipe_line column that points at each kind of component. */
export const COMPONENT_COLUMNS = {
  stock_item: recipeLine.componentStockItemId,
  prep: recipeLine.componentPrepId,
} satisfies Record<ComponentKind, unknown>;

/**
 * The entry unit for a component kept in this base unit: a Stock Item's unit, or a Prep's
 * yield unit. A line is typed in the entry unit and stored in the base unit.
 */
const ENTRY_UNITS: Record<StockUnit, EntryUnit> = { kg: "g", l: "ml", each: "each" };

/** How far the point moves from entry unit to base unit: g and ml are thousandths of kg and l. */
const TO_BASE: Record<EntryUnit, number> = { g: -3, ml: -3, each: 0 };

/** Entry precision: g and ml to 0.1, each to 0.01. */
const ENTRY_PLACES: Record<EntryUnit, number> = { g: 1, ml: 1, each: 2 };

/** Digits before the point in the entry unit, so the base value fits numeric(14, 4). */
const ENTRY_INTEGER_DIGITS = 9;

/**
 * What a new Recipe line can use: the active Stock Items by name, then the active Preps
 * by name. A Prep's own Recipe (`forPrepId`) never offers the Prep itself.
 */
export async function listRecipeComponents(
  ctx: RequestContext,
  options: { forPrepId?: string } = {},
): Promise<RecipeComponent[]> {
  requireRole(ctx, ...READ_ROLES);
  const db = getDb();
  const [stockRows, prepRows] = await Promise.all([
    db
      .select({ componentId: stockItem.id, name: stockItem.name, unit: stockItem.unit })
      .from(stockItem)
      .where(and(eq(stockItem.organizationId, ctx.organizationId), eq(stockItem.active, true)))
      .orderBy(asc(stockItem.nameKey)),
    db
      .select({ componentId: prep.id, name: prep.name, unit: prep.yieldUnit })
      .from(prep)
      .where(
        and(
          eq(prep.organizationId, ctx.organizationId),
          eq(prep.active, true),
          options.forPrepId ? ne(prep.id, options.forPrepId) : undefined,
        ),
      )
      .orderBy(asc(prep.nameKey)),
  ]);
  return [
    ...stockRows.map(({ unit, ...row }) => ({ componentKind: "stock_item" as const, ...row, entryUnit: ENTRY_UNITS[unit] })),
    ...prepRows.map(({ unit, ...row }) => ({ componentKind: "prep" as const, ...row, entryUnit: ENTRY_UNITS[unit] })),
  ];
}

function ownerFilter(owner: RecipeOwner) {
  return "prepId" in owner ? eq(recipeLine.prepId, owner.prepId) : eq(recipeLine.productId, owner.productId);
}

/** The owner's lines in the order they were entered, each in its entry unit. */
export async function readLines(db: Queryable, owner: RecipeOwner): Promise<RecipeLine[]> {
  const componentPrep = alias(prep, "component_prep");
  const rows = await db
    .select({
      stockItemId: stockItem.id,
      stockItemName: stockItem.name,
      unit: stockItem.unit,
      prepId: componentPrep.id,
      prepName: componentPrep.name,
      prepUnit: componentPrep.yieldUnit,
      quantity: recipeLine.quantity,
    })
    .from(recipeLine)
    .leftJoin(stockItem, eq(stockItem.id, recipeLine.componentStockItemId))
    .leftJoin(componentPrep, eq(componentPrep.id, recipeLine.componentPrepId))
    .where(ownerFilter(owner))
    .orderBy(asc(recipeLine.position));
  return rows.map((row) => {
    const shown = (component: Omit<RecipeLine, "quantity">): RecipeLine => ({
      ...component,
      quantity: shiftDecimal(trimDecimal(row.quantity), -TO_BASE[component.entryUnit]),
    });
    if (row.prepId !== null && row.prepName !== null && row.prepUnit !== null) {
      return shown({
        componentKind: "prep",
        componentId: row.prepId,
        name: row.prepName,
        entryUnit: ENTRY_UNITS[row.prepUnit],
      });
    }
    if (row.stockItemId !== null && row.stockItemName !== null && row.unit !== null) {
      return shown({
        componentKind: "stock_item",
        componentId: row.stockItemId,
        name: row.stockItemName,
        entryUnit: ENTRY_UNITS[row.unit],
      });
    }
    throw new Error("A Recipe line joins to neither a Stock Item nor a Prep.");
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
  db: Queryable,
  ctx: RequestContext,
  owner: RecipeOwner,
  inputs: RecipeLineInput[],
): Promise<{ lines: StoredLine[]; problems: string[] }> {
  const problems: string[] = [];
  const lines: StoredLine[] = [];
  const components = await loadComponents(db, ctx, inputs);
  const existing = new Set((await readLines(db, owner)).map(componentKey));
  const seen = new Set<string>();
  const reportedTwice = new Set<string>();
  for (const input of inputs) {
    if (!isComponentKind(input.componentKind)) {
      problems.push("A Recipe line uses a Stock Item or a Prep.");
      continue;
    }
    const component = components.get(componentKey(input));
    if (!component) throw new NotFoundError(COMPONENT_KIND_NAMES[input.componentKind]);
    const entryUnit = component.entryUnit;
    const quantity = parsePositiveDecimal(input.quantity, ENTRY_PLACES[entryUnit], ENTRY_INTEGER_DIGITS);
    if (!quantity) problems.push(quantityProblem(component.name, entryUnit));
    const key = componentKey(component);
    if (!component.active && !existing.has(key)) {
      problems.push(`${component.name} is inactive and can't be added to a Recipe.`);
    }
    if (seen.has(key)) {
      if (!reportedTwice.has(key)) problems.push(`${component.name} appears more than once; give it one line.`);
      reportedTwice.add(key);
    }
    seen.add(key);
    if (quantity) {
      lines.push({
        componentKind: component.componentKind,
        componentId: component.componentId,
        quantity: shiftDecimal(quantity, TO_BASE[entryUnit]),
      });
    }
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
      componentPrepId: line.componentKind === "prep" ? line.componentId : null,
      quantity: line.quantity,
      position,
    })),
  );
}

/** The submitted components found in the caller's Organization, keyed "kind:id". */
async function loadComponents(db: Queryable, ctx: RequestContext, inputs: RecipeLineInput[]): Promise<Map<string, Component>> {
  const idsOf = (kind: ComponentKind) => inputs.filter((i) => i.componentKind === kind).map((i) => i.componentId);
  const stockIds = idsOf("stock_item");
  const prepIds = idsOf("prep");
  const [stockRows, prepRows] = await Promise.all([
    stockIds.length === 0
      ? []
      : db
          .select({ componentId: stockItem.id, name: stockItem.name, unit: stockItem.unit, active: stockItem.active })
          .from(stockItem)
          .where(and(eq(stockItem.organizationId, ctx.organizationId), inArray(stockItem.id, stockIds))),
    prepIds.length === 0
      ? []
      : db
          .select({ componentId: prep.id, name: prep.name, unit: prep.yieldUnit, active: prep.active })
          .from(prep)
          .where(and(eq(prep.organizationId, ctx.organizationId), inArray(prep.id, prepIds))),
  ]);
  const components: Component[] = [
    ...stockRows.map(({ unit, ...row }) => ({ componentKind: "stock_item" as const, entryUnit: ENTRY_UNITS[unit], ...row })),
    ...prepRows.map(({ unit, ...row }) => ({ componentKind: "prep" as const, entryUnit: ENTRY_UNITS[unit], ...row })),
  ];
  return new Map(components.map((c) => [componentKey(c), c]));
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
