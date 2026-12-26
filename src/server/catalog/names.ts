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
  return hasPostgresCode(error, "23505");
}

/** True when the database refused a write because another row still points at this one. */
export function isForeignKeyViolation(error: unknown): boolean {
  return hasPostgresCode(error, "23503");
}

function hasPostgresCode(error: unknown, code: string): boolean {
  for (let e = error; e instanceof Error || (e && typeof e === "object"); e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === code) return true;
  }
  return false;
}
