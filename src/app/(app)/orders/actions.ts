"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { FormResult } from "@/app/action-form";
import { domainErrorMessage } from "@/server/action-errors";
import { deleteOrder, saveOrder, type OrderSource } from "@/server/orders";
import { requirePageContext } from "@/server/page-context";

function failure(error: unknown): FormResult {
  const message = domainErrorMessage(error);
  if (message === undefined) throw error;
  return { error: message };
}

const text = (form: FormData, key: string) => String(form.get(key) ?? "");

/**
 * The Order form posts line fields as productId.N, quantity.N and notes.N.
 * Rows with no Product chosen are left out.
 */
function lines(form: FormData) {
  const rows = form.getAll("row").map(String);
  return rows
    .filter((n) => text(form, `productId.${n}`) !== "")
    .map((n) => ({
      productId: text(form, `productId.${n}`),
      quantity: Number(text(form, `quantity.${n}`).trim() || Number.NaN),
      notes: text(form, `notes.${n}`),
    }));
}

export async function saveOrderAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  let id: string;
  try {
    const order = await saveOrder(ctx, {
      customerId: text(form, "customerId"),
      deliveryDate: text(form, "deliveryDate"),
      source: text(form, "source") as OrderSource,
      orderRef: text(form, "orderRef"),
      lines: lines(form),
    });
    id = order.id;
  } catch (error) {
    return failure(error);
  }
  refresh();
  redirect(`/orders/${id}`);
}

export async function deleteOrderAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  try {
    await deleteOrder(ctx, text(form, "id"));
  } catch (error) {
    return failure(error);
  }
  refresh();
  redirect("/orders");
}
