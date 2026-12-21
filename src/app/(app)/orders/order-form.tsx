"use client";

import { useActionState } from "react";
import type { OrderSource } from "@/server/orders";
import { deleteOrderAction, saveOrderAction } from "./actions";
import { SOURCE_LABELS } from "./dates";

type Option = { id: string; name: string };

export type OrderFormProps = {
  customer: Option;
  deliveryDate: string;
  source: OrderSource;
  orderRef: string | null;
  lines: { productId: string; quantity: number; notes: string | null }[];
  /** Products that can be chosen (active ones, plus any already on the Order). */
  products: Option[];
};

const BLANK_ROWS = 5;

/** Enter or edit one Order. Customer and Delivery Date are fixed: they identify the Order. */
export function OrderForm({ customer, deliveryDate, source, orderRef, lines, products }: OrderFormProps) {
  const [error, action, pending] = useActionState(saveOrderAction, null);
  const rows = [...lines, ...Array.from({ length: BLANK_ROWS }, () => null)];
  return (
    <form action={action} style={{ display: "grid", gap: "0.75rem", maxWidth: "48rem" }}>
      <input type="hidden" name="customerId" value={customer.id} />
      <input type="hidden" name="deliveryDate" value={deliveryDate} />
      <p>
        <strong>{customer.name}</strong>, delivery on <strong>{deliveryDate}</strong>
      </p>
      <label>
        Source{" "}
        <select name="source" defaultValue={source} required>
          {Object.entries(SOURCE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Order Ref <input name="orderRef" defaultValue={orderRef ?? ""} />
      </label>
      <table>
        <thead>
          <tr>
            <th>Product</th>
            <th>Quantity</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((line, n) => (
            <tr key={n}>
              <td>
                <input type="hidden" name="row" value={n} />
                <select name={`productId.${n}`} defaultValue={line?.productId ?? ""} aria-label={`Product ${n + 1}`}>
                  <option value="">—</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <input
                  name={`quantity.${n}`}
                  type="number"
                  min={1}
                  step={1}
                  defaultValue={line?.quantity ?? ""}
                  aria-label={`Quantity ${n + 1}`}
                />
              </td>
              <td>
                <input name={`notes.${n}`} defaultValue={line?.notes ?? ""} aria-label={`Notes ${n + 1}`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div>
        <button type="submit" disabled={pending}>
          Save Order
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function DeleteOrderButton({ id }: { id: string }) {
  const [error, action, pending] = useActionState(deleteOrderAction, null);
  return (
    <form action={action} style={{ display: "inline" }}>
      <input type="hidden" name="id" value={id} />
      <button type="submit" disabled={pending}>
        Delete Order
      </button>
      {error && <span role="alert"> {error}</span>}
    </form>
  );
}
