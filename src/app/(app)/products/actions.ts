"use server";

import { revalidatePath } from "next/cache";
import { createProduct, deactivateProduct, reactivateProduct, removeProductAlias, renameProduct } from "@/server/catalog";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import type { RequestContext } from "@/server/request-context";

/** null on success, otherwise a message to show next to the form. */
export type ActionResult = string | null;

async function run(operation: (ctx: RequestContext) => Promise<unknown>): Promise<ActionResult> {
  const ctx = await requirePageContext();
  try {
    await operation(ctx);
  } catch (error) {
    if (error instanceof ValidationError) return error.message;
    if (error instanceof ForbiddenError) return "You don't have permission to change Products.";
    if (error instanceof NotFoundError) return "That Product no longer exists.";
    throw error;
  }
  revalidatePath("/products");
  return null;
}

export async function createProductAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => createProduct(ctx, { name: String(form.get("name") ?? "") }));
}

export async function renameProductAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => renameProduct(ctx, String(form.get("id") ?? ""), String(form.get("name") ?? "")));
}

export async function setProductActiveAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const id = String(form.get("id") ?? "");
  const active = form.get("active") === "true";
  return run((ctx) => (active ? reactivateProduct(ctx, id) : deactivateProduct(ctx, id)));
}

export async function removeProductAliasAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => removeProductAlias(ctx, String(form.get("aliasId") ?? "")));
}
