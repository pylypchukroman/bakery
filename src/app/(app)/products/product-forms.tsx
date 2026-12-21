"use client";

import { useActionState } from "react";
import type { Product } from "@/server/catalog";
import { createProductAction, renameProductAction, setProductActiveAction } from "./actions";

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

export function ProductRow({ product }: { product: Product }) {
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
