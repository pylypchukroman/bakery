"use server";

import { refresh } from "next/cache";
import { domainErrorMessage } from "@/server/action-errors";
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

function failure(error: unknown): { error: string } {
  const message = domainErrorMessage(error);
  if (message === undefined) throw error;
  return { error: message };
}

export async function previewSheetAction(form: FormData): Promise<PreviewResult> {
  const ctx = await requirePageContext();
  const file = await upload(form);
  if (!file) return { error: "Choose an Order Sheet (.xlsx) to upload." };
  try {
    return { preview: await previewOrderSheet(ctx, file) };
  } catch (error) {
    return failure(error);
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
    return failure(error);
  }
  refresh();
  return { imported };
}
