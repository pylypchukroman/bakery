"use client";

import { useActionState } from "react";
import type { Product, ProductAlias } from "@/server/catalog";
import { createProductAction, removeProductAliasAction, renameProductAction, setProductActiveAction } from "./actions";

export function CreateProductForm() {
  const [error, action, pending] = useActionState(createProductAction, null);
  return (
    <form action={action} style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
      <label>
        New Product <input name="name" required />
      </label>
      <button type="submit" disabled={pending}>
        Add
      </button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

export function ProductRow({ product, aliases }: { product: Product; aliases: ProductAlias[] }) {
  const [renameError, rename, renaming] = useActionState(renameProductAction, null);
  const [toggleError, toggle, toggling] = useActionState(setProductActiveAction, null);
  const error = renameError ?? toggleError;
  return (
    <tr>
      <td>
        <form action={rename} style={{ display: "flex", gap: "0.5rem" }}>
          <input type="hidden" name="id" value={product.id} />
          <input name="name" defaultValue={product.name} aria-label={`Name of ${product.name}`} required />
          <button type="submit" disabled={renaming}>
            Rename
          </button>
        </form>
        {error && <p role="alert">{error}</p>}
      </td>
      <td>{product.active ? "Active" : "Inactive"}</td>
      <td>
        <AliasList aliases={aliases} canRemove />
      </td>
      <td>
        <form action={toggle}>
          <input type="hidden" name="id" value={product.id} />
          <input type="hidden" name="active" value={String(!product.active)} />
          <button type="submit" disabled={toggling}>
            {product.active ? "Deactivate" : "Reactivate"}
          </button>
        </form>
      </td>
    </tr>
  );
}

/** Names from Order Sheets matched to a Product. An org_admin can remove a wrong match. */
export function AliasList({ aliases, canRemove }: { aliases: ProductAlias[]; canRemove: boolean }) {
  if (aliases.length === 0) return null;
  return (
    <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
      {aliases.map((alias) => (
        <li key={alias.id}>{canRemove ? <RemoveAliasForm alias={alias} /> : alias.name}</li>
      ))}
    </ul>
  );
}

function RemoveAliasForm({ alias }: { alias: ProductAlias }) {
  const [error, action, pending] = useActionState(removeProductAliasAction, null);
  return (
    <form action={action} style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
      <input type="hidden" name="aliasId" value={alias.id} />
      {alias.name}
      <button type="submit" disabled={pending} aria-label={`Remove the name "${alias.name}"`}>
        Remove
      </button>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}
