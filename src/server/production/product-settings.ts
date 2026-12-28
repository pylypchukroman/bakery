import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { product } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { trimDecimal } from "../recipes/decimals";
import { Dec, parseQuantity } from "../stock/decimals";
import { requireRole, type RequestContext } from "../request-context";
import { PRODUCTION_READ_ROLES } from "./values";

/** How the Production Plan makes a Product: the Production Buffer and the pieces per tray for the bake sheet. */
export type ProductionSettings = {
  /** The Production Buffer, a percentage of Demand made on top of it: "0" to "100", at most one decimal. */
  productionBufferPercent: string;
  /** How many pieces fit on a tray, or null when trays aren't shown. */
  piecesPerTray: number | null;
};

const MAX_PIECES_PER_TRAY = 999;

const MAX_BUFFER_PERCENT = Dec.parse("100");

const columns = { productionBufferPercent: product.productionBufferPercent, piecesPerTray: product.piecesPerTray };

export async function getProductionSettings(ctx: RequestContext, productId: string): Promise<ProductionSettings> {
  requireRole(ctx, ...PRODUCTION_READ_ROLES);
  const [row] = await getDb().select(columns).from(product).where(ownProduct(ctx, productId));
  if (!row) throw new NotFoundError("Product");
  return toSettings(row);
}

/** Replaces both settings. Anything wrong changes nothing, and the ValidationError lists each problem. */
export async function setProductionSettings(
  ctx: RequestContext,
  productId: string,
  input: { productionBufferPercent: string; piecesPerTray: number | null },
): Promise<ProductionSettings> {
  requireRole(ctx, "org_admin");
  const problems: string[] = [];
  const buffer = parseBuffer(input.productionBufferPercent);
  if (buffer === null) problems.push("Production Buffer is a percentage from 0 to 100, with at most 1 decimal.");
  const tray = input.piecesPerTray;
  if (tray !== null && (!Number.isInteger(tray) || tray < 1 || tray > MAX_PIECES_PER_TRAY)) {
    problems.push(`Pieces per tray is a whole number from 1 to ${MAX_PIECES_PER_TRAY}, or blank.`);
  }
  // Not found comes before a refusal, so another Organization's id never learns what's wrong with the input.
  if (problems.length > 0 || buffer === null) {
    await getProductionSettings(ctx, productId);
    throw new ValidationError(problems);
  }
  const [row] = await getDb()
    .update(product)
    .set({ productionBufferPercent: buffer, piecesPerTray: tray, updatedAt: new Date() })
    .where(ownProduct(ctx, productId))
    .returning(columns);
  if (!row) throw new NotFoundError("Product");
  return toSettings(row);
}

/** "7.50" → "7.5"; null unless a plain number from 0 to 100 with at most one decimal. */
function parseBuffer(raw: string): string | null {
  const value = parseQuantity(trimDecimal(raw.trim()), 1, { zero: true });
  if (value === null) return null;
  return Dec.parse(value).minus(MAX_BUFFER_PERCENT).units > BigInt(0) ? null : value;
}

function toSettings(row: { productionBufferPercent: string; piecesPerTray: number | null }): ProductionSettings {
  return { productionBufferPercent: trimDecimal(row.productionBufferPercent), piecesPerTray: row.piecesPerTray };
}

function ownProduct(ctx: RequestContext, id: string) {
  return and(eq(product.id, id), eq(product.organizationId, ctx.organizationId));
}
