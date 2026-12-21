import Link from "next/link";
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
      <p>
        Upload an <code>.xlsx</code> Order Sheet (one row per Product on an Order, up to 5 MB). You&apos;ll see what
        it will do before anything is saved. <Link href="/orders">Back to Orders</Link>
      </p>
      <ImportForm targets={{ customers: active(customers), products: active(products) }} />

      <h2>Import history</h2>
      {imports.length === 0 ? (
        <p>No imports yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>File</th>
              <th>By</th>
              <th>Created</th>
              <th>Replaced</th>
              <th>Unchanged</th>
              <th>Delivery Dates</th>
            </tr>
          </thead>
          <tbody>
            {imports.map((b) => (
              <tr key={b.id}>
                <td>{b.importedAt.toLocaleString("en-AU")}</td>
                <td>{b.fileName}</td>
                <td>{b.uploadedBy?.name ?? "(removed user)"}</td>
                <td style={{ textAlign: "right" }}>{b.created}</td>
                <td style={{ textAlign: "right" }}>{b.replaced}</td>
                <td style={{ textAlign: "right" }}>{b.unchanged}</td>
                <td>{b.dateRange ? `${b.dateRange.from} to ${b.dateRange.to}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
