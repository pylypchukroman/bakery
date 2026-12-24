import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActiveBadge } from "@/components/active-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { getDough, getDoughRecipe, listRecipeComponents } from "@/server/recipes";
import { DoughRecipeForm } from "./recipe-form";

/** A Dough's own page: its Recipe as entered. Org admins edit the yield and lines in one form. */
export default async function DoughPage({ params }: PageProps<"/doughs/[id]">) {
  const ctx = await requirePageContext();
  const { id } = await params;
  let dough, recipe;
  try {
    [dough, recipe] = await Promise.all([getDough(ctx, id), getDoughRecipe(ctx, id)]);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Doughs.</p>;
    throw error;
  }
  const canEdit = ctx.role === "org_admin";

  return (
    <>
      <p>
        <Link href="/doughs" className="inline-flex items-center gap-1">
          <ArrowLeftIcon aria-hidden className="size-4" />
          Doughs
        </Link>
      </p>
      <h1>{dough.name}</h1>
      <dl className="grid w-fit grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        <dt className="text-muted-foreground">Status</dt>
        <dd>
          <ActiveBadge active={dough.active} />
        </dd>
      </dl>
      <h2>Recipe</h2>
      {canEdit ? (
        <DoughRecipeForm
          doughId={dough.id}
          yieldKg={recipe.yieldKg}
          lines={recipe.lines}
          components={await listRecipeComponents(ctx, { forDoughId: dough.id })}
        />
      ) : (
        <>
          {recipe.lines.length === 0 ? (
            <p className="text-muted-foreground">No Recipe yet.</p>
          ) : (
            <Table className="w-fit">
              <TableHeader>
                <TableRow>
                  <TableHead>Component</TableHead>
                  <TableHead className="text-right">Quantity</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recipe.lines.map((line) => (
                  <TableRow key={`${line.componentKind}:${line.componentId}`}>
                    <TableCell>{line.name}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {line.quantity} {line.entryUnit}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <p>
            <span className="text-muted-foreground">Batch yields</span>{" "}
            <span className="tabular-nums">{recipe.yieldKg} kg</span>
          </p>
        </>
      )}
    </>
  );
}
