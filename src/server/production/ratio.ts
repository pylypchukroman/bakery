/**
 * An exact non-negative fraction in BigInt, for Prep quantities: Recipe amounts divided by batch
 * yields, added up across Products and Delivery Dates, with no floating point and no rounding
 * until the figure is shown.
 */
export class Ratio {
  readonly num: bigint;
  readonly den: bigint;

  constructor(num: bigint, den: bigint = BigInt(1)) {
    const divisor = gcd(num, den);
    this.num = num / divisor;
    this.den = den / divisor;
  }

  static zero = new Ratio(BigInt(0));

  /** Plain decimal text such as Postgres numeric gives: "2.4000". */
  static parse(text: string): Ratio {
    const [whole, fraction = ""] = text.split(".");
    return new Ratio(BigInt(whole + fraction), BigInt(10) ** BigInt(fraction.length));
  }

  plus(other: Ratio): Ratio {
    return new Ratio(this.num * other.den + other.num * this.den, this.den * other.den);
  }

  times(other: Ratio): Ratio {
    return new Ratio(this.num * other.num, this.den * other.den);
  }

  /** `other` must not be zero. */
  dividedBy(other: Ratio): Ratio {
    return new Ratio(this.num * other.den, this.den * other.num);
  }

  /** The smallest whole number not below this. */
  ceil(): bigint {
    return (this.num + this.den - BigInt(1)) / this.den;
  }

  /** Rounded half up to `places` decimals, without trailing zeros unless `fixed`: 3.6 → "3.6", or "3.60" fixed to 2. */
  format(places: number, { fixed = false }: { fixed?: boolean } = {}): string {
    const scale = BigInt(10) ** BigInt(places);
    const units = (this.num * scale * BigInt(2) + this.den) / (this.den * BigInt(2));
    const digits = units.toString().padStart(places + 1, "0");
    if (places === 0) return digits;
    const text = `${digits.slice(0, -places)}.${digits.slice(-places)}`;
    return fixed ? text : text.replace(/\.?0+$/, "");
  }
}

function gcd(a: bigint, b: bigint): bigint {
  let [x, y] = [a < BigInt(0) ? -a : a, b];
  while (y !== BigInt(0)) [x, y] = [y, x % y];
  return x === BigInt(0) ? BigInt(1) : x;
}
