import { ValidationError } from "../errors";

/** A name as shown: surrounding spaces removed. Throws ValidationError if nothing is left. */
export function displayName(raw: string, what: string): string {
  const name = raw.trim();
  if (!name) throw new ValidationError(`${what} name can't be empty.`);
  return name;
}

/**
 * The form in which catalog names and aliases are compared and kept unique per
 * Organization: trimmed and case-folded, so "Croissant" and "croissant " match.
 */
export function nameKey(raw: string): string {
  return raw.trim().toLowerCase();
}

/** The message shown when a name is already used in the Organization. */
export function nameTaken(what: string, existingName: string): ValidationError {
  return new ValidationError(`A ${what} named "${existingName}" already exists.`);
}

/** True for a Postgres unique-constraint violation (e.g. two concurrent creates with the same name). */
export function isUniqueViolation(error: unknown): boolean {
  for (let e = error; e instanceof Error || (e && typeof e === "object"); e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === "23505") return true;
  }
  return false;
}
