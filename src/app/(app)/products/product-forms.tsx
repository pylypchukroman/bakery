"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActiveBadge } from "@/components/active-badge";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TableCell, TableRow } from "@/components/ui/table";
import type { Product, ProductAlias } from "@/server/catalog";
import { createProductAction, removeProductAliasAction, renameProductAction, setProductActiveAction } from "./actions";

export function CreateProductForm() {
  const [error, action, pending] = useActionState(createProductAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <Label>
        New Product <Input name="name" required className="w-56" />
      </Label>
      <Button type="submit" disabled={pending}>
        Add
      </Button>
      {error && (
        <StatusText tone="error" role="alert" inline>
          {error}
        </StatusText>
      )}
    </form>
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
