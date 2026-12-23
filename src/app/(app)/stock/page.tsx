import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePageContext } from "@/server/page-context";
import { ActiveBadge } from "@/components/active-badge";
import { listStockItems, STOCK_ITEM_KIND_LABELS } from "@/server/stock";
import { CreateStockItemForm, StockItemRow } from "./stock-forms";

export default async function StockPage() {
  const ctx = await requirePageContext();
  const items = await listStockItems(ctx);
  const canEdit = ctx.role === "org_admin";

  return (
    <>
      <h1>Stock</h1>
      {canEdit && <CreateStockItemForm />}
      {items.length === 0 ? (
        <p className="text-muted-foreground">No Stock Items yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Kind</TableHead>
              <TableHead>Unit</TableHead>
              <TableHead>Status</TableHead>
              {canEdit && (
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) =>
              canEdit ? (
                <StockItemRow key={item.id} item={item} />
              ) : (
                <TableRow key={item.id}>
                  <TableCell>{item.name}</TableCell>
                  <TableCell>{STOCK_ITEM_KIND_LABELS[item.kind]}</TableCell>
                  <TableCell>{item.unit}</TableCell>
                  <TableCell>
                    <ActiveBadge active={item.active} />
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
