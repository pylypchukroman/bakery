import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { listProductAliases, listProducts, type ProductAlias } from "@/server/catalog";
import { ForbiddenError } from "@/server/errors";
import { requirePageContext } from "@/server/page-context";
import { listRecipeComponents } from "@/server/recipes";
import { ActiveBadge } from "@/components/active-badge";
import { AliasList, NewProductDialog, ProductRow } from "./product-forms";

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
      {canEdit && <NewProductDialog components={await listRecipeComponents(ctx)} />}
      {products.length === 0 ? (
        <p className="text-muted-foreground">No Products yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Also matched as</TableHead>
              {canEdit && (
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {products.map((product) =>
              canEdit ? (
                <ProductRow key={product.id} product={product} aliases={aliasesOf.get(product.id) ?? []} />
              ) : (
                <TableRow key={product.id}>
                  <TableCell>
                    <Link href={`/products/${product.id}`}>{product.name}</Link>
                  </TableCell>
                  <TableCell>
                    <ActiveBadge active={product.active} />
                  </TableCell>
                  <TableCell>
                    <AliasList aliases={aliasesOf.get(product.id) ?? []} canRemove={false} />
                  </TableCell>
                </TableRow>
              ),
            )}
          </TableBody>
        </Table>
      )}
    </>
  );
}

