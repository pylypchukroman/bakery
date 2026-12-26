import { z } from "zod";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors";

// Helpers for server actions, the boundary where untrusted form input enters.
// Input is checked against a Zod schema here; domain rules stay in the modules.

/** The user-facing message of a domain error, or undefined if it isn't one. */
export function domainErrorMessage(error: unknown): string | undefined {
  if (error instanceof ValidationError) return error.message;
  if (error instanceof NotFoundError) return error.message;
  if (error instanceof ForbiddenError) return "You don't have permission to do that.";
  return undefined;
}

/** What a create-with-Recipe action reports: the new item's name, or every problem with what was entered. */
export type CreateResult = { created: string } | { problems: string[] };

/** A domain error as a form result; anything else is rethrown. */
export function actionFailure(error: unknown): { error: string } {
  const message = domainErrorMessage(error);
  if (message === undefined) throw error;
  return { error: message };
}

/** Checks a server action's argument against a schema. Throws ValidationError with the first problem. */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError(result.error.issues[0]?.message ?? "Invalid input.");
  return result.data;
}

/** A text field of a form; "" when it is missing or a file. */
export function formText(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
}

/**
 * Reads the fields a schema names from a form and checks them. A missing field
 * reads as "" (or [] for an array field); files are refused.
 */
export function parseForm<Shape extends z.ZodRawShape>(schema: z.ZodObject<Shape>, form: FormData): z.output<z.ZodObject<Shape>> {
  const values: Record<string, string | string[]> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    const all = form.getAll(key).filter((v) => typeof v === "string");
    values[key] = field instanceof z.ZodArray ? all : (all[0] ?? "");
  }
  return parseInput(schema, values);
}
