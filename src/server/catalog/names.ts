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

/** Sorts rows by their name key, in code-point order as the database's sorted name keys are compared here. */
export function nameOrder(a: { nameKey: string }, b: { nameKey: string }): number {
  return a.nameKey < b.nameKey ? -1 : a.nameKey > b.nameKey ? 1 : 0;
}

/** "A", "A and B", "A, B and C": names joined for a sentence. */
export function listNames(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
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
