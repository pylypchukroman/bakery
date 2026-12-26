/** A stored decimal without trailing zeros: "12.5000" → "12.5", "0.0000" → "0", "-1.500" → "-1.5". */
export function plainDecimal(stored: string): string {
  const trimmed = stored.includes(".") ? stored.replace(/\.?0+$/, "") : stored;
  return trimmed === "-0" ? "0" : trimmed;
}
