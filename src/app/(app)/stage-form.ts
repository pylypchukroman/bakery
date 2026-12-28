import { z } from "zod";
import { parseForm } from "@/server/actions";
import type { StageInput } from "@/server/production";

const stagesForm = z.object({
  type: z.array(z.string()),
  daysBefore: z.array(z.string()),
  shiftId: z.array(z.string()),
  note: z.array(z.string()),
});

/** A whole number typed in a form; NaN when blank, so the domain refuses it rather than reading 0. */
export function formNumber(text: string): number {
  return text.trim() === "" ? Number.NaN : Number(text);
}

/** A stage-list form's stages: each `type`, `daysBefore`, `shiftId` and `note`, paired by position. */
export function formStages(form: FormData): StageInput[] {
  const { type, daysBefore, shiftId, note } = parseForm(stagesForm, form);
  return type.map((t, i) => ({
    type: t,
    daysBefore: formNumber(daysBefore[i] ?? ""),
    shiftId: shiftId[i] ?? "",
    note: note[i] ?? "",
  }));
}
