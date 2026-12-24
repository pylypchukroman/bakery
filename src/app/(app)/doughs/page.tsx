import Link from "next/link";
import { ActiveBadge } from "@/components/active-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ForbiddenError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { listDoughs } from "@/server/recipes";
import { CreateDoughForm, DoughRow } from "./dough-forms";

export default async function DoughsPage() {
  const ctx = await requirePageContext();
  let doughs;
  try {
    doughs = await listDoughs(ctx);
  } catch (error) {
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Doughs.</p>;
    throw error;
  }
  const canEdit = ctx.role === "org_admin";

  return (
    <>
      <h1>Doughs</h1>
      {canEdit && <CreateDoughForm />}
      {doughs.length === 0 ? (
        <p className="text-muted-foreground">No Doughs yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Batch yields (kg)</TableHead>
              <TableHead>Status</TableHead>
              {canEdit && (
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {doughs.map((dough) =>
              canEdit ? (
                <DoughRow key={dough.id} dough={dough} />
              ) : (
                <TableRow key={dough.id}>
                  <TableCell>
                    <Link href={`/doughs/${dough.id}`}>{dough.name}</Link>
                  </TableCell>
                  <TableCell className="tabular-nums">{dough.yieldKg}</TableCell>
                  <TableCell>
                    <ActiveBadge active={dough.active} />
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
