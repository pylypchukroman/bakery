import Link from "next/link";
import { ActiveBadge } from "@/components/active-badge";
import { StatusText } from "@/components/status";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePageContext } from "@/server/page-context";
import { canSeePurchasing, listSuppliers } from "@/server/purchasing";
import {
  canRecordStockCounts,
  listStockItems,
  listStockOnHand,
  STOCK_ITEM_KIND_LABELS,
  type Remaining as RemainingQuantity,
  type StockItem,
  type StockItemOnHand,
} from "@/server/stock";
import { CreateStockItemForm, StockItemRow } from "./stock-forms";

export default async function StockPage() {
  const ctx = await requirePageContext();
  const { items, horizonEnd, productsWithoutRecipe, prepsWithoutLines } = await listStockOnHand(ctx);
  const canEdit = ctx.role === "org_admin";
  const canCount = canRecordStockCounts(ctx.role);
  const seesPurchasing = canSeePurchasing(ctx.role);
  const settings = new Map((await listStockItems(ctx)).map((item) => [item.id, item]));
  const suppliers = canEdit
    ? (await listSuppliers(ctx)).filter((s) => s.active).map((s) => ({ id: s.id, name: s.name }))
    : [];

  return (
    <>
      <h1>Stock</h1>
      <p className="text-muted-foreground">
        On hand today is the last Stock Count minus what Orders delivered since then use, through their Recipes, plus the Purchase Orders received after the count&apos;s date. Projected also takes off each later day&apos;s Demand up to {horizonEnd}: its Orders once the Order Cutoff has passed, before that the larger of its Orders and the Forecast; and it adds the open Purchase Orders expected from today to {horizonEnd}.
      </p>
      {seesPurchasing && (
        <p className="text-muted-foreground">
          Supplier, pack size and Safety Stock tell the Purchase List whom to order from, in what packs, and the minimum
          to keep, in each Stock Item&apos;s unit.
        </p>
      )}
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
              <TableHead>Received since</TableHead>
              <TableHead>On hand today</TableHead>
              <TableHead>On order to {horizonEnd}</TableHead>
              <TableHead>Projected to {horizonEnd}</TableHead>
              {seesPurchasing && (
                <>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Pack size</TableHead>
                  <TableHead>Safety Stock</TableHead>
                </>
              )}
              <TableHead>Status</TableHead>
              {canEdit && (
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((row) => {
              const item = settings.get(row.stockItemId);
              return canEdit && item ? (
                <StockItemRow
                  key={row.stockItemId}
                  item={item}
                  countCells={<CountCells row={row} />}
                  suppliers={suppliers}
                />
              ) : (
                <TableRow key={row.stockItemId}>
                  <TableCell>{row.name}</TableCell>
                  <TableCell>{STOCK_ITEM_KIND_LABELS[row.kind]}</TableCell>
                  <TableCell>{row.unit}</TableCell>
                  <CountCells row={row} />
                  {seesPurchasing && <PurchasingCells item={item} />}
                  <TableCell>
                    <ActiveBadge active={row.active} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </>
  );
}

/** Last count, used since, received since, on hand today, on order and projected; "Not counted" for a Stock Item no Stock Count includes. */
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
      <TableCell>
        {row.receivedSince} {row.unit}
      </TableCell>
      <Remaining left={row.onHand} unit={row.unit} />
      <TableCell>
        {row.onOrder} {row.unit}
      </TableCell>
      <Remaining left={row.projected} unit={row.unit} />
    </>
  );
}

/** Read-only Supplier, pack size and Safety Stock. */
function PurchasingCells({ item }: { item: StockItem | undefined }) {
  const none = <span className="text-muted-foreground">None</span>;
  return (
    <>
      <TableCell>{item?.supplierName ?? none}</TableCell>
      <TableCell>{item?.packSize ? `${item.packSize} ${item.unit}` : none}</TableCell>
      <TableCell>{item ? `${item.safetyStock} ${item.unit}` : null}</TableCell>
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
