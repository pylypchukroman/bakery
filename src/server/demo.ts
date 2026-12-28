import { listProducts, listCustomers, type Customer } from "./catalog";
import { nameKey } from "./catalog/names";
import { addDays, isoWeekday, todayIn } from "./dates";
import { deliveredQuantities, getOrder, listOrders, ORDER_SOURCES, saveOrder, type OrderDetail, type OrderSource } from "./orders";
import { getOrderCutoff, getOrganization } from "./organizations";
import {
  createShift,
  getPrepStages,
  getProductionSettings,
  getProductStages,
  listShifts,
  savePrepStages,
  saveProductStages,
  setProductionSettings,
  type StageInput,
} from "./production";
import {
  createPurchaseOrder,
  createReceivedPurchaseOrder,
  createSupplier,
  listOpenPurchaseOrders,
  listReceivedPurchaseOrders,
  listSuppliers,
  receivePurchaseOrder,
  type Supplier,
} from "./purchasing";
import {
  createPrepWithRecipe,
  createProductWithRecipe,
  getPrepRecipe,
  getProductRecipe,
  getRecipeUsage,
  listPreps,
  savePrepRecipe,
  saveProductRecipe,
  type Prep,
  type RecipeLineInput,
} from "./recipes";
import type { RequestContext } from "./request-context";
import { findOrganization, BAKERY_SLUG } from "./seed";
import {
  createStockItem,
  listStockCounts,
  listStockItems,
  saveStockCount,
  setStockItemPurchasing,
  type StockItem,
  type StockItemKind,
  type StockUnit,
} from "./stock";

// Demo data for trying every screen: fills the seeded Wattle Street Bakery with Suppliers, Stock
// Items, Preps, Recipes, Shifts, stages, a Stock Count, Purchase Orders and recent Orders, all
// through the domain modules' public functions so the real rules check it.
//
// It never deletes or changes what is already there. Anything whose name exists is used as it is,
// or skipped. The only things filled in on existing records are the empty ones the demo needs: a
// Product's Recipe, stages and production settings while they are still empty, and a Prep's Recipe
// and stages while it has no Recipe lines. Running it twice changes nothing the second time.
// Dates are relative to today in the bakery's timezone.

/** What one run created, filled in and left alone, by section. */
export type DemoSummary = { sections: { title: string; created: string[]; skipped: string[] }[] };

type Section = DemoSummary["sections"][number];

// ---------------------------------------------------------------------------------------------
// The example bakery

type SupplierKey = "mill" | "dairy" | "wholesale" | "packaging" | "eggs";

const SUPPLIERS: { key: SupplierKey; name: string; deliveryWeekdays: number[]; deadlineDaysBefore: number; deadlineTime: string }[] = [
  { key: "mill", name: "Riverina Flour Mill", deliveryWeekdays: [2, 5], deadlineDaysBefore: 2, deadlineTime: "12:00" },
  { key: "dairy", name: "Southern Dairy Co", deliveryWeekdays: [1, 3, 5], deadlineDaysBefore: 1, deadlineTime: "14:00" },
  { key: "wholesale", name: "Harbour Wholesale", deliveryWeekdays: [1, 4], deadlineDaysBefore: 1, deadlineTime: "16:00" },
  { key: "packaging", name: "PackRight Packaging", deliveryWeekdays: [3], deadlineDaysBefore: 3, deadlineTime: "10:00" },
  { key: "eggs", name: "Hilltop Eggs & Produce", deliveryWeekdays: [2, 4, 6], deadlineDaysBefore: 1, deadlineTime: "12:00" },
];

/**
 * How the Stock Count leaves each Stock Item: comfortably stocked, below Safety Stock (so the
 * Purchase List orders it), already short today, or never counted ("needs a count").
 */
type CountLevel = "normal" | "low" | "short" | "uncounted";

type StockItemSpec = {
  name: string;
  /** Used instead when `name` exists with another kind or unit, or is inactive. */
  alt: string;
  kind: StockItemKind;
  unit: StockUnit;
  supplier: SupplierKey;
  pack: string;
  /** Safety Stock as days of average usage; `minSafety` when it uses little or nothing. */
  safetyDays: number;
  minSafety: number;
  level: CountLevel;
};

const item = (
  name: string,
  unit: StockUnit,
  supplier: SupplierKey,
  pack: string,
  safetyDays: number,
  minSafety: number,
  level: CountLevel = "normal",
  kind: StockItemKind = "ingredient",
): StockItemSpec => ({ name, alt: `${name} (demo)`, kind, unit, supplier, pack, safetyDays, minSafety, level });

const STOCK_ITEMS: StockItemSpec[] = [
  item("Bread flour", "kg", "mill", "25", 4, 25, "low"),
  item("Pastry flour", "kg", "mill", "25", 4, 25),
  item("Rye flour", "kg", "mill", "20", 4, 10),
  item("Wholemeal flour", "kg", "mill", "20", 4, 10),
  { ...item("Butter", "kg", "dairy", "10", 3, 10), alt: "Unsalted butter" },
  item("Milk", "l", "dairy", "10", 2, 10),
  item("Cream", "l", "dairy", "5", 2, 5),
  item("Eggs", "each", "eggs", "180", 2, 60),
  item("Caster sugar", "kg", "wholesale", "15", 5, 10),
  item("Brown sugar", "kg", "wholesale", "10", 5, 5),
  item("Sea salt", "kg", "wholesale", "10", 7, 5),
  item("Fresh yeast", "kg", "wholesale", "1", 3, 1),
  item("Chocolate batons", "each", "wholesale", "300", 4, 300, "short"),
  item("Almond meal", "kg", "wholesale", "5", 5, 5, "low"),
  item("Flaked almonds", "kg", "wholesale", "1", 5, 1),
  item("Ground cinnamon", "kg", "wholesale", "1", 7, 0.5, "uncounted"),
  item("Sesame seeds", "kg", "wholesale", "5", 7, 1),
  item("Seed mix", "kg", "wholesale", "5", 5, 2),
  item("Olive oil", "l", "wholesale", "4", 5, 4),
  item("Paper bags", "each", "packaging", "1000", 7, 500, "low", "packaging"),
  item("Bread bags", "each", "packaging", "500", 7, 250, "normal", "packaging"),
  item("Baguette bags", "each", "packaging", "500", 7, 250, "normal", "packaging"),
  item("Pastry boxes", "each", "packaging", "100", 7, 50, "normal", "packaging"),
  item("Labels", "each", "packaging", "1000", 7, 500, "uncounted", "packaging"),
];

type LineSpec = { kind: "stock_item" | "prep"; name: string; quantity: number };
const s = (name: string, quantity: number): LineSpec => ({ kind: "stock_item", name, quantity });
const p = (name: string, quantity: number): LineSpec => ({ kind: "prep", name, quantity });

type StageSpec = { type: string; daysBefore: number; shift: string; note?: string };
const stage = (type: string, daysBefore: number, shift: string, note?: string): StageSpec => ({ type, daysBefore, shift, note });

type PrepSpec = {
  name: string;
  /** Existing Preps that already stand for this one, used in its place. */
  adopt?: string[];
  type: string;
  /** In kg. */
  yieldQuantity: number;
  lines: LineSpec[];
  stages: StageSpec[];
};

/** In dependency order: a Prep comes after the Preps it uses. Water isn't a Stock Item, so yields exceed the lines. */
const PREPS: PrepSpec[] = [
  {
    name: "Levain",
    type: "dough",
    yieldQuantity: 2,
    lines: [s("Bread flour", 900), s("Rye flour", 100)],
    stages: [stage("mix", 1, "Afternoon", "Feed 1:5:5, leave at room temperature")],
  },
  {
    name: "Croissant dough",
    adopt: ["Croissant dought"],
    type: "dough",
    yieldQuantity: 10,
    lines: [s("Pastry flour", 5000), s("Butter", 2500), s("Milk", 1250), s("Caster sugar", 550), s("Sea salt", 100), s("Fresh yeast", 200)],
    stages: [stage("mix", 1, "Day", "Mix the détrempe and chill"), stage("laminate", 1, "Day", "Lock in the butter, 3 single folds")],
  },
  {
    name: "Brioche dough",
    type: "dough",
    yieldQuantity: 5,
    lines: [s("Pastry flour", 2200), s("Eggs", 22), s("Butter", 1000), s("Milk", 300), s("Caster sugar", 250), s("Sea salt", 45), s("Fresh yeast", 90)],
    stages: [stage("mix", 1, "Day", "Mix and chill overnight")],
  },
  {
    name: "Sourdough base",
    type: "dough",
    yieldQuantity: 10,
    lines: [s("Bread flour", 5000), s("Wholemeal flour", 500), p("Levain", 1100), s("Sea salt", 120)],
    stages: [stage("mix", 0, "Day", "Autolyse 30 min, bulk ferment 4 h with folds")],
  },
  {
    name: "Rye sour",
    type: "dough",
    yieldQuantity: 3,
    lines: [s("Rye flour", 1400), p("Levain", 200)],
    stages: [stage("mix", 1, "Afternoon", "Leave 16 h at room temperature")],
  },
  {
    name: "Almond cream",
    type: "filling",
    yieldQuantity: 4,
    lines: [s("Butter", 1000), s("Caster sugar", 1000), s("Eggs", 18), s("Almond meal", 1000)],
    stages: [stage("mix", 1, "Day")],
  },
  {
    name: "Pastry cream",
    type: "cream",
    yieldQuantity: 3,
    lines: [s("Milk", 1500), s("Cream", 500), s("Caster sugar", 400), s("Eggs", 10), s("Pastry flour", 200), s("Butter", 150)],
    stages: [stage("mix", 1, "Day", "Cook, cover with film and chill")],
  },
  {
    // Frangipane: almond cream lightened with pastry cream, a Prep made of Preps.
    name: "Croissant filling",
    type: "filling",
    yieldQuantity: 3,
    lines: [p("Almond cream", 2000), p("Pastry cream", 1000)],
    stages: [stage("mix", 0, "Day")],
  },
  {
    name: "Cinnamon filling",
    type: "filling",
    yieldQuantity: 2,
    lines: [s("Butter", 700), s("Brown sugar", 1000), s("Ground cinnamon", 100), s("Pastry flour", 200)],
    stages: [stage("mix", 0, "Day")],
  },
  {
    name: "Egg wash",
    type: "glaze",
    yieldQuantity: 1,
    lines: [s("Eggs", 15), s("Milk", 200), s("Sea salt", 5)],
    stages: [stage("mix", 0, "Night", "Make fresh for the bake")],
  },
];

type ProductSpec = {
  name: string;
  lines: LineSpec[];
  /** Empty on purpose for some, so the plan warns about them. */
  stages: StageSpec[];
  buffer: string;
  piecesPerTray: number | null;
};

const PASTRY_STAGES = [stage("shape", 1, "Day", "Retard overnight"), stage("bake", 1, "Night")];
const LOAF_STAGES = [stage("shape", 1, "Afternoon", "Cold retard overnight"), stage("bake", 1, "Night")];

const PRODUCTS: ProductSpec[] = [
  {
    name: "Sourdough Loaf",
    lines: [p("Sourdough base", 950), s("Bread bags", 1), s("Labels", 1)],
    stages: LOAF_STAGES,
    buffer: "5",
    piecesPerTray: 8,
  },
  {
    name: "Seeded Rye",
    lines: [p("Rye sour", 250), s("Rye flour", 300), s("Bread flour", 100), s("Seed mix", 80), s("Sea salt", 10), s("Bread bags", 1), s("Labels", 1)],
    stages: [stage("mix", 1, "Day"), ...LOAF_STAGES],
    buffer: "0",
    piecesPerTray: 8,
  },
  {
    name: "Baguette",
    lines: [s("Bread flour", 220), p("Levain", 40), s("Sea salt", 5), s("Fresh yeast", 2), s("Baguette bags", 1)],
    stages: [stage("mix", 1, "Afternoon"), stage("shape", 1, "Night"), stage("bake", 1, "Night", "Steam, 12 scores")],
    buffer: "0",
    piecesPerTray: 5,
  },
  {
    name: "Ciabatta",
    lines: [s("Bread flour", 180), p("Levain", 30), s("Olive oil", 10), s("Sea salt", 4), s("Fresh yeast", 2), s("Paper bags", 1)],
    stages: [],
    buffer: "0",
    piecesPerTray: 10,
  },
  {
    name: "Focaccia",
    lines: [s("Bread flour", 300), s("Olive oil", 40), s("Sea salt", 7), s("Fresh yeast", 3), s("Paper bags", 1)],
    stages: [],
    buffer: "0",
    piecesPerTray: null,
  },
  {
    name: "Croissant",
    lines: [p("Croissant dough", 85), p("Egg wash", 3), s("Paper bags", 1)],
    stages: PASTRY_STAGES,
    buffer: "8",
    piecesPerTray: 12,
  },
  {
    name: "Pain au Chocolat",
    lines: [p("Croissant dough", 80), s("Chocolate batons", 2), p("Egg wash", 3), s("Paper bags", 1)],
    stages: PASTRY_STAGES,
    buffer: "5",
    piecesPerTray: 12,
  },
  {
    name: "Almond Croissant",
    lines: [p("Croissant dough", 85), p("Croissant filling", 40), s("Flaked almonds", 5), s("Pastry boxes", 0.25)],
    stages: [stage("shape", 1, "Day", "Fill with frangipane, retard overnight"), stage("bake", 1, "Night"), stage("finish", 0, "Day", "Dust with icing sugar")],
    buffer: "0",
    piecesPerTray: 12,
  },
  {
    name: "Cinnamon Scroll",
    lines: [p("Brioche dough", 90), p("Cinnamon filling", 25), s("Paper bags", 1)],
    stages: [stage("shape", 1, "Afternoon", "Roll, cut and retard"), stage("bake", 1, "Night")],
    buffer: "10",
    piecesPerTray: 12,
  },
  {
    name: "Brioche Bun",
    lines: [p("Brioche dough", 70), p("Egg wash", 3), s("Sesame seeds", 2), s("Paper bags", 1)],
    stages: [stage("shape", 1, "Afternoon"), stage("bake", 1, "Night")],
    buffer: "0",
    piecesPerTray: 15,
  },
];

const SHIFTS = [
  { name: "Day", startTime: "06:00", endTime: "14:00" },
  { name: "Afternoon", startTime: "14:00", endTime: "22:00" },
  { name: "Night", startTime: "22:00", endTime: "06:00" },
];

const ORDER_CUTOFF = { daysBefore: 1, time: "14:00" };

/** The Stock Count is dated this many days before today. */
const COUNT_DAYS_AGO = 3;

/** Orders are added up to this many days after today. */
const ORDERS_AHEAD = 3;

// ---------------------------------------------------------------------------------------------

/**
 * Fills the seeded bakery with the demo. Throws if the bakery hasn't been seeded. `now` sets
 * "today" (in the bakery's timezone); the Stock Count is always checked against the real today.
 */
export async function demo(now: Date = new Date()): Promise<DemoSummary> {
  const ctx = await findOrganization(BAKERY_SLUG);
  if (!ctx) throw new Error(`The bakery (${BAKERY_SLUG}) doesn't exist yet. Run \`npm run db:seed\` first.`);
  const today = todayIn((await getOrganization(ctx)).timezone, now);
  const summary: DemoSummary = { sections: [] };
  const section = (title: string): Section => {
    const entry: Section = { title, created: [], skipped: [] };
    summary.sections.push(entry);
    return entry;
  };

  const suppliers = await ensureSuppliers(ctx, section("Suppliers"));
  const items = await ensureStockItems(ctx, suppliers, section("Stock Items"));
  const shifts = await ensureShifts(ctx, section("Shifts"));
  const preps = await ensurePreps(ctx, items, shifts, section("Preps"));
  await ensureProducts(ctx, items, preps, shifts, section("Products"));
  await checkOrderCutoff(ctx, section("Order Cutoff"));
  await ensureOrders(ctx, today, section("Orders"));
  const counted = await ensureStockCount(ctx, today, items, section("Stock Count"));
  await ensurePurchaseOrders(ctx, today, now, counted, suppliers, items, section("Purchase Orders"));
  return summary;
}

/** The summary as lines for the console. */
export function formatDemoSummary(summary: DemoSummary): string {
  const lines: string[] = [];
  for (const { title, created, skipped } of summary.sections) {
    lines.push(`${title}: ${created.length} added, ${skipped.length} left alone`);
    for (const c of created) lines.push(`  + ${c}`);
    for (const k of skipped) lines.push(`  - ${k}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// Suppliers, Stock Items, Shifts

async function ensureSuppliers(ctx: RequestContext, out: Section): Promise<Map<SupplierKey, Supplier>> {
  const existing = new Map((await listSuppliers(ctx)).map((x) => [nameKey(x.name), x]));
  const result = new Map<SupplierKey, Supplier>();
  for (const { key, ...spec } of SUPPLIERS) {
    const found = existing.get(nameKey(spec.name));
    if (found) {
      out.skipped.push(`${found.name} (exists, left as it is)`);
      result.set(key, found);
    } else {
      result.set(key, await createSupplier(ctx, spec));
      out.created.push(spec.name);
    }
  }
  return result;
}

/** Stock Item spec name → the Stock Item standing for it. */
type Items = Map<string, StockItem>;

async function ensureStockItems(ctx: RequestContext, suppliers: Map<SupplierKey, Supplier>, out: Section): Promise<Items> {
  const existing = new Map((await listStockItems(ctx)).map((x) => [nameKey(x.name), x]));
  const fits = (x: StockItem, spec: StockItemSpec) => x.active && x.kind === spec.kind && x.unit === spec.unit;
  const result: Items = new Map();
  for (const spec of STOCK_ITEMS) {
    const found = [spec.name, spec.alt].map((n) => existing.get(nameKey(n))).find((x) => x && fits(x, spec));
    if (found) {
      out.skipped.push(`${found.name} (exists, used as it is)`);
      result.set(spec.name, found);
      continue;
    }
    const name = existing.has(nameKey(spec.name)) ? spec.alt : spec.name;
    if (existing.has(nameKey(name))) throw new Error(`Stock Items "${spec.name}" and "${spec.alt}" exist but don't fit the demo.`);
    const created = await createStockItem(ctx, { name, kind: spec.kind, unit: spec.unit });
    // A placeholder Safety Stock until usage is known (setSafetyStocks); the Supplier and pack size are final.
    const supplier = suppliers.get(spec.supplier);
    result.set(
      spec.name,
      await setStockItemPurchasing(ctx, created.id, {
        supplierId: supplier?.active ? supplier.id : null,
        packSize: spec.pack,
        safetyStock: "0",
      }),
    );
    out.created.push(`${name} (${spec.unit})`);
  }
  return result;
}

/** Shift name key → id, for every active Shift. */
type Shifts = Map<string, string>;

async function ensureShifts(ctx: RequestContext, out: Section): Promise<Shifts> {
  const existing = new Set((await listShifts(ctx)).map((x) => nameKey(x.name)));
  for (const spec of SHIFTS) {
    if (existing.has(nameKey(spec.name))) out.skipped.push(`${spec.name} (exists)`);
    else {
      await createShift(ctx, spec);
      out.created.push(`${spec.name} ${spec.startTime}–${spec.endTime}`);
    }
  }
  return new Map((await listShifts(ctx)).filter((x) => x.active).map((x) => [nameKey(x.name), x.id]));
}

/** The stage specs as input, or null when one of their Shifts is missing or inactive. */
function stageInputs(specs: StageSpec[], shifts: Shifts): StageInput[] | null {
  const inputs = specs.map((x) => ({ type: x.type, daysBefore: x.daysBefore, shiftId: shifts.get(nameKey(x.shift)) ?? "", note: x.note ?? "" }));
  return inputs.every((x) => x.shiftId !== "") ? inputs : null;
}

// ---------------------------------------------------------------------------------------------
// Preps and Products

/** Prep spec name → the Prep standing for it. */
type Preps = Map<string, Prep>;

function lineInputs(lines: LineSpec[], items: Items, preps: Preps, scale = 1): RecipeLineInput[] {
  return lines.map((line) => {
    const component = line.kind === "stock_item" ? items.get(line.name) : preps.get(line.name);
    if (!component) throw new Error(`Demo Recipe line uses unknown ${line.name}.`);
    const places = line.kind === "stock_item" && items.get(line.name)?.unit === "each" ? 2 : 1;
    const quantity = Math.max(line.quantity * scale, 10 ** -places);
    return { componentKind: line.kind, componentId: component.id, quantity: trim(quantity.toFixed(places)) };
  });
}

async function ensurePreps(ctx: RequestContext, items: Items, shifts: Shifts, out: Section): Promise<Preps> {
  const existing = new Map((await listPreps(ctx)).map((x) => [nameKey(x.name), x]));
  const result: Preps = new Map();
  for (const spec of PREPS) {
    const candidates = [...(spec.adopt ?? []), spec.name, `${spec.name} (demo)`];
    const found = candidates.map((n) => existing.get(nameKey(n))).find((x) => x && x.active && x.yieldUnit === "kg");
    let prep: Prep;
    let fill: boolean;
    if (found) {
      prep = found;
      const recipe = await getPrepRecipe(ctx, prep.id);
      fill = recipe.lines.length === 0;
      if (fill) {
        // Keep its yield and scale the demo Recipe to it.
        const scale = Number(recipe.yieldQuantity) / spec.yieldQuantity;
        await savePrepRecipe(ctx, prep.id, { yieldQuantity: recipe.yieldQuantity, lines: lineInputs(spec.lines, items, result, scale) });
        out.created.push(`${prep.name}: Recipe filled in (it had no lines), as ${spec.name}`);
      } else {
        out.skipped.push(`${prep.name} (exists with a Recipe, used as it is)`);
      }
    } else {
      const name = candidates.slice(spec.adopt?.length ?? 0).find((n) => !existing.has(nameKey(n)));
      if (!name) throw new Error(`Preps named "${spec.name}" exist but don't fit the demo.`);
      prep = await createPrepWithRecipe(ctx, {
        name,
        type: spec.type,
        yieldQuantity: String(spec.yieldQuantity),
        yieldUnit: "kg",
        lines: lineInputs(spec.lines, items, result),
      });
      fill = true;
      out.created.push(`${name} (${spec.type}, ${spec.yieldQuantity} kg)`);
    }
    result.set(spec.name, prep);
    if (fill && (await getPrepStages(ctx, prep.id)).length === 0) {
      const stages = stageInputs(spec.stages, shifts);
      if (stages) await savePrepStages(ctx, prep.id, { stages });
      else out.skipped.push(`${prep.name} stages (a Shift is missing or inactive)`);
    }
  }
  return result;
}

async function ensureProducts(ctx: RequestContext, items: Items, preps: Preps, shifts: Shifts, out: Section): Promise<void> {
  const existing = new Map((await listProducts(ctx)).map((x) => [nameKey(x.name), x]));
  for (const spec of PRODUCTS) {
    const found = existing.get(nameKey(spec.name));
    const filled: string[] = [];
    let id: string;
    if (!found) {
      id = (await createProductWithRecipe(ctx, { name: spec.name, lines: lineInputs(spec.lines, items, preps) })).id;
      out.created.push(`${spec.name} with its Recipe`);
    } else if (!found.active) {
      out.skipped.push(`${spec.name} (inactive, left alone)`);
      continue;
    } else {
      id = found.id;
      if ((await getProductRecipe(ctx, id)).lines.length === 0) {
        await saveProductRecipe(ctx, id, { lines: lineInputs(spec.lines, items, preps) });
        filled.push("Recipe");
      }
    }
    if (spec.stages.length > 0 && (await getProductStages(ctx, id)).length === 0) {
      const stages = stageInputs(spec.stages, shifts);
      if (stages) {
        await saveProductStages(ctx, id, { stages });
        filled.push("stages");
      }
    }
    const settings = await getProductionSettings(ctx, id);
    const wanted = spec.buffer !== "0" || spec.piecesPerTray !== null;
    if (wanted && settings.productionBufferPercent === "0" && settings.piecesPerTray === null) {
      await setProductionSettings(ctx, id, { productionBufferPercent: spec.buffer, piecesPerTray: spec.piecesPerTray });
      filled.push(`buffer ${spec.buffer}%, ${spec.piecesPerTray ?? "no"} per tray`);
    }
    if (filled.length > 0) out.created.push(`${spec.name}: ${filled.join(", ")}`);
    else if (found) out.skipped.push(`${spec.name} (already set up)`);
    if (spec.stages.length === 0 && found) out.skipped.push(`${spec.name}: no stages on purpose, so the plan warns`);
  }
}

async function checkOrderCutoff(ctx: RequestContext, out: Section): Promise<void> {
  const cutoff = await getOrderCutoff(ctx);
  // The default is already the demo's; a different one was chosen by someone and is kept.
  const same = cutoff.daysBefore === ORDER_CUTOFF.daysBefore && cutoff.time === ORDER_CUTOFF.time;
  out.skipped.push(`${cutoff.daysBefore} day(s) before, ${cutoff.time}${same ? "" : " (kept as set)"}`);
}

// ---------------------------------------------------------------------------------------------
// Orders

/**
 * Orders for every day after the last Order Date up to today + ORDERS_AHEAD, each Customer's copied
 * from its Order on the same weekday in the last four weeks of history, with small deterministic
 * variations. A Customer and Delivery Date that already has an Order is skipped.
 */
async function ensureOrders(ctx: RequestContext, today: string, out: Section): Promise<void> {
  const end = addDays(today, ORDERS_AHEAD);
  const all = await listOrders(ctx, { from: addDays(today, -730), to: addDays(today, 730) });
  const last = all.at(-1)?.deliveryDate;
  if (!last) {
    out.skipped.push("no Order history to copy from");
    return;
  }
  if (last >= end) {
    out.skipped.push(`Orders already reach ${last}`);
    return;
  }
  const historyFrom = addDays(last, -27);
  const history = new Map<string, OrderDetail>();
  for (const o of all) {
    if (o.deliveryDate >= historyFrom) history.set(`${o.customer.id}|${o.deliveryDate}`, await getOrder(ctx, o.id));
  }
  const activeProducts = new Set((await listProducts(ctx)).filter((x) => x.active).map((x) => x.id));
  const customers = (await listCustomers(ctx)).filter((c) => c.active);

  let created = 0;
  for (let date = addDays(last, 1); date <= end; date = addDays(date, 1)) {
    for (const customer of customers) {
      const base = baseOrder(history, customer, date, last, historyFrom);
      if (!base) continue;
      const order = varied(base, customer, date, activeProducts);
      if (order.lines.length === 0) continue;
      await saveOrder(ctx, { customerId: customer.id, deliveryDate: date, ...order });
      created++;
    }
  }
  out.created.push(`${created} Orders for ${addDays(last, 1)} to ${end}, copied from recent weeks`);
}

function baseOrder(history: Map<string, OrderDetail>, customer: Customer, date: string, last: string, from: string) {
  for (let week = 1; ; week++) {
    const day = addDays(date, -7 * week);
    if (day < from) return null;
    if (day > last) continue;
    const found = history.get(`${customer.id}|${day}`);
    if (found) return found;
  }
}

function varied(base: OrderDetail, customer: Customer, date: string, activeProducts: Set<string>) {
  const random = seededRandom(`${customer.name}|${date}`);
  const source: OrderSource = random() < 0.8 ? base.source : ORDER_SOURCES[Math.floor(random() * ORDER_SOURCES.length)];
  const lines = base.lines
    .filter((line) => activeProducts.has(line.productId))
    .filter((_, i, kept) => kept.length === 1 || random() >= 0.05)
    .map((line) => {
      let quantity = Math.max(1, Math.round(line.quantity * (0.9 + random() * 0.2)));
      if (random() < 0.08) quantity += 1 + Math.floor(random() * 3);
      return { productId: line.productId, quantity };
    });
  const orderRef = source === "ordermentum" ? `OM-${100000 + Math.floor(random() * 900000)}` : null;
  return { source, orderRef, lines };
}

/** A deterministic pseudo-random sequence in [0, 1) from a text seed (FNV-1a, then mulberry32). */
function seededRandom(seed: string): () => number {
  let state = 2166136261;
  for (let i = 0; i < seed.length; i++) state = Math.imul(state ^ seed.charCodeAt(i), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------
// Safety Stock, Stock Count and Purchase Orders

/**
 * The demo Stock Items' average daily usage over the last two weeks, and their usage from the day
 * after `countDate` to today, from delivered Orders × Recipe usage, in each item's unit.
 */
async function usageFigures(ctx: RequestContext, today: string, countDate: string) {
  const usage = await getRecipeUsage(ctx);
  const used = async (from: string, to: string) => {
    const delivered = await deliveredQuantities(ctx, { from, to });
    const totals = usage.stockItemsUsed(delivered.map((d) => ({ productId: d.productId, quantity: d.quantity })));
    return (id: string) => Number(totals.get(id)?.format(3) ?? "0");
  };
  const fortnight = await used(addDays(today, -13), today);
  const since = await used(addDays(countDate, 1), today);
  return { daily: (id: string) => fortnight(id) / 14, since };
}

/**
 * Sets the Safety Stock of the demo's own Stock Items still at the placeholder, from usage. Existing
 * Stock Items keep theirs. Returns each Stock Item's Safety Stock as a number.
 */
async function setSafetyStocks(ctx: RequestContext, items: Items, daily: (id: string) => number) {
  const current = new Map((await listStockItems(ctx)).map((x) => [x.id, x]));
  const safety = new Map<string, number>();
  for (const spec of STOCK_ITEMS) {
    const found = current.get(items.get(spec.name)!.id)!;
    let value = Number(found.safetyStock ?? "0");
    if (value === 0 && found.packSize === spec.pack && found.supplierId !== null) {
      value = roundUpNice(Math.max(daily(found.id) * spec.safetyDays, spec.minSafety), spec.unit);
      await setStockItemPurchasing(ctx, found.id, { supplierId: found.supplierId, packSize: found.packSize, safetyStock: String(value) });
    }
    safety.set(spec.name, value);
  }
  return safety;
}

/**
 * One Stock Count, COUNT_DAYS_AGO days before today, unless one exists on that date or later.
 * Quantities are set from usage so the items end up at their CountLevel. Returns whether it was made.
 */
async function ensureStockCount(ctx: RequestContext, today: string, items: Items, out: Section): Promise<boolean> {
  const date = addDays(today, -COUNT_DAYS_AGO);
  const { daily, since } = await usageFigures(ctx, today, date);
  const safety = await setSafetyStocks(ctx, items, daily);
  const later = (await listStockCounts(ctx)).find((c) => c.date >= date);
  if (later) {
    out.skipped.push(`a Stock Count exists for ${later.date}; no new one (and no Purchase Orders)`);
    return false;
  }
  const lines: { stockItemId: string; quantity: string }[] = [];
  for (const [index, spec] of STOCK_ITEMS.entries()) {
    const stockItem = items.get(spec.name)!;
    if (spec.level === "uncounted" || !stockItem.active) continue;
    const used = since(stockItem.id);
    const minimum = safety.get(spec.name) || roundUpNice(Math.max(daily(stockItem.id) * spec.safetyDays, spec.minSafety), spec.unit);
    const quantity =
      spec.level === "short"
        ? used * 0.5
        : spec.level === "low"
          ? used + minimum * 0.4
          : used + minimum + Math.max(daily(stockItem.id), minimum / spec.safetyDays) * (6 + (index % 5));
    lines.push({ stockItemId: stockItem.id, quantity: roundCount(quantity, spec.unit, spec.level === "normal") });
  }
  await saveStockCount(ctx, { date, lines });
  const by = (level: CountLevel) => STOCK_ITEMS.filter((x) => x.level === level).map((x) => items.get(x.name)!.name);
  out.created.push(`${date}: ${lines.length} Stock Items counted`);
  out.created.push(`short today on purpose: ${by("short").join(", ")}`);
  out.created.push(`below Safety Stock on purpose: ${by("low").join(", ")}`);
  out.created.push(`left uncounted on purpose: ${by("uncounted").join(", ")}`);
  return true;
}

/**
 * Four Purchase Orders around the Stock Count: one received after it, one open and due soon, one
 * open and overdue, and one received now. Only made alongside a new Stock Count; each is skipped
 * if its Supplier already has a Purchase Order expected that day.
 */
async function ensurePurchaseOrders(
  ctx: RequestContext,
  today: string,
  now: Date,
  counted: boolean,
  suppliers: Map<SupplierKey, Supplier>,
  items: Items,
  out: Section,
): Promise<void> {
  if (!counted) {
    out.skipped.push("no new Stock Count this run, so none added");
    return;
  }
  const taken = new Set(
    [...(await listOpenPurchaseOrders(ctx)), ...(await listReceivedPurchaseOrders(ctx))].map((o) => `${o.supplierId}|${o.expectedDeliveryDate}`),
  );
  const line = (name: string, packs: number) => {
    const found = items.get(name)!;
    const spec = STOCK_ITEMS.find((x) => x.name === name)!;
    return { stockItemId: found.id, quantity: trim(String(Number(spec.pack) * packs)) };
  };
  const plan: { key: SupplierKey; what: string; expected: string; lines: ReturnType<typeof line>[]; receive?: "partly" | "now" }[] = [
    { key: "dairy", what: "received after the count", expected: addDays(today, -2), lines: [line("Milk", 2), line("Cream", 2)], receive: "partly" },
    { key: "mill", what: "open, due soon", expected: nextWeekday(today, [2, 5]), lines: [line("Rye flour", 2), line("Wholemeal flour", 1)] },
    { key: "packaging", what: "open and overdue", expected: lastWeekdayBefore(today, [3]), lines: [line("Bread bags", 1), line("Labels", 1)] },
    { key: "eggs", what: "received now", expected: today, lines: [line("Eggs", 1)], receive: "now" },
  ];
  for (const po of plan) {
    const supplier = suppliers.get(po.key);
    if (!supplier?.active) {
      out.skipped.push(`${po.what} (Supplier inactive)`);
      continue;
    }
    if (taken.has(`${supplier.id}|${po.expected}`)) {
      out.skipped.push(`${supplier.name} ${po.expected} (a Purchase Order exists)`);
      continue;
    }
    if (po.receive === "now") {
      await createReceivedPurchaseOrder(ctx, { supplierId: supplier.id, lines: po.lines }, now);
    } else {
      const { id } = await createPurchaseOrder(ctx, { supplierId: supplier.id, expectedDeliveryDate: po.expected, lines: po.lines });
      if (po.receive === "partly") {
        // The last line came short, as deliveries sometimes do.
        const received = po.lines.map((l, i) => (i === po.lines.length - 1 ? { ...l, quantity: trim(String(Number(l.quantity) * 0.8)) } : l));
        await receivePurchaseOrder(ctx, id, { receivedDate: po.expected, lines: received }, now);
      }
    }
    out.created.push(`${supplier.name}, ${po.expected}: ${po.what}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Small helpers

/** The first of these ISO weekdays after `date`. */
function nextWeekday(date: string, weekdays: number[]): string {
  for (let ahead = 1; ; ahead++) if (weekdays.includes(isoWeekday(addDays(date, ahead)))) return addDays(date, ahead);
}

/** The last of these ISO weekdays before `date`. */
function lastWeekdayBefore(date: string, weekdays: number[]): string {
  for (let back = 1; ; back++) if (weekdays.includes(isoWeekday(addDays(date, -back)))) return addDays(date, -back);
}

/** Rounded up to a tidy figure: steps of half the leading power of ten, whole for "each". */
function roundUpNice(value: number, unit: StockUnit): number {
  if (value <= 0) return 0;
  let step = 10 ** Math.floor(Math.log10(value)) / 2;
  if (unit === "each") step = Math.max(1, step);
  return Number((Math.ceil(value / step - 1e-9) * step).toFixed(3));
}

/** A counted quantity: whole for "each", tenths otherwise; rounded up when `up`, else down. */
function roundCount(value: number, unit: StockUnit, up: boolean): string {
  const scale = unit === "each" ? 1 : 10;
  const rounded = (up ? Math.ceil(value * scale - 1e-9) : Math.floor(value * scale + 1e-9)) / scale;
  return trim(Math.max(0, rounded).toFixed(unit === "each" ? 0 : 1));
}

/** "12.50" → "12.5", "3.0" → "3". */
function trim(decimal: string): string {
  return decimal.includes(".") ? decimal.replace(/\.?0+$/, "") : decimal;
}
