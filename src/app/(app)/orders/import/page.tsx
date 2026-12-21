import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { listCustomers, listProducts } from "@/server/catalog";
import { listImports } from "@/server/orders";
import { requirePageContext } from "@/server/page-context";
import { ImportForm } from "./import-form";

export default async function ImportPage() {
  const ctx = await requirePageContext();
  if (ctx.role === "baker") return <p>You don&apos;t have access to Orders.</p>;
  const [imports, customers, products] = await Promise.all([listImports(ctx), listCustomers(ctx), listProducts(ctx)]);
  const active = (records: { id: string; name: string; active: boolean }[]) =>
    records.filter((r) => r.active).map(({ id, name }) => ({ id, name }));

  return (
    <>
      <h1>Import an Order Sheet</h1>
      <p className="max-w-3xl text-muted-foreground">
        Upload an <code>.xlsx</code> Order Sheet (one row per Product on an Order, up to 5 MB). You&apos;ll see what
        it will do before anything is saved. <Link href="/orders">Back to Orders</Link>
      </p>
      <ImportForm targets={{ customers: active(customers), products: active(products) }} />

      <section className="space-y-2">
        <h2>Import history</h2>
        {imports.length === 0 ? (
          <p className="text-muted-foreground">No imports yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>File</TableHead>
                <TableHead>By</TableHead>
                <TableHead className="text-right">Created</TableHead>
                <TableHead className="text-right">Replaced</TableHead>
                <TableHead className="text-right">Unchanged</TableHead>
                <TableHead>Delivery Dates</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {imports.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="tabular-nums">{b.importedAt.toLocaleString("en-AU")}</TableCell>
                  <TableCell>{b.fileName}</TableCell>
                  <TableCell>{b.uploadedBy?.name ?? "(removed user)"}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.created}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.replaced}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.unchanged}</TableCell>
                  <TableCell className="tabular-nums">
                    {b.dateRange ? `${b.dateRange.from} to ${b.dateRange.to}` : ""}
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
