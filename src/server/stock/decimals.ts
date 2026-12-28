/** A stored decimal without trailing zeros: "12.5000" → "12.5", "0.0000" → "0", "-1.500" → "-1.5". */
export function plainDecimal(stored: string): string {
  const trimmed = stored.includes(".") ? stored.replace(/\.?0+$/, "") : stored;
  return trimmed === "-0" ? "0" : trimmed;
}

/**
 * A quantity typed as plain digits with at most `places` decimals, trimmed; null when it isn't one.
 * 0 is allowed only with `zero`.
 */
export function parseQuantity(raw: string, places: number, { zero }: { zero: boolean }): string | null {
  const text = raw.trim();
  const pattern = new RegExp(places === 0 ? "^\\d{1,9}$" : `^\\d{1,9}(\\.\\d{1,${places}})?$`);
  return pattern.test(text) && (zero || Number(text) > 0) ? text : null;
}

/** How a quantity with at most `places` decimals is written, for a refusal message. */
export function quantityWriting(places: number): string {
  return places === 0 ? "as a whole number" : `written like 12.5 or 0.5, with at most ${places} decimals`;
}

/** An exact decimal: `units` × 10^−`scale`, kept in BigInt so no sum or comparison goes through floating point. */
export class Dec {
  constructor(
    readonly units: bigint,
    readonly scale: number,
  ) {}

  /** Plain decimal text such as Postgres numeric gives: "-12.5000". */
  static parse(text: string): Dec {
    const [whole, fraction = ""] = text.split(".");
    return new Dec(BigInt(whole + fraction), fraction.length);
  }

  private rescale(scale: number): bigint {
    return this.units * BigInt(10) ** BigInt(scale - this.scale);
  }

  plus(other: Dec): Dec {
    const scale = Math.max(this.scale, other.scale);
    return new Dec(this.rescale(scale) + other.rescale(scale), scale);
  }

  minus(other: Dec): Dec {
    return this.plus(new Dec(-other.units, other.scale));
  }

  times(n: bigint): Dec {
    return new Dec(this.units * n, this.scale);
  }

  /** The smallest whole number n with n × divisor ≥ this; this and divisor positive. */
  ceilDiv(divisor: Dec): bigint {
    const scale = Math.max(this.scale, divisor.scale);
    const a = this.rescale(scale);
    const b = divisor.rescale(scale);
    return (a + b - BigInt(1)) / b;
  }

  /** Rounded up to `places` decimals; this positive. */
  ceilTo(places: number): Dec {
    if (this.scale <= places) return this;
    return new Dec(this.ceilDiv(new Dec(BigInt(1), places)), places);
  }

  /** Plain decimal text without trailing zeros. */
  toString(): string {
    const negative = this.units < BigInt(0);
    const digits = (negative ? -this.units : this.units).toString().padStart(this.scale + 1, "0");
    const text = this.scale === 0 ? digits : `${digits.slice(0, -this.scale)}.${digits.slice(-this.scale)}`;
    return plainDecimal(negative ? `-${text}` : text);
  }
}
