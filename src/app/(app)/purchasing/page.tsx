import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ForbiddenError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import {
  listOpenPurchaseOrders,
  listReceivedPurchaseOrders,
  type PurchaseOrder,
  type ReceivedPurchaseOrder,
} from "@/server/purchasing";

export default async function PurchasingPage() {
  const ctx = await requirePageContext();
  let orders: PurchaseOrder[];
  let received: ReceivedPurchaseOrder[];
  try {
    [orders, received] = await Promise.all([listOpenPurchaseOrders(ctx), listReceivedPurchaseOrders(ctx)]);
  } catch (error) {
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to purchasing.</p>;
    throw error;
  }

  return (
    <>
      <h1>Purchasing</h1>
      <p className="flex flex-wrap gap-2">
        <Button asChild>
          <Link href="/purchasing/new">New Purchase Order</Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/purchasing/received-now">Received now</Link>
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
                  <span className="flex flex-wrap gap-3">
                    <Link href={`/purchasing/${order.id}/receive`}>Receive</Link>
                    <Link href={`/purchasing/${order.id}/edit`}>Edit</Link>
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <h2>Recently received</h2>
      {received.length === 0 ? (
        <p className="text-muted-foreground">No Purchase Orders received yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Received</TableHead>
              <TableHead>Supplier</TableHead>
              <TableHead>Lines (received of ordered)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {received.map((order) => (
              <TableRow key={order.id}>
                <TableCell className="tabular-nums">{order.receivedDate}</TableCell>
                <TableCell>{order.supplierName}</TableCell>
                <TableCell>
                  <ul>
                    {order.lines.map((line) => (
                      <li key={line.stockItemId}>
                        {line.name}: <span className="tabular-nums">{line.receivedQuantity}</span> of{" "}
                        <span className="tabular-nums">{line.orderedQuantity}</span> {line.unit}
                      </li>
                    ))}
                  </ul>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}
