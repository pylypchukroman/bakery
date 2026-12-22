import { StatusPanel } from "@/components/status";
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
    <StatusPanel
      tone="error"
      role="alert"
      titleId="preview-errors"
      title={
        <>
          {total} {total === 1 ? "error" : "errors"}: nothing can be imported until every one is fixed
        </>
      }
    >
      {fileErrors.length > 0 && (
        <>
          <h4>File</h4>
          <ul className="list-disc pl-6">
            {fileErrors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </>
      )}
      {rows.length > 0 && (
        <>
          <h4>Rows ({rows.length})</h4>
          <ul className="grid gap-1 pl-1">
            {rows.map(([row, errors]) => (
              <li key={row}>
                <span className="font-medium">Row {row}</span>
                <ul className="list-disc pl-6">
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
          <ul className="grid gap-1 pl-1">
            {orders.map(([order, errors]) => (
              <li key={order}>
                <span className="font-medium">{order}</span>
                <ul className="list-disc pl-6">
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
    </StatusPanel>
  );
}
