"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormResult } from "@/app/action-form";
import { actionFailure, formText, parseForm } from "@/server/actions";
import { requirePageContext } from "@/server/page-context";
import { deleteStockCount, saveStockCount } from "@/server/stock";

const countFields = z.object({ id: z.string(), date: z.string(), item: z.array(z.string()) });
const countId = z.object({ id: z.string() });

/**
 * The count form posts one quantity.<stockItemId> field per Stock Item it shows,
 * listed in `item`. Blank fields mean "not counted this time" and are left out.
 */
export async function saveStockCountAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  try {
    const { id, date, item } = parseForm(countFields, form);
    const lines = item
      .map((stockItemId) => ({ stockItemId, quantity: formText(form, `quantity.${stockItemId}`).trim() }))
      .filter((line) => line.quantity !== "");
    await saveStockCount(ctx, { id: id || undefined, date, lines });
  } catch (error) {
    return actionFailure(error);
  }
  refresh();
  redirect("/stock/count");
}

export async function deleteStockCountAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  try {
    await deleteStockCount(ctx, parseForm(countId, form).id);
  } catch (error) {
    return actionFailure(error);
  }
  refresh();
  redirect("/stock/count");
}
