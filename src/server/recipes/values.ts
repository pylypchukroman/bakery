/** Recipe vocabulary with no database code, so pages and client forms can import it too. */

import type { StockUnit } from "../stock/values";

/** What a Prep is: a label only, never a limit on which Prep may contain which. */
export const PREP_TYPES = ["dough", "pastry", "cream", "sauce", "filling", "glaze", "other"] as const;
export type PrepType = (typeof PREP_TYPES)[number];

/** Each Prep type's name, as the Preps page shows it. */
export const PREP_TYPE_NAMES: Record<PrepType, string> = {
  dough: "Dough",
  pastry: "Pastry",
  cream: "Cream",
  sauce: "Sauce",
  filling: "Filling",
  glaze: "Glaze",
  other: "Other",
};

export function isPrepType(value: unknown): value is PrepType {
  return typeof value === "string" && (PREP_TYPES as readonly string[]).includes(value);
}

/** A Prep's batch yield as shown: "2.4 kg". */
export function formatYield(quantity: string, unit: StockUnit): string {
  return `${quantity} ${unit}`;
}

/** What a Recipe line uses: a Stock Item, or another Prep. */
export const COMPONENT_KINDS = ["stock_item", "prep"] as const;
export type ComponentKind = (typeof COMPONENT_KINDS)[number];

/** Each component kind's name, as messages and the Recipe form show it. */
export const COMPONENT_KIND_NAMES: Record<ComponentKind, string> = { stock_item: "Stock Item", prep: "Prep" };

/**
 * The "kind:id" text that names one component: a Recipe form's `component` value, and
 * the key for comparing lines. `parseComponentKey` reads it back; the kind is unchecked.
 */
export function componentKey(component: { componentKind: string; componentId: string }): string {
  return `${component.componentKind}:${component.componentId}`;
}

export function parseComponentKey(key: string): { componentKind: string; componentId: string } {
  const [componentKind = "", componentId = ""] = key.split(":");
  return { componentKind, componentId };
}

/** The unit a line is typed and shown in: g for a kg Stock Item or Prep yield, ml for l, each for each. */
export type EntryUnit = "g" | "ml" | "each";

/** One line of a Recipe as shown: its quantity is the text entered, in `entryUnit`. */
export type RecipeLine = {
  componentKind: ComponentKind;
  componentId: string;
  name: string;
  entryUnit: EntryUnit;
  quantity: string;
};

/** One line of a Recipe as submitted: `quantity` is text in the component's entry unit. */
export type RecipeLineInput = { componentKind: string; componentId: string; quantity: string };

/** Something a Recipe line can use, offered in the Recipe form with the unit it's typed in. */
export type RecipeComponent = { componentKind: ComponentKind; componentId: string; name: string; entryUnit: EntryUnit };
