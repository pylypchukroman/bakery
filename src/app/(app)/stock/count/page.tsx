import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ForbiddenError } from "@/server/errors";
import { getOrganization } from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";
import { listStockCounts, listStockItems } from "@/server/stock";
import { todayIn } from "../../orders/dates";
import { StockCountForm } from "./count-form";

export default async function StockCountsPage() {
  const ctx = await requirePageContext();
  let counts;
  try {
    counts = await listStockCounts(ctx);
  } catch (error) {
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Stock Counts.</p>;
    throw error;
  }
  const [items, organization] = await Promise.all([listStockItems(ctx), getOrganization(ctx)]);
  const rows = items
    .filter((item) => item.active)
    .map((item) => ({ stockItemId: item.id, name: item.name, unit: item.unit, quantity: "" }));

  return (
    <>
      <h1>Stock Counts</h1>
      <h2>New Stock Count</h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">
          No active Stock Items to count. Add them on <Link href="/stock">Stock</Link>.
        </p>
      ) : (
        <StockCountForm date={todayIn(organization.timezone)} rows={rows} />
      )}
      <h2>Past Stock Counts</h2>
      {counts.length === 0 ? (
        <p className="text-muted-foreground">No Stock Counts yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Stock Items counted</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {counts.map((count) => (
              <TableRow key={count.id}>
                <TableCell>
                  <Link href={`/stock/count/${count.id}`}>{count.date}</Link>
                </TableCell>
                <TableCell>{count.itemCount}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}
