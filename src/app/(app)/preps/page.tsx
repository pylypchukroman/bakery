import Link from "next/link";
import { ActiveBadge } from "@/components/active-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ForbiddenError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { listPreps } from "@/server/recipes";
import { CreatePrepForm, PrepRow } from "./prep-forms";

export default async function PrepsPage() {
  const ctx = await requirePageContext();
  let preps;
  try {
    preps = await listPreps(ctx);
  } catch (error) {
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Preps.</p>;
    throw error;
  }
  const canEdit = ctx.role === "org_admin";

  return (
    <>
      <h1>Preps</h1>
      {canEdit && <CreatePrepForm />}
      {preps.length === 0 ? (
        <p className="text-muted-foreground">No Preps yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Batch yields</TableHead>
              <TableHead>Status</TableHead>
              {canEdit && (
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {preps.map((prep) =>
              canEdit ? (
                <PrepRow key={prep.id} prep={prep} />
              ) : (
                <TableRow key={prep.id}>
                  <TableCell>
                    <Link href={`/preps/${prep.id}`}>{prep.name}</Link>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {prep.yieldQuantity} {prep.yieldUnit}
                  </TableCell>
                  <TableCell>
                    <ActiveBadge active={prep.active} />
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
