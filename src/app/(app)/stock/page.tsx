import Link from "next/link";
import { ActiveBadge } from "@/components/active-badge";
import { StatusText } from "@/components/status";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePageContext } from "@/server/page-context";
import { canRecordStockCounts, listStockOnHand, STOCK_ITEM_KIND_LABELS, type StockOnHandRow } from "@/server/stock";
import { CreateStockItemForm, StockItemRow } from "./stock-forms";

export default async function StockPage() {
  const ctx = await requirePageContext();
  const { items, horizonEnd, productsWithoutRecipe, doughsWithoutLines } = await listStockOnHand(ctx);
  const canEdit = ctx.role === "org_admin";
  const canCount = canRecordStockCounts(ctx.role);

  return (
    <>
      <h1>Stock</h1>
      <p className="text-muted-foreground">
        On hand today is the last Stock Count minus what Orders delivered since then use, through their Recipes. Projected also takes off the Orders already entered up to {horizonEnd}.
      </p>
      {canCount && (
        <p>
          <Link href="/stock/count">Stock Counts</Link>: record what&apos;s on the shelves.
        </p>
      )}
      {canCount && <MissingRecipes products={productsWithoutRecipe} doughs={doughsWithoutLines} />}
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

/** Last count, used since and on hand today; "Not counted" for a Stock Item no Stock Count includes. */
function CountCells({ row }: { row: StockOnHandRow }) {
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
      <Remaining value={row.onHand} unit={row.unit} short={row.negative} />
      <Remaining value={row.projected} unit={row.unit} short={row.projectedNegative} />
    </>
  );
}

/** A quantity left; a shortage is red and says "short", never colour alone. */
function Remaining({ value, unit, short }: { value: string | null; unit: string; short: boolean }) {
  return (
    <TableCell className={short ? "font-medium text-destructive" : "font-medium"}>
      {value} {unit}
      {short && " short"}
    </TableCell>
  );
}

/** Products and Doughs with no Recipe lines use up no stock, so On hand reads high. */
function MissingRecipes({ products, doughs }: { products: number; doughs: string[] }) {
  if (products === 0 && doughs.length === 0) return null;
  const parts = [
    products > 0 && `${products} active ${products === 1 ? "Product has" : "Products have"} no Recipe`,
    doughs.length > 0 && `${doughs.length === 1 ? "this Dough has" : "these Doughs have"} no Recipe lines: ${doughs.join(", ")}`,
  ].filter(Boolean);
  return (
    <StatusText tone="warning" role="status">
      {parts.join("; ")}. Their Orders don&apos;t use up any stock here.
    </StatusText>
  );
}
