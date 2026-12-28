"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { deactivateProduct, deleteProduct, reactivateProduct, removeProductAlias, renameProduct } from "@/server/catalog";
import { type CreateResult, domainErrorMessage, parseForm } from "@/server/actions";
import { requirePageContext } from "@/server/page-context";
import { saveProductStages, setProductionSettings } from "@/server/production";
import { createProductWithRecipe, saveProductRecipe } from "@/server/recipes";
import type { RequestContext } from "@/server/request-context";
import { createWithRecipeForm, saveRecipeForm } from "../recipe-save";
import { formNumber, formStages } from "../stage-form";
import { type ListSaveResult, saveWholeListForm } from "../whole-list-save";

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
  revalidatePath("/products", "layout");
  return null;
}

const named = z.object({ name: z.string() });
const renamed = z.object({ id: z.string(), name: z.string() });
const activeFlag = z.object({ id: z.string(), active: z.enum(["true", "false"]) });
const alias = z.object({ aliasId: z.string() });
const idOnly = z.object({ id: z.string() });

/** Creates a Product with its Recipe for one unit, from the New Product pop-up. */
export async function createProductWithRecipeAction(form: FormData): Promise<CreateResult> {
  return createWithRecipeForm(form, "/products", (ctx, lines) => createProductWithRecipe(ctx, { ...parseForm(named, form), lines }));
}

export async function renameProductAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, name } = parseForm(renamed, form);
    return renameProduct(ctx, id, name);
  });
}

export async function setProductActiveAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, active } = parseForm(activeFlag, form);
    return active === "true" ? reactivateProduct(ctx, id) : deactivateProduct(ctx, id);
  });
}

/** Deletes the Product for good; refused while any Order has it. */
export async function deleteProductAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => deleteProduct(ctx, parseForm(idOnly, form).id));
}

export async function removeProductAliasAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => removeProductAlias(ctx, parseForm(alias, form).aliasId));
}

/** Saves every line of a Product's Recipe. */
export async function saveProductRecipeAction(_prev: ListSaveResult, form: FormData): Promise<ListSaveResult> {
  return saveRecipeForm(form, "/products", (ctx, id, lines) => saveProductRecipe(ctx, id, { lines }));
}

/** Saves a Product's whole stage list. */
export async function saveProductStagesAction(_prev: ListSaveResult, form: FormData): Promise<ListSaveResult> {
  return saveWholeListForm(form, "/products", (ctx, id) => saveProductStages(ctx, id, { stages: formStages(form) }));
}

const settingsForm = z.object({ id: z.string(), productionBufferPercent: z.string(), piecesPerTray: z.string() });

/** Sets a Product's Production Buffer % and pieces per tray (blank: none). */
export async function setProductionSettingsAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, productionBufferPercent, piecesPerTray } = parseForm(settingsForm, form);
    return setProductionSettings(ctx, id, {
      productionBufferPercent,
      piecesPerTray: piecesPerTray.trim() === "" ? null : formNumber(piecesPerTray),
    });
  });
}
