"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormResult } from "@/app/action-form";
import { actionFailure, formText, parseForm } from "@/server/actions";
import { requirePageContext } from "@/server/page-context";
import {
  createPurchaseOrder,
  createReceivedPurchaseOrder,
  deletePurchaseOrder,
  receivePurchaseOrder,
  updatePurchaseOrder,
} from "@/server/purchasing";

const orderFields = z.object({
  /** Blank for a new Purchase Order. */
  id: z.string(),
  supplierId: z.string(),
  expectedDeliveryDate: z.string(),
  row: z.array(z.string()),
});
const orderId = z.object({ id: z.string() });
const receivedNowFields = z.object({ supplierId: z.string(), receivedDate: z.string(), row: z.array(z.string()) });
const receiptFields = z.object({ id: z.string(), receivedDate: z.string(), row: z.array(z.string()) });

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

/** Received now: an unplanned delivery saved as a Purchase Order already received. */
export async function saveReceivedNowAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  try {
    const { supplierId, receivedDate, row } = parseForm(receivedNowFields, form);
    await createReceivedPurchaseOrder(ctx, { supplierId, receivedDate, lines: lines(form, row) });
  } catch (error) {
    return actionFailure(error);
  }
  revalidatePath("/purchasing");
  revalidatePath("/stock");
  redirect("/purchasing");
}

/** The receive form posts stockItemId.N and quantity.N for every line of the Purchase Order. */
export async function receivePurchaseOrderAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  try {
    const { id, receivedDate, row } = parseForm(receiptFields, form);
    await receivePurchaseOrder(ctx, id, { receivedDate, lines: lines(form, row) });
  } catch (error) {
    return actionFailure(error);
  }
  revalidatePath("/purchasing");
  revalidatePath("/stock");
  redirect("/purchasing");
}
