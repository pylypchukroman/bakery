"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { deleteOrder, saveOrder, type OrderSource } from "@/server/orders";
import { requirePageContext } from "@/server/page-context";

/** null on success, otherwise a message to show on the form. */
export type ActionResult = string | null;

function message(error: unknown): string {
  if (error instanceof ValidationError) return error.message;
  if (error instanceof ForbiddenError) return "You don't have permission to change Orders.";
  if (error instanceof NotFoundError) return "That Order no longer exists.";
  throw error;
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

export async function saveOrderAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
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
    return message(error);
  }
  refresh();
  redirect(`/orders/${id}`);
}

export async function deleteOrderAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const ctx = await requirePageContext();
  try {
    await deleteOrder(ctx, text(form, "id"));
  } catch (error) {
    return message(error);
  }
  refresh();
  redirect("/orders");
}
