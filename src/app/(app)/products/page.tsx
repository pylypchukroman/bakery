import { listProducts } from "@/server/catalog";
import { ForbiddenError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { CreateProductForm, ProductRow } from "./product-forms";

export default async function ProductsPage() {
  const ctx = await requirePageContext();
  let products;
  try {
    products = await listProducts(ctx);
  } catch (error) {
    if (error instanceof ForbiddenError) return <p>You don&apos;t have access to Products.</p>;
    throw error;
  }
  const canEdit = ctx.role === "org_admin";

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
              {canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {products.map((product) =>
              canEdit ? (
                <ProductRow key={product.id} product={product} />
              ) : (
                <tr key={product.id}>
                  <td>{product.name}</td>
                  <td>{product.active ? "Active" : "Inactive"}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      )}
    </>
  );
}
