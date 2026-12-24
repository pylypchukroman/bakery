"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { domainErrorMessage, parseForm } from "@/server/actions";
import { requirePageContext } from "@/server/page-context";
import { ValidationError } from "@/server/errors";
import {
  createDough,
  deactivateDough,
  reactivateDough,
  renameDough,
  saveDoughRecipe,
  setDoughYield,
} from "@/server/recipes";
import type { RequestContext } from "@/server/request-context";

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
  revalidatePath("/doughs", "layout");
  return null;
}

const created = z.object({ name: z.string(), yieldKg: z.string() });
const renamed = z.object({ id: z.string(), name: z.string() });
const yieldSet = z.object({ id: z.string(), yieldKg: z.string() });
const activeFlag = z.object({ id: z.string(), active: z.enum(["true", "false"]) });

export async function createDoughAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => createDough(ctx, parseForm(created, form)));
}

export async function renameDoughAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, name } = parseForm(renamed, form);
    return renameDough(ctx, id, name);
  });
}

export async function setDoughYieldAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, yieldKg } = parseForm(yieldSet, form);
    return setDoughYield(ctx, id, yieldKg);
  });
}

export async function setDoughActiveAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, active } = parseForm(activeFlag, form);
    return active === "true" ? reactivateDough(ctx, id) : deactivateDough(ctx, id);
  });
}

/** null on success, otherwise every problem to list above the Recipe form. */
export type RecipeResult = string[] | null;

const recipe = z.object({
  id: z.string(),
  yieldKg: z.string(),
  component: z.array(z.string()),
  quantity: z.array(z.string()),
});

/** Saves the yield and every line of a Dough's Recipe. Each `component` is "kind:id", paired with `quantity` by position. */
export async function saveDoughRecipeAction(_prev: RecipeResult, form: FormData): Promise<RecipeResult> {
  const ctx = await requirePageContext();
  try {
    const { id, yieldKg, component, quantity } = parseForm(recipe, form);
    const lines = component.map((value, i) => {
      const [componentKind = "", componentId = ""] = value.split(":");
      return { componentKind, componentId, quantity: quantity[i] ?? "" };
    });
    await saveDoughRecipe(ctx, id, { yieldKg, lines });
  } catch (error) {
    if (error instanceof ValidationError) return error.problems;
    const message = domainErrorMessage(error);
    if (message === undefined) throw error;
    return [message];
  }
  revalidatePath("/doughs", "layout");
  return null;
}
