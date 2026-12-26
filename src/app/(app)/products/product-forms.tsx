"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActiveBadge } from "@/components/active-badge";
import { CreateWithRecipeDialog, MissingComponentLink } from "@/components/create-with-recipe-dialog";
import { Field } from "@/components/field";
import { RecipeLinesField } from "@/components/recipe-lines-field";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TableCell, TableRow } from "@/components/ui/table";
import type { Product, ProductAlias } from "@/server/catalog";
import type { RecipeComponent } from "@/server/recipes/values";
import { createProductWithRecipeAction, removeProductAliasAction, renameProductAction, setProductActiveAction } from "./actions";

/** New Product: a pop-up taking the Product's name with its Recipe for one unit, saved together. */
export function NewProductDialog({ components }: { components: RecipeComponent[] }) {
  return (
    <CreateWithRecipeDialog
      label="New Product"
      title="New Product"
      description="What goes into one unit of the Product."
      action={createProductWithRecipeAction}
    >
      <Field label="Name">
        <Input name="name" required className="w-56" />
      </Field>
      <h3>Recipe for one unit</h3>
      <div className="flex flex-col items-start gap-2">
        <RecipeLinesField lines={[]} components={components} />
      </div>
      <MissingComponentLink />
    </CreateWithRecipeDialog>
  );
}

export function ProductRow({ product, aliases }: { product: Product; aliases: ProductAlias[] }) {
  const [renameError, rename, renaming] = useActionState(renameProductAction, null);
  const [toggleError, toggle, toggling] = useActionState(setProductActiveAction, null);
  const error = renameError ?? toggleError;
  return (
    <TableRow>
      <TableCell>
        <form action={rename} className="flex gap-2">
          <input type="hidden" name="id" value={product.id} />
          <Input
            name="name"
            defaultValue={product.name}
            aria-label={`Name of ${product.name}`}
            required
            className="w-56"
          />
          <Button type="submit" variant="outline" disabled={renaming}>
            Rename
          </Button>
        </form>
        {error && (
          <StatusText tone="error" role="alert" className="mt-1">
            {error}
          </StatusText>
        )}
      </TableCell>
      <TableCell>
        <ActiveBadge active={product.active} />
      </TableCell>
      <TableCell>
        <AliasList aliases={aliases} canRemove />
      </TableCell>
      <TableCell>
        <div className="flex gap-2">
          <Button asChild variant="outline">
            <Link href={`/products/${product.id}`} aria-label={`Recipe of ${product.name}`}>
              Recipe
            </Link>
          </Button>
          <form action={toggle}>
            <input type="hidden" name="id" value={product.id} />
            <input type="hidden" name="active" value={String(!product.active)} />
            <Button type="submit" variant="outline" disabled={toggling}>
              {product.active ? "Deactivate" : "Reactivate"}
            </Button>
          </form>
        </div>
      </TableCell>
    </TableRow>
  );
}

/** Names from Order Sheets matched to a Product. An org_admin can remove a wrong match. */
export function AliasList({ aliases, canRemove }: { aliases: ProductAlias[]; canRemove: boolean }) {
  if (aliases.length === 0) return null;
  return (
    <ul className="grid gap-1">
      {aliases.map((alias) => (
        <li key={alias.id}>{canRemove ? <RemoveAliasForm alias={alias} /> : alias.name}</li>
      ))}
    </ul>
  );
}

function RemoveAliasForm({ alias }: { alias: ProductAlias }) {
  const [error, action, pending] = useActionState(removeProductAliasAction, null);
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="aliasId" value={alias.id} />
      {alias.name}
      <Button
        type="submit"
        variant="ghost"
        size="sm"
        disabled={pending}
        aria-label={`Remove the name "${alias.name}"`}
      >
        Remove
      </Button>
      {error && (
        <StatusText tone="error" role="alert" inline>
          {error}
        </StatusText>
      )}
    </form>
  );
}
