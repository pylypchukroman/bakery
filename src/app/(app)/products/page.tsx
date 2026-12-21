import { listProductAliases, listProducts, type ProductAlias } from "@/server/catalog";
import { ForbiddenError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { AliasList, CreateProductForm, ProductRow } from "./product-forms";

export default async function ProductsPage() {
  const ctx = await requirePageContext();
  let products, aliases: ProductAlias[];
  try {
    [products, aliases] = await Promise.all([listProducts(ctx), listProductAliases(ctx)]);
  } catch (error) {
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Products.</p>;
    throw error;
  }
  const canEdit = ctx.role === "org_admin";
  const aliasesOf = Map.groupBy(aliases, (a) => a.productId);

  return (
    <>
      <h1>Products</h1>
      {canEdit && <CreateProductForm />}
      {products.length === 0 ? (
        <p>No Products yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Status</th>
              <th>Also matched as</th>
              {canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {products.map((product) =>
              canEdit ? (
                <ProductRow key={product.id} product={product} aliases={aliasesOf.get(product.id) ?? []} />
              ) : (
                <tr key={product.id}>
                  <td>{product.name}</td>
                  <td>{product.active ? "Active" : "Inactive"}</td>
                  <td>
                    <AliasList aliases={aliasesOf.get(product.id) ?? []} canRemove={false} />
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}
    </>
  );
}
