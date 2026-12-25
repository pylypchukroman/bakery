import Link from "next/link";
import { ActiveBadge } from "@/components/active-badge";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ForbiddenError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { listPreps, PREP_TYPE_NAMES, PREP_TYPES, type PrepType } from "@/server/recipes";
import { CreatePrepForm, PrepRow } from "./prep-forms";

export default async function PrepsPage({ searchParams }: PageProps<"/preps">) {
  const ctx = await requirePageContext();
  const { type } = await searchParams;
  const shownType = PREP_TYPES.find((t) => t === type);
  let preps;
  try {
    preps = await listPreps(ctx);
  } catch (error) {
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Preps.</p>;
    throw error;
  }
  const canEdit = ctx.role === "org_admin";
  const shown = shownType ? preps.filter((prep) => prep.type === shownType) : preps;

  return (
    <>
      <h1>Preps</h1>
      {canEdit && <CreatePrepForm />}
      {preps.length > 0 && <TypeFilter type={shownType} />}
      {preps.length === 0 ? (
        <p className="text-muted-foreground">No Preps yet.</p>
      ) : shownType && shown.length === 0 ? (
        <p className="text-muted-foreground">No Preps of type {PREP_TYPE_NAMES[shownType]}.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Type</TableHead>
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
            {shown.map((prep) =>
              canEdit ? (
                <PrepRow key={prep.id} prep={prep} />
              ) : (
                <TableRow key={prep.id}>
                  <TableCell>
                    <Link href={`/preps/${prep.id}`}>{prep.name}</Link>
                  </TableCell>
                  <TableCell>{PREP_TYPE_NAMES[prep.type]}</TableCell>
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

function TypeFilter({ type }: { type: PrepType | undefined }) {
  return (
    <form action="/preps" className="flex flex-wrap items-end gap-2">
      <NativeSelect name="type" defaultValue={type ?? ""} aria-label="Type">
        <NativeSelectOption value="">All types</NativeSelectOption>
        {PREP_TYPES.map((t) => (
          <NativeSelectOption key={t} value={t}>
            {PREP_TYPE_NAMES[t]}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <Button type="submit" variant="secondary">
        Show
      </Button>
    </form>
  );
}
