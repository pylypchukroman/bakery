"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  createCustomer,
  deactivateCustomer,
  reactivateCustomer,
  removeCustomerAlias,
  renameCustomer,
  setCustomerDeliveryWeekdays,
} from "@/server/catalog";
import { domainErrorMessage, parseForm } from "@/server/actions";
import { requirePageContext } from "@/server/page-context";
import type { RequestContext } from "@/server/request-context";

// Thin callers of the catalog module: it checks the role and the Organization.
// A domain error comes back to the page as ?error=.

async function run(change: (ctx: RequestContext) => Promise<unknown>) {
  const ctx = await requirePageContext();
  let error: string | undefined;
  try {
    await change(ctx);
  } catch (e) {
    error = domainErrorMessage(e);
    if (error === undefined) throw e;
  }
  revalidatePath("/customers");
  redirect(error ? `/customers?error=${encodeURIComponent(error)}` : "/customers");
}

const newCustomer = z.object({ name: z.string(), deliveryWeekdays: z.array(z.string()) });
const changedCustomer = newCustomer.extend({ id: z.string() });
const activeFlag = z.object({ id: z.string(), active: z.enum(["true", "false"]) });
const alias = z.object({ aliasId: z.string() });

export async function createCustomerAction(form: FormData) {
  await run((ctx) => createCustomer(ctx, parseForm(newCustomer, form)));
}

export async function updateCustomerAction(form: FormData) {
  await run(async (ctx) => {
    const { id, name, deliveryWeekdays } = parseForm(changedCustomer, form);
    await renameCustomer(ctx, id, name);
    await setCustomerDeliveryWeekdays(ctx, id, deliveryWeekdays);
  });
}

export async function setCustomerActiveAction(form: FormData) {
  await run((ctx) => {
    const { id, active } = parseForm(activeFlag, form);
    return active === "true" ? reactivateCustomer(ctx, id) : deactivateCustomer(ctx, id);
  });
}

export async function removeCustomerAliasAction(form: FormData) {
  await run((ctx) => removeCustomerAlias(ctx, parseForm(alias, form).aliasId));
}
