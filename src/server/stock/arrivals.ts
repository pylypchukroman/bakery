import { sql, type SQL } from "drizzle-orm";
import { purchaseOrder, purchaseOrderLine } from "../db/schema";

// What Purchase Orders add to a Stock Item, in one place so Stock on Hand, its projection and the
// Purchase List all add it the same way:
// - received: the quantities received on Purchase Orders dated after the latest Stock Count's date
//   and up to a day. A receipt on the count's own date is already in the count, which is taken at
//   the end of its date.
// - on order: the ordered quantities of open Purchase Orders expected from one day to another (the
//   last day can differ per Stock Item, as it does on the Purchase List). An
//   open Purchase Order whose expected date has passed never arrived: it adds nothing until received.

/**
 * Per Stock Item (stock_item_id, quantity): received after its latest count's date and up to `upTo`.
 * `latestCounts` names a relation with one row per counted Stock Item: (stock_item_id, date).
 */
export function receivedSinceCount(organizationId: string, latestCounts: SQL, upTo: string): SQL {
  return sql`
    select la.stock_item_id, sum(${purchaseOrderLine.receivedQuantity}) as quantity
    from ${latestCounts} la
    join ${purchaseOrderLine} on ${purchaseOrderLine.stockItemId} = la.stock_item_id
                             and ${purchaseOrderLine.organizationId} = ${organizationId}
    join ${purchaseOrder} on ${purchaseOrder.id} = ${purchaseOrderLine.purchaseOrderId}
                         and ${purchaseOrder.organizationId} = ${organizationId}
    where ${purchaseOrder.receivedDate} > la.date and ${purchaseOrder.receivedDate} <= ${upTo}
    group by la.stock_item_id`;
}

/**
 * Per Stock Item (stock_item_id, quantity): ordered on open Purchase Orders expected from `from` to
 * the item's own last day, both included. `windows` names a relation with one row per Stock Item:
 * (stock_item_id, until).
 */
export function onOrderBetween(organizationId: string, from: string, windows: SQL): SQL {
  return sql`
    select w.stock_item_id, sum(${purchaseOrderLine.orderedQuantity}) as quantity
    from ${windows} w
    join ${purchaseOrderLine} on ${purchaseOrderLine.stockItemId} = w.stock_item_id
                             and ${purchaseOrderLine.organizationId} = ${organizationId}
    join ${purchaseOrder} on ${purchaseOrder.id} = ${purchaseOrderLine.purchaseOrderId}
                         and ${purchaseOrder.organizationId} = ${organizationId}
    where ${purchaseOrder.receivedDate} is null
      and ${purchaseOrder.expectedDeliveryDate} between ${from} and w.until
    group by w.stock_item_id`;
}
