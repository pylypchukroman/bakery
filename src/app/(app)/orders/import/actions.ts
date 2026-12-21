"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { actionFailure, parseInput } from "@/server/actions";
import { confirmNewCustomer, matchCustomerName, matchProductName } from "@/server/catalog";
import { importOrderSheet, previewOrderSheet, type ImportBatch, type OrderSheetPreview } from "@/server/orders";
import { requirePageContext } from "@/server/page-context";

export type PreviewResult = { preview: OrderSheetPreview } | { error: string };
export type ImportResult = { imported: ImportBatch } | { error: string };

/** The uploaded Order Sheet from the form's "file" field. */
async function upload(form: FormData) {
  const file = form.get("file");
  if (typeof file === "string" || !file) return null;
  if (file.size === 0) return null;
  return { bytes: new Uint8Array(await file.arrayBuffer()), fileName: file.name };
}

export async function previewSheetAction(form: FormData): Promise<PreviewResult> {
  const ctx = await requirePageContext();
  const file = await upload(form);
  if (!file) return { error: "Choose an Order Sheet (.xlsx) to upload." };
  try {
    return { preview: await previewOrderSheet(ctx, file) };
  } catch (error) {
    return actionFailure(error);
  }
}

export async function importSheetAction(form: FormData): Promise<ImportResult> {
  const ctx = await requirePageContext();
  const file = await upload(form);
  if (!file) return { error: "Choose an Order Sheet (.xlsx) to upload." };
  let imported: ImportBatch;
  try {
    imported = await importOrderSheet(ctx, file);
  } catch (error) {
    return actionFailure(error);
  }
  refresh();
  return { imported };
}

export type MatchResult = { ok: true } | { error: string };

const matchInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("product"), name: z.string(), productId: z.string() }),
  z.object({ kind: z.literal("customer"), name: z.string(), customerId: z.string() }),
  z.object({ kind: z.literal("newCustomer"), name: z.string() }),
]);
export type MatchInput = z.input<typeof matchInput>;

/** Matches an unknown Order Sheet name to an existing Product or Customer, or confirms it as a new Customer. */
export async function matchNameAction(raw: MatchInput): Promise<MatchResult> {
  const ctx = await requirePageContext();
  try {
    const input = parseInput(matchInput, raw);
    if (input.kind === "product") await matchProductName(ctx, input);
    else if (input.kind === "customer") await matchCustomerName(ctx, input);
    else await confirmNewCustomer(ctx, input);
  } catch (error) {
    return actionFailure(error);
  }
  refresh();
  return { ok: true };
}
