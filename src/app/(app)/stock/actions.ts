"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { domainErrorMessage, parseForm } from "@/server/actions";
import { requirePageContext } from "@/server/page-context";
import type { RequestContext } from "@/server/request-context";
import {
  createStockItem,
  deleteStockItem,
  reactivateStockItem,
  renameStockItem,
  setStockItemKind,
  setStockItemPurchasing,
} from "@/server/stock";

/** null on success, otherwise a message to show next to the form. */
export type ActionResult = string | null;

async function run(operation: (ctx: RequestContext) => Promise<unknown>): Promise<ActionResult> {
  const ctx = await requirePageContext();
  try {
    await operation(ctx);
  } catch (error) {
    const message = domainErrorMessage(error);
    if (message === undefined) throw error;
    return message;
  }
  revalidatePath("/stock");
  return null;
}

const created = z.object({ name: z.string(), kind: z.string(), unit: z.string() });
const renamed = z.object({ id: z.string(), name: z.string() });
const kindSet = z.object({ id: z.string(), kind: z.string() });
const purchasing = z.object({
  id: z.string(),
  supplierId: z.string(),
  packSize: z.string(),
  safetyStock: z.string(),
});
const idOnly = z.object({ id: z.string() });

export async function createStockItemAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => createStockItem(ctx, parseForm(created, form)));
}

export async function renameStockItemAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, name } = parseForm(renamed, form);
    return renameStockItem(ctx, id, name);
  });
}

export async function setStockItemKindAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, kind } = parseForm(kindSet, form);
    return setStockItemKind(ctx, id, kind);
  });
}

export async function reactivateStockItemAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => reactivateStockItem(ctx, parseForm(idOnly, form).id));
}

/** Deletes the Stock Item for good; refused while a Recipe, Stock Count or Purchase Order has it. */
export async function deleteStockItemAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => deleteStockItem(ctx, parseForm(idOnly, form).id));
}

/** An empty Supplier or pack size means none. */
export async function setStockItemPurchasingAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, supplierId, packSize, safetyStock } = parseForm(purchasing, form);
    return setStockItemPurchasing(ctx, id, {
      supplierId: supplierId || null,
      packSize: packSize.trim() || null,
      safetyStock,
    });
  });
}
