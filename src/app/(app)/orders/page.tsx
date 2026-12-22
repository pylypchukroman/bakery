import { FileUpIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { Field } from "@/components/field";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { listCustomers } from "@/server/catalog";
import { ForbiddenError, ValidationError } from "@/server/errors";
import { getOrganization } from "@/server/organizations";
import { getOrder, listOrders, orderedTotals } from "@/server/orders";
import { PrototypeSwitcher } from "@/components/prototype-switcher";
import { ORDER_VARIANTS, VariantB, VariantC, VariantD } from "./prototype-variants";
import { requirePageContext } from "@/server/page-context";
import { addDays, param, SOURCE_LABELS, todayIn } from "./dates";

export default async function OrdersPage({ searchParams }: PageProps<"/orders">) {
  const ctx = await requirePageContext();
  if (ctx.role === "baker") return <p>You don&apos;t have access to Orders.</p>;

  const query = await searchParams;
  const today = todayIn((await getOrganization(ctx)).timezone);
  const from = param(query.from) ?? today;
  const to = param(query.to) ?? addDays(from, 6);
  const customerId = param(query.customerId);

  let orders, totals;
  try {
    [orders, totals] = await Promise.all([
      listOrders(ctx, { from, to, customerId }),
      orderedTotals(ctx, { from, to }),
    ]);
  } catch (error) {
    if (error instanceof ValidationError)
      return (
        <StatusText tone="error" role="alert">
          {error.message}
        </StatusText>
      );
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Orders.</p>;
    throw error;
  }
  const customers = await listCustomers(ctx);

  const dates = [...new Set(totals.map((t) => t.deliveryDate))];
  const products = [...new Map(totals.map((t) => [t.productId, t.productName])).entries()].sort((a, b) =>
    a[1].localeCompare(b[1]),
  );
  const quantity = new Map(totals.map((t) => [`${t.deliveryDate}|${t.productId}`, t.quantity]));

  // PROTOTYPE: ?variant= switches between layouts (prototype/orders-layout branch only).
  const variant = ORDER_VARIANTS.some((v) => v.key === param(query.variant)) ? param(query.variant)! : "A";
  const switcher = <PrototypeSwitcher variants={ORDER_VARIANTS} current={variant} />;
  if (variant !== "A") {
    const details = await Promise.all(orders.map((o) => getOrder(ctx, o.id)));
    const flatQuery = Object.fromEntries(
      Object.entries(query).filter((e): e is [string, string] => typeof e[1] === "string"),
    );
    const data = { from, to, orders: details, query: flatQuery };
    return (
      <>
        {variant === "B" && <VariantB data={data} />}
        {variant === "C" && <VariantC data={data} />}
        {variant === "D" && <VariantD data={data} />}
        {switcher}
      </>
    );
  }

  return (
    <>
      {switcher}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1>Orders</h1>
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
              Import an Order Sheet
            </Link>
          </Button>
        </div>
      </div>

      <form className="flex flex-wrap items-end gap-3">
        <Field label="From">
          <Input type="date" name="from" defaultValue={from} required className="w-auto" />
        </Field>
        <Field label="To">
          <Input type="date" name="to" defaultValue={to} required className="w-auto" />
        </Field>
        <Field label="Customer">
          <NativeSelect name="customerId" defaultValue={customerId ?? ""}>
            <NativeSelectOption value="">All Customers</NativeSelectOption>
            {customers.map((c) => (
              <NativeSelectOption key={c.id} value={c.id}>
                {c.name}
                {!c.active && " (inactive)"}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Button type="submit" variant="secondary">
          Show
        </Button>
      </form>

      <section className="space-y-2">
        <h2>Ordered totals</h2>
        <p className="text-muted-foreground">Quantity per Product per Delivery Date, across all Customers and Sources.</p>
        {totals.length === 0 ? (
          <p className="text-muted-foreground">No Orders in this range.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Product</TableHead>
                {dates.map((d) => (
                  <TableHead key={d} className="text-right tabular-nums">
                    {d}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {products.map(([id, name]) => (
                <TableRow key={id}>
                  <TableCell>{name}</TableCell>
                  {dates.map((d) => (
                    <TableCell key={d} className="text-right text-quantity tabular-nums">
                      {quantity.get(`${d}|${id}`) ?? ""}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section className="space-y-2">
        <h2>Orders</h2>
        {orders.length === 0 ? (
          <p className="text-muted-foreground">No Orders in this range.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Delivery Date</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Order Ref</TableHead>
                <TableHead className="text-right">Lines</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Last changed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((o) => (
                <TableRow key={o.id}>
                  <TableCell className="tabular-nums">
                    <Link href={`/orders/${o.id}`}>{o.deliveryDate}</Link>
                  </TableCell>
                  <TableCell>{o.customer.name}</TableCell>
                  <TableCell>{SOURCE_LABELS[o.source]}</TableCell>
                  <TableCell>{o.orderRef}</TableCell>
                  <TableCell className="text-right text-quantity tabular-nums">{o.lineCount}</TableCell>
                  <TableCell className="text-right text-quantity tabular-nums">{o.totalQuantity}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {o.lastChangedVia === "manual" ? "by hand" : "by import"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
    </>
  );
}
