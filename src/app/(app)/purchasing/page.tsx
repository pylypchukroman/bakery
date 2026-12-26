import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ForbiddenError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { listOpenPurchaseOrders, type PurchaseOrder } from "@/server/purchasing";

export default async function PurchasingPage() {
  const ctx = await requirePageContext();
  let orders: PurchaseOrder[];
  try {
    orders = await listOpenPurchaseOrders(ctx);
  } catch (error) {
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to purchasing.</p>;
    throw error;
  }

  return (
    <>
      <h1>Purchasing</h1>
      <p>
        <Button asChild>
          <Link href="/purchasing/new">New Purchase Order</Link>
        </Button>
      </p>
      <h2>Open Purchase Orders</h2>
      {orders.length === 0 ? (
        <p className="text-muted-foreground">No open Purchase Orders.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Expected</TableHead>
              <TableHead>Supplier</TableHead>
              <TableHead>Lines</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((order) => (
              <TableRow key={order.id}>
                <TableCell className="tabular-nums">{order.expectedDeliveryDate}</TableCell>
                <TableCell>{order.supplierName}</TableCell>
                <TableCell>
                  <ul>
                    {order.lines.map((line) => (
                      <li key={line.stockItemId}>
                        {line.name}: <span className="tabular-nums">{line.quantity}</span> {line.unit}
                      </li>
                    ))}
                  </ul>
                </TableCell>
                <TableCell>
                  <Link href={`/purchasing/${order.id}/edit`}>Edit</Link>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}
