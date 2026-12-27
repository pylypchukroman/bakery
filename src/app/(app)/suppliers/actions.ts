"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { domainErrorMessage, parseForm } from "@/server/actions";
import { requirePageContext } from "@/server/page-context";
import {
  createSupplier,
  deactivateSupplier,
  reactivateSupplier,
  renameSupplier,
  setSupplierSchedule,
} from "@/server/purchasing";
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
  revalidatePath("/suppliers");
  return null;
}

/** A form number; blank reads as NaN so the domain refuses it rather than taking 0. */
const number = z.string().transform((v) => (v.trim() === "" ? Number.NaN : Number(v)));

const created = z.object({ name: z.string() });
const renamed = z.object({ id: z.string(), name: z.string() });
const scheduled = z.object({
  id: z.string(),
  deliveryWeekdays: z.array(number),
  deadlineDaysBefore: number,
  deadlineTime: z.string(),
});
const activeFlag = z.object({ id: z.string(), active: z.enum(["true", "false"]) });

export async function createSupplierAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => createSupplier(ctx, parseForm(created, form)));
}

export async function renameSupplierAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, name } = parseForm(renamed, form);
    return renameSupplier(ctx, id, name);
  });
}

export async function setSupplierScheduleAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, ...schedule } = parseForm(scheduled, form);
    return setSupplierSchedule(ctx, id, schedule);
  });
}

export async function setSupplierActiveAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run((ctx) => {
    const { id, active } = parseForm(activeFlag, form);
    return active === "true" ? reactivateSupplier(ctx, id) : deactivateSupplier(ctx, id);
  });
}
