import { FileUpIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { listCustomers } from "@/server/catalog";
import { ForbiddenError, NotFoundError, ValidationError } from "@/server/errors";
import { getOrganization } from "@/server/organizations";
import { getOrder, listOrders, orderedTotals, type OrderDetail, type OrderedTotal } from "@/server/orders";
import { requirePageContext } from "@/server/page-context";
import { todayIn } from "@/server/dates";
import { addDays, param } from "./dates";
import { selectedOrderId, type OrdersView } from "./inbox";
import { CustomerFilter, DaySummary, OrderList, OrderPanel, RangeNav, RangeTotals } from "./inbox-view";

const NO_ACCESS = <p>You don&apos;t have access to Orders.</p>;

/**
 * The Orders inbox: Orders in the range grouped by Delivery Date on the left,
 * the selected Order (`?order=`) and everything due that day on the right.
 * A view runs listOrders, listCustomers, at most one getOrder and one
 * orderedTotals (the range's when the totals panel is open, else the day's).
 */
export default async function OrdersPage({ searchParams }: PageProps<"/orders">) {
  const ctx = await requirePageContext();
  if (ctx.role === "baker") return NO_ACCESS;

  const query = await searchParams;
  const from = param(query.from) ?? todayIn((await getOrganization(ctx)).timezone);
  const view: OrdersView = {
    from,
    to: param(query.to) ?? addDays(from, 6),
    customerId: param(query.customerId),
    order: param(query.order),
    totals: param(query.totals) === "1",
  };

  let orders, customers, rangeRows: OrderedTotal[] | null;
  let selected: OrderDetail | null = null;
  let dayRows: OrderedTotal[] = [];
  try {
    [orders, customers, rangeRows] = await Promise.all([
      listOrders(ctx, { from: view.from, to: view.to, customerId: view.customerId }),
      listCustomers(ctx),
      view.totals ? orderedTotals(ctx, { from: view.from, to: view.to }) : null,
    ]);
    const selectedId = selectedOrderId(orders, view.order);
    if (selectedId) {
      const date = orders.find((o) => o.id === selectedId)!.deliveryDate;
      [selected, dayRows] = await Promise.all([
        getOrder(ctx, selectedId).catch((error) => {
          // Deleted since the list was read: show no Order rather than an error page.
          if (error instanceof NotFoundError) return null;
          throw error;
        }),
        rangeRows ?? orderedTotals(ctx, { from: date, to: date }),
      ]);
    }
  } catch (error) {
    if (error instanceof ValidationError)
      return (
        <StatusText tone="error" role="alert">
          {error.message}
        </StatusText>
      );
    if (error instanceof ForbiddenError) return NO_ACCESS;
    throw error;
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <h1>Orders</h1>
          <RangeNav view={view} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/orders/new">
              <PlusIcon aria-hidden />
              New Order
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/orders/import">
              <FileUpIcon aria-hidden />
              Import
            </Link>
          </Button>
        </div>
      </div>

      <CustomerFilter view={view} customers={customers} />
      {rangeRows && <RangeTotals view={view} totals={rangeRows} />}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(16rem,22rem)_1fr]">
        <OrderList view={view} orders={orders} selectedId={selected?.id ?? null} />
        <div className="order-first space-y-4 lg:order-none">
          <OrderPanel order={selected} anyOrders={orders.length > 0} />
          {selected && (
            <DaySummary
              deliveryDate={selected.deliveryDate}
              totals={dayRows}
              orderCount={
                view.customerId ? null : orders.filter((o) => o.deliveryDate === selected.deliveryDate).length
              }
            />
          )}
        </div>
      </div>
    </>
  );
}
