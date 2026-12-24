/** Recipe vocabulary with no database code, so pages and client forms can import it too. */

/** What a Recipe line uses: a Stock Item, or another Dough. */
export const COMPONENT_KINDS = ["stock_item", "dough"] as const;
export type ComponentKind = (typeof COMPONENT_KINDS)[number];

/** The unit a line is typed and shown in: g for kg Stock Items and Doughs, ml for l, each for each. */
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
