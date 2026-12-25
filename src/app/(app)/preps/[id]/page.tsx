import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActiveBadge } from "@/components/active-badge";
import { RecipeTable } from "@/components/recipe-table";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { formatYield, getPrep, getPrepRecipe, listRecipeComponents } from "@/server/recipes";
import { PrepRecipeForm } from "./recipe-form";

/** A Prep's own page: its Recipe as entered. Org admins edit the yield and lines in one form. */
export default async function PrepPage({ params }: PageProps<"/preps/[id]">) {
  const ctx = await requirePageContext();
  const { id } = await params;
  let prep, recipe;
  try {
    [prep, recipe] = await Promise.all([getPrep(ctx, id), getPrepRecipe(ctx, id)]);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Preps.</p>;
    throw error;
  }
  const canEdit = ctx.role === "org_admin";

  return (
    <>
      <p>
        <Link href="/preps" className="inline-flex items-center gap-1">
          <ArrowLeftIcon aria-hidden className="size-4" />
          Preps
        </Link>
      </p>
      <h1>{prep.name}</h1>
      <dl className="grid w-fit grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        <dt className="text-muted-foreground">Yield unit</dt>
        <dd>{prep.yieldUnit}</dd>
        <dt className="text-muted-foreground">Status</dt>
        <dd>
          <ActiveBadge active={prep.active} />
        </dd>
      </dl>
      <h2>Recipe</h2>
      {canEdit ? (
        <PrepRecipeForm
          prepId={prep.id}
          yieldQuantity={recipe.yieldQuantity}
          yieldUnit={prep.yieldUnit}
          lines={recipe.lines}
          components={await listRecipeComponents(ctx, { forPrepId: prep.id })}
        />
      ) : (
        <>
          <RecipeTable lines={recipe.lines} />
          <p>
            <span className="text-muted-foreground">Batch yields</span>{" "}
            <span className="tabular-nums">{formatYield(recipe.yieldQuantity, prep.yieldUnit)}</span>
          </p>
        </>
      )}
    </>
  );
}
