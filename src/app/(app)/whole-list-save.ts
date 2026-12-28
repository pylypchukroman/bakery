import { revalidatePath } from "next/cache";
import { z } from "zod";
import { domainErrorMessage, parseForm } from "@/server/actions";
import { ValidationError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import type { RequestContext } from "@/server/request-context";

/** null on success, otherwise every problem to list above a whole-list form (a Recipe's lines, a stage list). */
export type ListSaveResult = string[] | null;

const ownerForm = z.object({ id: z.string() });

/** Every problem a refused save listed; anything that isn't a domain error is rethrown. */
export function problemsOf(error: unknown): string[] {
  if (error instanceof ValidationError) return error.problems;
  const message = domainErrorMessage(error);
  if (message === undefined) throw error;
  return [message];
}

/**
 * The body of any whole-list save action (a Recipe's lines, a stage list): reads the owner's
 * `id`, and `save` reads its own fields. A refusal comes back as its list of problems; on
 * success `revalidate` (a layout path) is revalidated.
 */
export async function saveWholeListForm(
  form: FormData,
  revalidate: string,
  save: (ctx: RequestContext, ownerId: string) => Promise<unknown>,
): Promise<ListSaveResult> {
  const ctx = await requirePageContext();
  try {
    const { id } = parseForm(ownerForm, form);
    await save(ctx, id);
  } catch (error) {
    return problemsOf(error);
  }
  revalidatePath(revalidate, "layout");
  return null;
}
