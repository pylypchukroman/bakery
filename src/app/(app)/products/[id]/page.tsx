import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActiveBadge } from "@/components/active-badge";
import { RecipeTable } from "@/components/recipe-table";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getProduct } from "@/server/catalog";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { getProductionSettings, getProductStages, listShifts, STAGE_TYPE_NAMES, type Stage } from "@/server/production";
import { getProductRecipe, listRecipeComponents } from "@/server/recipes";
import { ProductionSettingsForm } from "./production-settings-form";
import { ProductRecipeForm } from "./recipe-form";
import { ProductStagesForm } from "./stages-form";

/**
 * A Product's own page: the Recipe for one unit, as entered, and how the Production Plan makes it
 * (stages, Production Buffer, pieces per tray). Org admins edit the Recipe and the stages each in one form.
 */
export default async function ProductPage({ params }: PageProps<"/products/[id]">) {
  const ctx = await requirePageContext();
  const { id } = await params;
  let product, recipe, stages, settings;
  try {
    [product, recipe, stages, settings] = await Promise.all([
      getProduct(ctx, id),
      getProductRecipe(ctx, id),
      getProductStages(ctx, id),
      getProductionSettings(ctx, id),
    ]);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Products.</p>;
    throw error;
  }
  const canEdit = ctx.role === "org_admin";

  return (
    <>
      <p>
        <Link href="/products" className="inline-flex items-center gap-1">
          <ArrowLeftIcon aria-hidden className="size-4" />
          Products
        </Link>
      </p>
      <h1>{product.name}</h1>
      <dl className="grid w-fit grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        <dt className="text-muted-foreground">Status</dt>
        <dd>
          <ActiveBadge active={product.active} />
        </dd>
        {!canEdit && (
          <>
            <dt className="text-muted-foreground">Production Buffer</dt>
            <dd className="tabular-nums">{settings.productionBufferPercent}%</dd>
            <dt className="text-muted-foreground">Pieces per tray</dt>
            <dd className="tabular-nums">{settings.piecesPerTray ?? "Not set"}</dd>
          </>
        )}
      </dl>
      <h2>Recipe for one unit</h2>
      {canEdit ? (
        <ProductRecipeForm
          productId={product.id}
          lines={recipe.lines}
          components={await listRecipeComponents(ctx)}
        />
      ) : (
        <RecipeTable lines={recipe.lines} />
      )}
      <h2>Stages</h2>
      <p className="text-muted-foreground">
        Each stage lands on the Production Plan on its Delivery Date minus its days before, in its Shift: Mix and
        Laminate on the mix sheet, Shape and Proof on the shape sheet, Bake, Finish and Other on the bake sheet. The
        plan makes Demand plus the Production Buffer, rounded up to whole pieces.
      </p>
      {canEdit ? (
        <>
          <ProductionSettingsForm productId={product.id} {...settings} />
          <ProductStagesForm
            productId={product.id}
            stages={stages}
            shifts={(await listShifts(ctx)).filter((s) => s.active).map((s) => ({ id: s.id, name: s.name }))}
          />
        </>
      ) : (
        <StageTable stages={stages} />
      )}
    </>
  );
}

function StageTable({ stages }: { stages: Stage[] }) {
  if (stages.length === 0) return <p className="text-muted-foreground">No stages yet.</p>;
  return (
    <Table className="w-fit">
      <TableHeader>
        <TableRow>
          <TableHead>Stage</TableHead>
          <TableHead>Days before</TableHead>
          <TableHead>Shift</TableHead>
          <TableHead>Note</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {stages.map((s, i) => (
          <TableRow key={i}>
            <TableCell>{STAGE_TYPE_NAMES[s.type]}</TableCell>
            <TableCell className="tabular-nums">{s.daysBefore}</TableCell>
            <TableCell>{s.shiftName}</TableCell>
            <TableCell>{s.note}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
