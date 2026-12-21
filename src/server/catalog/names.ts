/** Name helpers shared by the catalog (Products, Customers). */

/** A catalog name as shown: surrounding spaces removed. May be empty; callers reject that. */
export function cleanName(name: string): string {
  return name.trim();
}

/**
 * The key catalog names and aliases are compared by and kept unique per
 * Organization: trimmed and case-folded, so "Croissant" and "croissant " match.
 */
export function nameKey(name: string): string {
  return name.trim().toLocaleLowerCase("en");
}

/** True for a Postgres unique-constraint violation (e.g. two concurrent creates with the same name). */
export function isUniqueViolation(error: unknown): boolean {
  for (let e = error; e instanceof Error || (e && typeof e === "object"); e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === "23505") return true;
  }
  return false;
}
