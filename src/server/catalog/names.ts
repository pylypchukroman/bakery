/** A Product or Customer name as shown: surrounding spaces removed. */
export function cleanName(name: string): string {
  return name.trim();
}

/**
 * The key two names are compared by: trimmed and case-folded, so "Croissant"
 * and "croissant " are the same. Names and aliases are unique per Organization by this key.
 */
export function nameKey(name: string): string {
  return name.trim().toLocaleLowerCase("en");
}
