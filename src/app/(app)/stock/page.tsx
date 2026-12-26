import Link from "next/link";
import { ActiveBadge } from "@/components/active-badge";
import { StatusText } from "@/components/status";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePageContext } from "@/server/page-context";
import { canRecordStockCounts, listStockOnHand, STOCK_ITEM_KIND_LABELS, type Remaining as RemainingQuantity, type StockItemOnHand } from "@/server/stock";
import { CreateStockItemForm, StockItemRow } from "./stock-forms";

export default async function StockPage() {
  const ctx = await requirePageContext();
  const { items, horizonEnd, productsWithoutRecipe, prepsWithoutLines } = await listStockOnHand(ctx);
  const canEdit = ctx.role === "org_admin";
  const canCount = canRecordStockCounts(ctx.role);

  return (
    <>
      <h1>Stock</h1>
      <p className="text-muted-foreground">
        On hand today is the last Stock Count minus what Orders delivered since then use, through their Recipes. Projected also takes off each later day&apos;s Demand up to {horizonEnd}: its Orders once the Order Cutoff has passed, before that the larger of its Orders and the Forecast.
      </p>
      {canCount && (
        <p>
          <Link href="/stock/count">Stock Counts</Link>: record what&apos;s on the shelves.
        </p>
      )}
      {canCount && <MissingRecipes products={productsWithoutRecipe} preps={prepsWithoutLines} />}
      {canEdit && <CreateStockItemForm />}
      {items.length === 0 ? (
        <p className="text-muted-foreground">No Stock Items yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Kind</TableHead>
              <TableHead>Unit</TableHead>
              <TableHead>Last count</TableHead>
              <TableHead>Used since</TableHead>
              <TableHead>On hand today</TableHead>
              <TableHead>Projected to {horizonEnd}</TableHead>
              <TableHead>Status</TableHead>
              {canEdit && (
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((row) =>
              canEdit ? (
                <StockItemRow
                  key={row.stockItemId}
                  item={{ id: row.stockItemId, name: row.name, kind: row.kind, unit: row.unit, active: row.active }}
                  countCells={<CountCells row={row} />}
                />
              ) : (
                <TableRow key={row.stockItemId}>
                  <TableCell>{row.name}</TableCell>
                  <TableCell>{STOCK_ITEM_KIND_LABELS[row.kind]}</TableCell>
                  <TableCell>{row.unit}</TableCell>
                  <CountCells row={row} />
                  <TableCell>
                    <ActiveBadge active={row.active} />
                  </TableCell>
                </TableRow>
              ),
            )}
          </TableBody>
        </Table>
      )}
    </>
  );
}

/** Last count, used since, on hand today and projected; "Not counted" for a Stock Item no Stock Count includes. */
function CountCells({ row }: { row: StockItemOnHand }) {
  if (!row.lastCount) {
    return (
      <>
        <TableCell>
          <span className="text-muted-foreground">Not counted</span>
        </TableCell>
        <TableCell />
        <TableCell />
        <TableCell />
      </>
    );
  }
  return (
    <>
      <TableCell>
        {row.lastCount.quantity} {row.unit} <span className="text-muted-foreground">on {row.lastCount.date}</span>
      </TableCell>
      <TableCell>
        {row.usedSince} {row.unit}
      </TableCell>
      <Remaining left={row.onHand} unit={row.unit} />
      <Remaining left={row.projected} unit={row.unit} />
    </>
  );
}

/** A quantity left; a shortage is red and says "short", never colour alone. */
function Remaining({ left, unit }: { left: RemainingQuantity | null; unit: string }) {
  if (!left) return <TableCell />;
  return (
    <TableCell className={left.short ? "font-medium text-destructive" : "font-medium"}>
      {left.value} {unit}
      {left.short && " short"}
    </TableCell>
  );
}

/** Products and Preps with no Recipe lines use up no stock, so On hand reads high. */
function MissingRecipes({ products, preps }: { products: number; preps: string[] }) {
  if (products === 0 && preps.length === 0) return null;
  const parts = [
    products > 0 && `${products} active ${products === 1 ? "Product has" : "Products have"} no Recipe`,
    preps.length > 0 && `${preps.length === 1 ? "this Prep has" : "these Preps have"} no Recipe lines: ${preps.join(", ")}`,
  ].filter(Boolean);
  return (
    <StatusText tone="warning" role="status">
      {parts.join("; ")}. Their Orders don&apos;t use up any stock here.
    </StatusText>
  );
}
