import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ForbiddenError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import {
  getPurchaseList,
  listOpenPurchaseOrders,
  listReceivedPurchaseOrders,
  type PurchaseList,
  type PurchaseListLine,
  type PurchaseOrder,
  type ReceivedPurchaseOrder,
} from "@/server/purchasing";

export default async function PurchasingPage() {
  const ctx = await requirePageContext();
  let orders: PurchaseOrder[];
  let received: ReceivedPurchaseOrder[];
  let list: PurchaseList;
  try {
    [list, orders, received] = await Promise.all([
      getPurchaseList(ctx, new Date()),
      listOpenPurchaseOrders(ctx),
      listReceivedPurchaseOrders(ctx),
    ]);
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
      <PurchaseListSection list={list} />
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

/** What to order from each Supplier now, then Stock Items with no orderable Supplier and those needing a count. */
function PurchaseListSection({ list }: { list: PurchaseList }) {
  const empty = list.suppliers.length === 0 && list.noSupplier.lines.length === 0 && list.needsCount.length === 0;
  return (
    <>
      <h2>Purchase List</h2>
      {empty && <p className="text-muted-foreground">Nothing to order.</p>}
      {list.suppliers.map((group) => (
        <section key={group.supplierId} className="grid gap-2">
          <h3>{group.supplierName}</h3>
          <p className="text-muted-foreground">
            Order by <span className="tabular-nums">{group.orderBy.date} {group.orderBy.time}</span> for delivery on{" "}
            <span className="tabular-nums">{group.d1}</span>, to last until <span className="tabular-nums">{group.d2}</span>.
          </p>
          <PurchaseListTable lines={group.lines} />
          <p>
            <Button asChild variant="secondary">
              <Link href={`/purchasing/new?supplierId=${group.supplierId}&from=list`}>Create Purchase Order</Link>
            </Button>
          </p>
        </section>
      ))}
      {list.noSupplier.lines.length > 0 && (
        <section className="grid gap-2">
          <h3>No Supplier</h3>
          <p className="text-muted-foreground">
            No preferred Supplier, or one with no delivery days: short of Safety Stock by{" "}
            <span className="tabular-nums">{list.noSupplier.horizonEnd}</span>.
          </p>
          <PurchaseListTable lines={list.noSupplier.lines} />
        </section>
      )}
      {list.needsCount.length > 0 && (
        <section className="grid gap-2">
          <h3>Needs a count</h3>
          <p className="text-muted-foreground">Never counted, so there is no Stock on Hand to order from.</p>
          <ul>
            {list.needsCount.map((item) => (
              <li key={item.stockItemId}>{item.name}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function PurchaseListTable({ lines }: { lines: PurchaseListLine[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Stock Item</TableHead>
          <TableHead className="text-right">Quantity</TableHead>
          <TableHead className="text-right">Packs</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((line) => (
          <TableRow key={line.stockItemId}>
            <TableCell>{line.name}</TableCell>
            <TableCell className="text-right tabular-nums">
              {line.quantity} {line.unit}
            </TableCell>
            <TableCell className="text-right tabular-nums">
              {line.packs === null ? "—" : `${line.packs} × ${line.packSize} ${line.unit}`}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
