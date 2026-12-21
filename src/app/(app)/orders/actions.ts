"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormResult } from "@/app/action-form";
import { actionFailure, formText, parseForm } from "@/server/actions";
import { deleteOrder, ORDER_SOURCE_LABELS, ORDER_SOURCES, saveOrder } from "@/server/orders";
import { requirePageContext } from "@/server/page-context";

const orderFields = z.object({
  customerId: z.string(),
  deliveryDate: z.string(),
  source: z.enum(ORDER_SOURCES, { error: `Order Source must be one of ${Object.values(ORDER_SOURCE_LABELS).join(", ")}.` }),
  orderRef: z.string(),
  row: z.array(z.string()),
});
const orderId = z.object({ id: z.string() });

/**
 * The Order form posts line fields as productId.N, quantity.N and notes.N for
 * each row N. Rows with no Product chosen are left out; saveOrder checks the rest.
 */
function lines(form: FormData, rows: string[]) {
  return rows
    .filter((n) => formText(form, `productId.${n}`) !== "")
    .map((n) => ({
      productId: formText(form, `productId.${n}`),
      quantity: Number(formText(form, `quantity.${n}`).trim() || Number.NaN),
      notes: formText(form, `notes.${n}`),
    }));
}

export async function saveOrderAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  let id: string;
  try {
    const { row, ...fields } = parseForm(orderFields, form);
    id = (await saveOrder(ctx, { ...fields, lines: lines(form, row) })).id;
  } catch (error) {
    return actionFailure(error);
  }
  refresh();
  redirect(`/orders/${id}`);
}

export async function deleteOrderAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  try {
    await deleteOrder(ctx, parseForm(orderId, form).id);
  } catch (error) {
    return actionFailure(error);
  }
  refresh();
  redirect("/orders");
}
