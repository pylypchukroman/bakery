// PROTOTYPE: three structurally different layouts for /orders, switched by ?variant=.
// Question: what should the Orders page look like? Read-only, no tests, throwaway.
// Lives only on the prototype/orders-layout branch; the winner is rebuilt properly on main.
// VERDICT (2026-12-22): D, "Inbox", chosen by the bakery owner. Rebuild it properly on main (see the implementation issue).

import { FileUpIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { OrderDetail } from "@/server/orders";
import { addDays, SOURCE_LABELS } from "./dates";

export type VariantData = {
  from: string;
  to: string;
  orders: OrderDetail[];
  /** Current search params, so links can keep them. */
  query: Record<string, string>;
};

// ---------- small helpers (deliberately duplicated-ok, prototype only) ----------

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 31; d = addDays(d, 1)) out.push(d);
  return out;
}

function dayLabel(date: string, style: "short" | "long" = "short") {
  const d = new Date(`${date}T00:00:00Z`);
  return d.toLocaleDateString("en-AU", {
    timeZone: "UTC",
    weekday: style === "long" ? "long" : "short",
    day: "numeric",
    month: "short",
  });
}

function sum(orders: OrderDetail[]) {
  return orders.reduce((n, o) => n + o.lines.reduce((m, l) => m + l.quantity, 0), 0);
}

function href(query: Record<string, string>, changes: Record<string, string | undefined>) {
  const params = new URLSearchParams(query);
  for (const [k, v] of Object.entries(changes)) {
    if (v === undefined) params.delete(k);
    else params.set(k, v);
  }
  return `/orders?${params.toString()}`;
}

function Actions() {
  return (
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
  );
}

function RangeNav({ data }: { data: VariantData }) {
  const span = daysBetween(data.from, data.to).length;
  return (
    <div className="flex items-center gap-2 text-sm">
      <Button asChild variant="outline" size="sm">
        <Link href={href(data.query, { from: addDays(data.from, -span), to: addDays(data.to, -span), day: undefined, order: undefined })}>
          ← Earlier
        </Link>
      </Button>
      <span className="tabular-nums text-muted-foreground">
        {dayLabel(data.from)} – {dayLabel(data.to)}
      </span>
      <Button asChild variant="outline" size="sm">
        <Link href={href(data.query, { from: addDays(data.from, span), to: addDays(data.to, span), day: undefined, order: undefined })}>
          Later →
        </Link>
      </Button>
    </div>
  );
}

// ---------- B: Week board (one column per Delivery Date) ----------

export function VariantB({ data }: { data: VariantData }) {
  const days = daysBetween(data.from, data.to);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1>Orders this week</h1>
          <RangeNav data={data} />
        </div>
        <Actions />
      </div>
      <div className="grid auto-cols-[minmax(10.5rem,1fr)] grid-flow-col gap-2 overflow-x-auto pb-16">
        {days.map((day) => {
          const dayOrders = data.orders.filter((o) => o.deliveryDate === day);
          const byProduct = new Map<string, number>();
          for (const o of dayOrders) for (const l of o.lines) byProduct.set(l.productName, (byProduct.get(l.productName) ?? 0) + l.quantity);
          return (
            <section key={day} className="flex flex-col rounded-xl border bg-card">
              <header className="border-b px-3 py-2">
                <div className="font-semibold">{dayLabel(day)}</div>
                <div className="text-sm text-muted-foreground tabular-nums">
                  {dayOrders.length} Orders · {sum(dayOrders)} pieces
                </div>
              </header>
              {dayOrders.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">No deliveries</p>
              ) : (
                <>
                  <ul className="divide-y">
                    {dayOrders.map((o) => (
                      <li key={o.id}>
                        <details className="group px-3 py-2">
                          <summary className="flex cursor-pointer list-none items-start justify-between gap-2">
                            <span className="min-w-0">
                              <span className="block leading-tight">{o.customer.name}</span>
                              <span className="text-xs text-muted-foreground">{SOURCE_LABELS[o.source]}</span>
                            </span>
                            <span className="text-quantity tabular-nums">{sum([o])}</span>
                          </summary>
                          <ul className="mt-2 space-y-0.5 text-sm text-muted-foreground">
                            {o.lines.map((l) => (
                              <li key={l.productId} className="flex justify-between">
                                <span>{l.productName}</span>
                                <span className="tabular-nums">{l.quantity}</span>
                              </li>
                            ))}
                          </ul>
                          <Link href={`/orders/${o.id}`} className="mt-2 inline-block text-sm text-primary">
                            Open Order →
                          </Link>
                        </details>
                      </li>
                    ))}
                  </ul>
                  <details className="mt-auto border-t px-3 py-2 text-sm">
                    <summary className="cursor-pointer text-muted-foreground">Totals by Product</summary>
                    <ul className="mt-2 space-y-0.5">
                      {[...byProduct.entries()]
                        .sort((a, b) => a[0].localeCompare(b[0]))
                        .map(([name, qty]) => (
                          <li key={name} className="flex justify-between">
                            <span>{name}</span>
                            <span className="tabular-nums">{qty}</span>
                          </li>
                        ))}
                    </ul>
                  </details>
                </>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

// ---------- C: Day sheet (Customer × Product grid for one day) ----------

export function VariantC({ data }: { data: VariantData }) {
  const days = daysBetween(data.from, data.to);
  const selected = days.includes(data.query.day ?? "") ? data.query.day! : (days.find((d) => data.orders.some((o) => o.deliveryDate === d)) ?? days[0]);
  const dayOrders = data.orders.filter((o) => o.deliveryDate === selected).sort((a, b) => a.customer.name.localeCompare(b.customer.name));
  const products = [...new Set(dayOrders.flatMap((o) => o.lines.map((l) => l.productName)))].sort();
  const qty = (o: OrderDetail, p: string) => o.lines.find((l) => l.productName === p)?.quantity;
  const productTotal = (p: string) => dayOrders.reduce((n, o) => n + (qty(o, p) ?? 0), 0);

  return (
    <div className="space-y-4 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1>Day sheet</h1>
        <Actions />
      </div>
      <nav className="flex flex-wrap gap-2" aria-label="Delivery Date">
        {days.map((day) => {
          const n = sum(data.orders.filter((o) => o.deliveryDate === day));
          const active = day === selected;
          return (
            <Link
              key={day}
              href={href(data.query, { day })}
              className={`rounded-lg border px-3 py-2 text-left ${active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent"}`}
            >
              <div className="text-sm font-medium">{dayLabel(day)}</div>
              <div className={`text-xs tabular-nums ${active ? "" : "text-muted-foreground"}`}>{n ? `${n} pcs` : "—"}</div>
            </Link>
          );
        })}
      </nav>
      <RangeNav data={data} />

      <h2 className="tabular-nums">
        {dayLabel(selected, "long")} · {dayOrders.length} Customers · {sum(dayOrders)} pieces
      </h2>
      {dayOrders.length === 0 ? (
        <p className="text-muted-foreground">No Orders for this day.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-card">
              <tr>
                <th className="sticky left-0 bg-card px-3 py-2 text-left font-medium">Customer</th>
                {products.map((p) => (
                  <th key={p} className="px-2 py-2 text-right font-medium whitespace-nowrap">
                    {p}
                  </th>
                ))}
                <th className="px-3 py-2 text-right font-semibold">Total</th>
              </tr>
            </thead>
            <tbody>
              {dayOrders.map((o) => (
                <tr key={o.id} className="border-t hover:bg-accent/40">
                  <td className="sticky left-0 bg-background px-3 py-2 whitespace-nowrap">
                    <Link href={`/orders/${o.id}`} className="hover:text-primary">
                      {o.customer.name}
                    </Link>
                    <span className="ml-2 text-xs text-muted-foreground">{SOURCE_LABELS[o.source]}</span>
                  </td>
                  {products.map((p) => (
                    <td key={p} className="px-2 py-2 text-right text-quantity tabular-nums">
                      {qty(o, p) ?? <span className="text-muted-foreground">·</span>}
                    </td>
                  ))}
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{sum([o])}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-primary bg-card">
              <tr>
                <td className="sticky left-0 bg-card px-3 py-2 font-semibold">To make</td>
                {products.map((p) => (
                  <td key={p} className="px-2 py-2 text-right text-quantity font-semibold tabular-nums text-primary">
                    {productTotal(p)}
                  </td>
                ))}
                <td className="px-3 py-2 text-right font-semibold tabular-nums text-primary">{sum(dayOrders)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------- D: Inbox (list on the left, selected Order on the right) ----------

export function VariantD({ data }: { data: VariantData }) {
  const days = daysBetween(data.from, data.to).filter((d) => data.orders.some((o) => o.deliveryDate === d));
  const selected = data.orders.find((o) => o.id === data.query.order) ?? data.orders[0];
  const sameDay = selected ? data.orders.filter((o) => o.deliveryDate === selected.deliveryDate) : [];

  return (
    <div className="space-y-4 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1>Orders</h1>
          <RangeNav data={data} />
        </div>
        <Actions />
      </div>
      <div className="grid gap-4 md:grid-cols-[20rem_1fr]">
        <aside className="max-h-[70vh] overflow-y-auto rounded-xl border bg-card">
          {days.length === 0 && <p className="p-4 text-sm text-muted-foreground">No Orders in this range.</p>}
          {days.map((day) => (
            <div key={day}>
              <div className="sticky top-0 border-b bg-card px-3 py-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                {dayLabel(day)}
              </div>
              <ul>
                {data.orders
                  .filter((o) => o.deliveryDate === day)
                  .map((o) => {
                    const active = o.id === selected?.id;
                    return (
                      <li key={o.id}>
                        <Link
                          href={href(data.query, { order: o.id })}
                          scroll={false}
                          className={`flex items-center justify-between gap-2 border-l-2 px-3 py-2 ${active ? "border-primary bg-accent" : "border-transparent hover:bg-accent/50"}`}
                        >
                          <span className="truncate">{o.customer.name}</span>
                          <span className="flex items-center gap-2 text-sm text-muted-foreground">
                            {o.lastChangedVia === "manual" && <span title="Edited by hand">✎</span>}
                            <span className="tabular-nums text-foreground">{sum([o])}</span>
                          </span>
                        </Link>
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))}
        </aside>

        {selected && (
          <section className="space-y-4">
            <div className="rounded-xl border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2>{selected.customer.name}</h2>
                  <p className="text-muted-foreground">{dayLabel(selected.deliveryDate, "long")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">{SOURCE_LABELS[selected.source]}</Badge>
                  {selected.orderRef && <Badge variant="secondary">{selected.orderRef}</Badge>}
                  <Badge variant="secondary">{selected.lastChangedVia === "manual" ? "Edited by hand" : "From import"}</Badge>
                  <Button asChild size="sm">
                    <Link href={`/orders/${selected.id}/edit`}>Edit</Link>
                  </Button>
                </div>
              </div>
              <table className="mt-4 w-full text-sm">
                <tbody>
                  {selected.lines.map((l) => (
                    <tr key={l.productId} className="border-t">
                      <td className="py-2">
                        {l.productName}
                        {l.notes && <div className="text-xs text-muted-foreground">{l.notes}</div>}
                      </td>
                      <td className="py-2 text-right text-quantity tabular-nums">{l.quantity}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2">
                    <td className="py-2 font-semibold">Total</td>
                    <td className="py-2 text-right font-semibold tabular-nums">{sum([selected])}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="rounded-xl border p-4">
              <h3 className="mb-2 text-sm font-semibold text-muted-foreground">
                Everything due {dayLabel(selected.deliveryDate)} · {sameDay.length} Orders · {sum(sameDay)} pieces
              </h3>
              <div className="flex flex-wrap gap-2">
                {[...sameDay
                  .flatMap((o) => o.lines)
                  .reduce((m, l) => m.set(l.productName, (m.get(l.productName) ?? 0) + l.quantity), new Map<string, number>())
                  .entries()]
                  .sort((a, b) => b[1] - a[1])
                  .map(([name, q]) => (
                    <span key={name} className="rounded-md bg-secondary px-2 py-1 text-sm">
                      {name} <span className="font-semibold tabular-nums">{q}</span>
                    </span>
                  ))}
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

export const ORDER_VARIANTS = [
  { key: "A", name: "Current: totals + list" },
  { key: "B", name: "Week board" },
  { key: "C", name: "Day sheet" },
  { key: "D", name: "Inbox" },
];
