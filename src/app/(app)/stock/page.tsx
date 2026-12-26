import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePageContext } from "@/server/page-context";
import { ActiveBadge } from "@/components/active-badge";
import Link from "next/link";
import {
  canRecordStockCounts,
  listLatestStockCounts,
  listStockItems,
  STOCK_ITEM_KIND_LABELS,
  type LatestCount,
} from "@/server/stock";
import { CreateStockItemForm, StockItemRow } from "./stock-forms";

export default async function StockPage() {
  const ctx = await requirePageContext();
  const [items, latest] = await Promise.all([listStockItems(ctx), listLatestStockCounts(ctx)]);
  const latestOf = new Map(latest.map((count) => [count.stockItemId, count]));
  const canEdit = ctx.role === "org_admin";
  const canCount = canRecordStockCounts(ctx.role);

  return (
    <>
      <h1>Stock</h1>
      {canCount && (
        <p>
          <Link href="/stock/count">Stock Counts</Link>: record what&apos;s on the shelves.
        </p>
      )}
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
              <TableHead>Status</TableHead>
              {canEdit && (
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) =>
              canEdit ? (
                <StockItemRow key={item.id} item={item} lastCount={<LastCount count={latestOf.get(item.id)} />} />
              ) : (
                <TableRow key={item.id}>
                  <TableCell>{item.name}</TableCell>
                  <TableCell>{STOCK_ITEM_KIND_LABELS[item.kind]}</TableCell>
                  <TableCell>{item.unit}</TableCell>
                  <TableCell>
                    <LastCount count={latestOf.get(item.id)} />
                  </TableCell>
                  <TableCell>
                    <ActiveBadge active={item.active} />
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

/** "12.5 kg on 2026-12-20", or "Not counted" for a Stock Item no Stock Count includes. */
function LastCount({ count }: { count: LatestCount | undefined }) {
  if (!count) return <span className="text-muted-foreground">Not counted</span>;
  return (
    <>
      {count.quantity} {count.unit} <span className="text-muted-foreground">on {count.date}</span>
    </>
  );
}
