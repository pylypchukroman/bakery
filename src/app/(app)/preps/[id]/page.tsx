import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActiveBadge } from "@/components/active-badge";
import { RecipeTable } from "@/components/recipe-table";
import { StageTable } from "@/components/stage-table";
import { StagesForm } from "@/components/stages-form";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { getPrepStages, listShifts } from "@/server/production";
import { formatYield, getPrep, getPrepRecipe, listRecipeComponents } from "@/server/recipes";
import { savePrepStagesAction } from "../actions";
import { PrepRecipeForm } from "./recipe-form";

/**
 * A Prep's own page: its Recipe as entered, and its stages for the Production Plan. Org admins
 * edit the yield and lines in one form, and the stages in another.
 */
export default async function PrepPage({ params }: PageProps<"/preps/[id]">) {
  const ctx = await requirePageContext();
  const { id } = await params;
  let prep, recipe, stages;
  try {
    [prep, recipe, stages] = await Promise.all([getPrep(ctx, id), getPrepRecipe(ctx, id), getPrepStages(ctx, id)]);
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
      <h2>Stages</h2>
      <p className="text-muted-foreground">
        Each stage counts back from the earliest stage of whatever uses this Prep: its days before that, in its Shift.
        Mix, Laminate and Other go on the mix sheet with the exact quantity every Product and Prep using it needs, and
        its Recipe scaled to that.
      </p>
      {canEdit ? (
        <StagesForm
          save={savePrepStagesAction}
          ownerId={prep.id}
          owner="Prep"
          daysBeforeOf="the earliest stage of what uses it"
          newType="mix"
          stages={stages}
          shifts={(await listShifts(ctx)).filter((s) => s.active).map((s) => ({ id: s.id, name: s.name }))}
        />
      ) : (
        <StageTable stages={stages} />
      )}
    </>
  );
}
