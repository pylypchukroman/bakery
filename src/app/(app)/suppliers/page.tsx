import { ActiveBadge } from "@/components/active-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ForbiddenError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { listSuppliers, type Supplier } from "@/server/purchasing";
import { WEEKDAY_LABELS } from "@/server/purchasing/values";
import { CreateSupplierForm, SupplierRow } from "./supplier-forms";

export default async function SuppliersPage() {
  const ctx = await requirePageContext();
  let suppliers: Supplier[];
  try {
    suppliers = await listSuppliers(ctx);
  } catch (error) {
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Suppliers.</p>;
    throw error;
  }
  const canEdit = ctx.role === "org_admin";

  return (
    <>
      <h1>Suppliers</h1>
      <p className="text-muted-foreground">
        The businesses the bakery buys Stock Items from, the weekdays they deliver and the last moment to order for a
        delivery, in the bakery&apos;s timezone.
      </p>
      {canEdit && <CreateSupplierForm />}
      {suppliers.length === 0 ? (
        <p className="text-muted-foreground">No Suppliers yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Delivers on</TableHead>
              <TableHead>Order deadline</TableHead>
              <TableHead>Status</TableHead>
              {canEdit && (
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {suppliers.map((supplier) =>
              canEdit ? (
                <SupplierRow key={supplier.id} supplier={supplier} />
              ) : (
                <TableRow key={supplier.id}>
                  <TableCell>{supplier.name}</TableCell>
                  <TableCell>
                    {supplier.deliveryWeekdays.length === 0 ? (
                      <span className="text-muted-foreground">No delivery days</span>
                    ) : (
                      supplier.deliveryWeekdays.map((d) => WEEKDAY_LABELS[d]).join(", ")
                    )}
                  </TableCell>
                  <TableCell>{deadline(supplier)}</TableCell>
                  <TableCell>
                    <ActiveBadge active={supplier.active} />
                  </TableCell>
                </TableRow>
              ),
            )}
          </TableBody>
        </Table>
      )}
    </>
  );
}

function deadline({ deadlineDaysBefore: days, deadlineTime }: Supplier): string {
  const when = days === 0 ? "the delivery day" : `${days} ${days === 1 ? "day" : "days"} before`;
  return `${when}, ${deadlineTime}`;
}
