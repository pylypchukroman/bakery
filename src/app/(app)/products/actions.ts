"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createProduct, deactivateProduct, reactivateProduct, removeProductAlias, renameProduct } from "@/server/catalog";
import { domainErrorMessage, parseForm } from "@/server/actions";
import { requirePageContext } from "@/server/page-context";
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
  revalidatePath("/products");
  return null;
}

const named = z.object({ name: z.string() });
const renamed = z.object({ id: z.string(), name: z.string() });
const activeFlag = z.object({ id: z.string(), active: z.enum(["true", "false"]) });
const alias = z.object({ aliasId: z.string() });

export async function createProductAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => createProduct(ctx, parseForm(named, form)));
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

export async function removeProductAliasAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => removeProductAlias(ctx, parseForm(alias, form).aliasId));
}
