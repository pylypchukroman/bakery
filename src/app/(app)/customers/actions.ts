"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createCustomer,
  deactivateCustomer,
  reactivateCustomer,
  renameCustomer,
  setCustomerDeliveryWeekdays,
} from "@/server/catalog/customers";
import { removeCustomerAlias } from "@/server/catalog/aliases";
import { NotFoundError, ValidationError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import type { RequestContext } from "@/server/request-context";

// Thin callers of the catalog module: it checks the role and the Organization.
// A rule broken by the input comes back to the page as ?error=.

async function run(change: (ctx: RequestContext) => Promise<unknown>) {
  const ctx = await requirePageContext();
  let error: string | null = null;
  try {
    await change(ctx);
  } catch (e) {
    if (!(e instanceof ValidationError || e instanceof NotFoundError)) throw e;
    error = e.message;
  }
  revalidatePath("/customers");
  redirect(error ? `/customers?error=${encodeURIComponent(error)}` : "/customers");
}

const text = (form: FormData, key: string) => String(form.get(key) ?? "");
const weekdays = (form: FormData) => form.getAll("deliveryWeekdays").map(String);

export async function createCustomerAction(form: FormData) {
  await run((ctx) => createCustomer(ctx, { name: text(form, "name"), deliveryWeekdays: weekdays(form) }));
}

export async function updateCustomerAction(form: FormData) {
  const id = text(form, "id");
  await run(async (ctx) => {
    await renameCustomer(ctx, id, text(form, "name"));
    await setCustomerDeliveryWeekdays(ctx, id, weekdays(form));
  });
}

export async function setCustomerActiveAction(form: FormData) {
  const id = text(form, "id");
  await run((ctx) => (text(form, "active") === "true" ? reactivateCustomer(ctx, id) : deactivateCustomer(ctx, id)));
}

export async function removeCustomerAliasAction(form: FormData) {
  await run((ctx) => removeCustomerAlias(ctx, text(form, "aliasId")));
}
