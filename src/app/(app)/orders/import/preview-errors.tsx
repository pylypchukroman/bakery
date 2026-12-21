import type { OrderSheetPreview } from "@/server/orders";

type Props = Pick<OrderSheetPreview, "fileErrors" | "rowErrors" | "orderErrors">;

/**
 * Every error in the previewed Order Sheet together: file errors, then row
 * errors grouped by Excel row, then Order errors grouped by Order.
 */
export function PreviewErrors({ fileErrors, rowErrors, orderErrors }: Props) {
  const total = fileErrors.length + rowErrors.length + orderErrors.length;
  if (!total) return null;
  const rows = [...Map.groupBy(rowErrors, (e) => e.row)].sort(([a], [b]) => a - b);
  const orders = [...Map.groupBy(orderErrors, (e) => `${e.customer} on ${e.deliveryDate}`)];

  return (
    <section role="alert" aria-labelledby="preview-errors">
      <h3 id="preview-errors">
        {total} {total === 1 ? "error" : "errors"}: nothing can be imported until every one is fixed
      </h3>
      {fileErrors.length > 0 && (
        <>
          <h4>File</h4>
          <ul>
            {fileErrors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </>
      )}
      {rows.length > 0 && (
        <>
          <h4>Rows ({rows.length})</h4>
          <ul>
            {rows.map(([row, errors]) => (
              <li key={row}>
                Row {row}
                <ul>
                  {errors.map((e, i) => (
                    <li key={i}>{e.message}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
      {orders.length > 0 && (
        <>
          <h4>Orders ({orders.length})</h4>
          <ul>
            {orders.map(([order, errors]) => (
              <li key={order}>
                {order}
                <ul>
                  {errors.map((e, i) => (
                    <li key={i}>
                      {e.message} (rows {e.rows.join(", ")})
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
