/** Exact decimal strings for Recipe weights and quantities: parsed and shown as text, never as floating point. */

/**
 * `raw` as a canonical positive decimal ("2.40" → "2.4", "007" → "7"), or null when
 * it isn't a plain number, isn't greater than 0, has more than `places` decimals or
 * more than `integerDigits` digits before the point. Over-precise input is refused, not rounded.
 */
export function parsePositiveDecimal(raw: string, places: number, integerDigits: number): string | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw.trim());
  if (!match) return null;
  const whole = match[1].replace(/^0+(?=\d)/, "");
  const fraction = (match[2] ?? "").replace(/0+$/, "");
  if (fraction.length > places || whole.length > integerDigits) return null;
  if (whole === "0" && fraction === "") return null;
  return fraction ? `${whole}.${fraction}` : whole;
}

/** A Postgres numeric as text without trailing zeros: "2.400" → "2.4", "3.000" → "3". */
export function trimDecimal(value: string): string {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}
