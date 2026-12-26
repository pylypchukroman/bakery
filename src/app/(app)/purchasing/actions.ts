"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormResult } from "@/app/action-form";
import { actionFailure, formText, parseForm } from "@/server/actions";
import { requirePageContext } from "@/server/page-context";
import { createPurchaseOrder, deletePurchaseOrder, updatePurchaseOrder } from "@/server/purchasing";

const orderFields = z.object({
  /** Blank for a new Purchase Order. */
  id: z.string(),
  supplierId: z.string(),
  expectedDeliveryDate: z.string(),
  row: z.array(z.string()),
});
const orderId = z.object({ id: z.string() });

/**
 * The Purchase Order form posts stockItemId.N and quantity.N for each row N. Rows with no
 * Stock Item chosen are left out; the purchasing module checks the rest.
 */
function lines(form: FormData, rows: string[]) {
  return rows
    .filter((n) => formText(form, `stockItemId.${n}`) !== "")
    .map((n) => ({ stockItemId: formText(form, `stockItemId.${n}`), quantity: formText(form, `quantity.${n}`) }));
}

export async function savePurchaseOrderAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  try {
    const { id, supplierId, expectedDeliveryDate, row } = parseForm(orderFields, form);
    const input = { expectedDeliveryDate, lines: lines(form, row) };
    if (id) await updatePurchaseOrder(ctx, id, input);
    else await createPurchaseOrder(ctx, { supplierId, ...input });
  } catch (error) {
    return actionFailure(error);
  }
  revalidatePath("/purchasing");
  redirect("/purchasing");
}

export async function deletePurchaseOrderAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  try {
    await deletePurchaseOrder(ctx, parseForm(orderId, form).id);
  } catch (error) {
    return actionFailure(error);
  }
  revalidatePath("/purchasing");
  redirect("/purchasing");
}
