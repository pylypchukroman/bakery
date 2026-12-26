import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActiveBadge } from "@/components/active-badge";
import { RecipeTable } from "@/components/recipe-table";
import { getProduct } from "@/server/catalog";
import { ForbiddenError, NotFoundError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { getProductRecipe, listRecipeComponents } from "@/server/recipes";
import { ProductRecipeForm } from "./recipe-form";

/** A Product's own page: the Recipe for one unit, as entered. Org admins edit its lines in one form. */
export default async function ProductPage({ params }: PageProps<"/products/[id]">) {
  const ctx = await requirePageContext();
  const { id } = await params;
  let product, recipe;
  try {
    [product, recipe] = await Promise.all([getProduct(ctx, id), getProductRecipe(ctx, id)]);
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
    </>
  );
}
