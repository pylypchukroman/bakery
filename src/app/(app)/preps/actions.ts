"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type CreateResult, domainErrorMessage, parseForm } from "@/server/actions";
import { requirePageContext } from "@/server/page-context";
import { savePrepStages } from "@/server/production";
import {
  createPrepWithRecipe,
  deactivatePrep,
  deletePrep,
  editPrep,
  reactivatePrep,
  savePrepRecipe,
  setPrepYield,
} from "@/server/recipes";
import type { RequestContext } from "@/server/request-context";
import { createWithRecipeForm, saveRecipeForm } from "../recipe-save";
import { formStages } from "../stage-form";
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
  revalidatePath("/preps", "layout");
  return null;
}

const created = z.object({ name: z.string(), type: z.string(), yieldQuantity: z.string(), yieldUnit: z.string() });
const edited = z.object({ id: z.string(), name: z.string(), type: z.string() });
const yieldSet = z.object({ id: z.string(), yieldQuantity: z.string() });
const activeFlag = z.object({ id: z.string(), active: z.enum(["true", "false"]) });
const idOnly = z.object({ id: z.string() });

/** Creates a Prep with its whole Recipe, from the New Prep pop-up. */
export async function createPrepWithRecipeAction(form: FormData): Promise<CreateResult> {
  return createWithRecipeForm(form, "/preps", (ctx, lines) => createPrepWithRecipe(ctx, { ...parseForm(created, form), lines }));
}

/** Saves a Prep's name and type from its row's edit form. */
export async function editPrepAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, name, type } = parseForm(edited, form);
    return editPrep(ctx, id, { name, type });
  });
}

export async function setPrepYieldAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, yieldQuantity } = parseForm(yieldSet, form);
    return setPrepYield(ctx, id, yieldQuantity);
  });
}

export async function setPrepActiveAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, active } = parseForm(activeFlag, form);
    return active === "true" ? reactivatePrep(ctx, id) : deactivatePrep(ctx, id);
  });
}

/** Deletes the Prep for good; refused while any Recipe uses it. */
export async function deletePrepAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => deletePrep(ctx, parseForm(idOnly, form).id));
}

const recipeYield = z.object({ yieldQuantity: z.string() });

/** Saves the yield and every line of a Prep's Recipe. */
export async function savePrepRecipeAction(_prev: ListSaveResult, form: FormData): Promise<ListSaveResult> {
  return saveRecipeForm(form, "/preps", (ctx, id, lines) =>
    savePrepRecipe(ctx, id, { yieldQuantity: parseForm(recipeYield, form).yieldQuantity, lines }),
  );
}

/** Saves a Prep's whole stage list. */
export async function savePrepStagesAction(_prev: ListSaveResult, form: FormData): Promise<ListSaveResult> {
  return saveWholeListForm(form, "/preps", (ctx, id) => savePrepStages(ctx, id, { stages: formStages(form) }));
}
