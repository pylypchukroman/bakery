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

/**
 * A canonical decimal (as `parsePositiveDecimal` or `trimDecimal` returns) multiplied by
 * 10^`places`, exactly, by moving the point: ("2.5", -3) → "0.0025", ("0.0025", 3) → "2.5".
 */
export function shiftDecimal(value: string, places: number): string {
  const [whole, fraction = ""] = value.split(".");
  const digits = whole + fraction;
  const point = whole.length + places;
  const padded = point <= 0 ? "0".repeat(1 - point) + digits : digits.padEnd(point, "0");
  const at = Math.max(point, 1);
  const integer = padded.slice(0, at).replace(/^0+(?=\d)/, "");
  const decimals = padded.slice(at).replace(/0+$/, "");
  return decimals ? `${integer}.${decimals}` : integer;
}
