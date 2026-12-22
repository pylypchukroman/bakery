import { ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, InboxIcon, PencilIcon, SigmaIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { Field } from "@/components/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { OrderDetail, OrderedTotal, OrderSummary } from "@/server/orders";
import { SOURCE_LABELS } from "./dates";
import {
  dayLabel,
  daySummary,
  fullDate,
  groupByDeliveryDate,
  ordersHref,
  rangeTotals,
  shiftRange,
  type OrdersView,
} from "./inbox";

/** "← Earlier", the range, "Later →": moves by the range's own length, keeping the Customer filter. */
export function RangeNav({ view }: { view: OrdersView }) {
  return (
    <nav aria-label="Date range" className="flex items-center gap-2">
      <Button asChild variant="outline" size="sm">
        <Link href={ordersHref(view, { ...shiftRange(view, -1), order: undefined })}>
          <ChevronLeftIcon aria-hidden />
          Earlier
        </Link>
      </Button>
      <span className="text-sm text-muted-foreground tabular-nums">
        {view.from === view.to ? dayLabel(view.from) : `${dayLabel(view.from)} – ${dayLabel(view.to)}`}
      </span>
      <Button asChild variant="outline" size="sm">
        <Link href={ordersHref(view, { ...shiftRange(view, 1), order: undefined })}>
          Later
          <ChevronRightIcon aria-hidden />
        </Link>
      </Button>
    </nav>
  );
}

/** Range and Customer filter (a plain GET form), and the toggle for the range's totals. */
export function CustomerFilter({
  view,
  customers,
}: {
  view: OrdersView;
  customers: { id: string; name: string; active: boolean }[];
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <form action="/orders" className="flex flex-wrap items-end gap-3">
        <Field label="From">
          <Input type="date" name="from" defaultValue={view.from} required className="w-auto" />
        </Field>
        <Field label="To">
          <Input type="date" name="to" defaultValue={view.to} required className="w-auto" />
        </Field>
        <Field label="Customer">
          <NativeSelect name="customerId" defaultValue={view.customerId ?? ""}>
            <NativeSelectOption value="">All Customers</NativeSelectOption>
            {customers.map((c) => (
              <NativeSelectOption key={c.id} value={c.id}>
                {c.name}
                {!c.active && " (inactive)"}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        {view.totals && <input type="hidden" name="totals" value="1" />}
        <Button type="submit" variant="secondary">
          Show
        </Button>
      </form>
      <Button asChild variant="ghost">
        <Link href={ordersHref(view, { totals: !view.totals })} scroll={false} aria-expanded={view.totals}>
          {view.totals ? <XIcon aria-hidden /> : <SigmaIcon aria-hidden />}
          {view.totals ? "Hide totals" : "Totals for this range"}
        </Link>
      </Button>
    </div>
  );
}

/** Ordered totals per Product per Delivery Date for the whole range, across all Customers and Sources. */
export function RangeTotals({ view, totals }: { view: OrdersView; totals: OrderedTotal[] }) {
  const grid = rangeTotals(totals);
  return (
    <section aria-labelledby="range-totals" className="space-y-2 rounded-xl border bg-card p-4">
      <h2 id="range-totals" className="text-lg">
        Totals for this range
      </h2>
      <p className="text-sm text-muted-foreground">
        Quantity per Product per Delivery Date, across all Customers and Sources
        {view.customerId && " (the Customer filter doesn't apply here)"}.
      </p>
      {grid.dates.length === 0 ? (
        <p className="text-muted-foreground">No Orders in this range.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              {grid.dates.map((d) => (
                <TableHead key={d} className="text-right whitespace-nowrap">
                  {dayLabel(d)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {grid.products.map((p) => (
              <TableRow key={p.productId}>
                <TableCell>{p.productName}</TableCell>
                {p.quantities.map((q, i) => (
                  <TableCell key={grid.dates[i]} className="text-right text-quantity tabular-nums">
                    {q ?? ""}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold">Pieces</TableCell>
              {grid.dayTotals.map((n, i) => (
                <TableCell key={grid.dates[i]} className="text-right text-quantity font-semibold tabular-nums">
                  {n}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        </Table>
      )}
    </section>
  );
}

/** The left list: Orders under sticky day headings; it scrolls on its own. */
export function OrderList({
  view,
  orders,
  selectedId,
}: {
  view: OrdersView;
  orders: OrderSummary[];
  selectedId: string | null;
}) {
  const days = groupByDeliveryDate(orders);
  return (
    <section
      aria-label="Orders in this range"
      className="max-h-[60dvh] overflow-y-auto rounded-xl border bg-card lg:max-h-[calc(100dvh-16rem)]"
    >
      {days.length === 0 && (
        <p className="flex items-center gap-2 p-4 text-muted-foreground">
          <InboxIcon aria-hidden className="size-4" />
          No Orders in this range{view.customerId && " for this Customer"}.
        </p>
      )}
      {days.map(({ deliveryDate, orders }) => (
        <div key={deliveryDate}>
          <h2 className="sticky top-0 z-10 border-b bg-card px-3 py-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {dayLabel(deliveryDate)}
          </h2>
          <ul>
            {orders.map((o) => {
              const active = o.id === selectedId;
              return (
                <li key={o.id}>
                  <Link
                    href={ordersHref(view, { order: o.id })}
                    scroll={false}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "flex items-center justify-between gap-2 border-l-2 px-3 py-2 text-foreground no-underline hover:no-underline",
                      active ? "border-primary bg-accent" : "border-transparent hover:bg-accent/50",
                    )}
                  >
                    <span className="truncate">{o.customer.name}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      {o.lastChangedVia === "manual" && (
                        <span title="Edited by hand" className="text-muted-foreground">
                          <PencilIcon aria-hidden className="size-3.5" />
                          <span className="sr-only">Edited by hand</span>
                        </span>
                      )}
                      <span className="text-quantity tabular-nums">{o.totalQuantity}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** The selected Order: Customer, Delivery Date, badges, Edit, and its lines with a total. */
export function OrderPanel({ order, anyOrders }: { order: OrderDetail | null; anyOrders: boolean }) {
  if (!order)
    return (
      <section className="flex items-center gap-2 rounded-xl border bg-card p-6 text-muted-foreground">
        <InboxIcon aria-hidden className="size-4" />
        {anyOrders ? "Pick an Order from the list." : "Nothing to show: there are no Orders to pick."}
      </section>
    );
  const total = order.lines.reduce((n, l) => n + l.quantity, 0);
  return (
    <section aria-labelledby="selected-order" className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="selected-order">{order.customer.name}</h2>
          <p className="text-muted-foreground">{fullDate(order.deliveryDate)}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Badge variant="outline">{SOURCE_LABELS[order.source]}</Badge>
            {order.orderRef && <Badge variant="secondary">Ref {order.orderRef}</Badge>}
            <Badge variant="secondary">{order.lastChangedVia === "manual" ? "Edited by hand" : "From import"}</Badge>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link href={`/orders/${order.id}`}>
              <ExternalLinkIcon aria-hidden />
              History
            </Link>
          </Button>
          <Button asChild size="sm">
            <Link href={`/orders/${order.id}/edit`}>
              <PencilIcon aria-hidden />
              Edit
            </Link>
          </Button>
        </div>
      </div>
      <Table className="mt-4">
        <TableHeader>
          <TableRow>
            <TableHead>Product</TableHead>
            <TableHead className="text-right">Quantity</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {order.lines.map((l) => (
            <TableRow key={l.productId}>
              <TableCell className="whitespace-normal">
                {l.productName}
                {l.notes && <div className="text-xs text-muted-foreground">{l.notes}</div>}
              </TableCell>
              <TableCell className="text-right text-quantity tabular-nums">{l.quantity}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell className="font-semibold">Total</TableCell>
            <TableCell className="text-right text-quantity font-semibold tabular-nums">{total}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </section>
  );
}

/**
 * Everything due on the selected Order's Delivery Date, across all Customers,
 * from `orderedTotals`. The Order count is left out when a Customer filter
 * hides the other Customers' Orders.
 */
export function DaySummary({
  deliveryDate,
  totals,
  orderCount,
}: {
  deliveryDate: string;
  totals: OrderedTotal[];
  orderCount: number | null;
}) {
  const { pieces, products } = daySummary(totals, deliveryDate);
  return (
    <section aria-labelledby="day-summary" className="space-y-2 rounded-xl border p-4">
      <h3 id="day-summary" className="text-base">
        Everything due {dayLabel(deliveryDate)}
      </h3>
      <p className="text-sm text-muted-foreground tabular-nums">
        {orderCount !== null && `${orderCount} ${orderCount === 1 ? "Order" : "Orders"} · `}
        {pieces} pieces{orderCount === null && " across all Customers"}
      </p>
      <ul className="flex flex-wrap gap-2">
        {products.map((p) => (
          <li key={p.productId} className="rounded-md bg-secondary px-2 py-1 text-sm">
            {p.productName} <span className="font-semibold tabular-nums">{p.quantity}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
