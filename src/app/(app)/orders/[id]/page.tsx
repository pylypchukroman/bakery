import { ArrowLeftIcon, PencilIcon } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { notFound } from "next/navigation";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { getOrganization } from "@/server/organizations";
import { getOrder } from "@/server/orders";
import { requirePageContext } from "@/server/page-context";
import { SOURCE_LABELS } from "../dates";
import { DeleteOrderButton } from "../order-form";

export default async function OrderPage({ params }: PageProps<"/orders/[id]">) {
  const ctx = await requirePageContext();
  const { id } = await params;
  let order;
  try {
    order = await getOrder(ctx, id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Orders.</p>;
    throw error;
  }
  const { timezone } = await getOrganization(ctx);
  const at = new Intl.DateTimeFormat("en-AU", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" });

  return (
    <>
      <p>
        <Link href={`/orders?from=${order.deliveryDate}&to=${order.deliveryDate}&order=${order.id}`} className="inline-flex items-center gap-1">
          <ArrowLeftIcon aria-hidden className="size-4" />
          Orders
        </Link>
      </p>
      <h1>
        {order.customer.name}, <span className="tabular-nums">{order.deliveryDate}</span>
      </h1>
      <dl className="grid w-fit grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        <dt className="text-muted-foreground">Source</dt>
        <dd>{SOURCE_LABELS[order.source]}</dd>
        <dt className="text-muted-foreground">Order Ref</dt>
        <dd>{order.orderRef ?? "—"}</dd>
      </dl>
      <Table className="max-w-3xl">
        <TableHeader>
          <TableRow>
            <TableHead>Product</TableHead>
            <TableHead className="text-right">Quantity</TableHead>
            <TableHead>Notes</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {order.lines.map((line) => (
            <TableRow key={line.productId}>
              <TableCell>{line.productName}</TableCell>
              <TableCell className="text-right text-quantity tabular-nums">{line.quantity}</TableCell>
              <TableCell>{line.notes}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="flex flex-wrap items-start gap-2">
        <Button asChild>
          <Link href={`/orders/${order.id}/edit`}>
            <PencilIcon aria-hidden />
            Edit
          </Link>
        </Button>
        <DeleteOrderButton id={order.id} />
      </div>

      <Card className="max-w-3xl">
        <CardHeader>
          <h2>History</h2>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-1 text-sm">
            {order.history.map((change, i) => (
              <li key={i}>
                <span className="text-muted-foreground tabular-nums">{at.format(change.at)}:</span> {change.action}{" "}
                {change.via === "manual" ? "by hand" : "by import"}
                {change.user && ` by ${change.user.name}`}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
