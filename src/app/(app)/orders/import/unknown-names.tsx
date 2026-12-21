"use client";

import { useState, useTransition } from "react";
import type { OrderSheetPreview, UnknownName } from "@/server/orders";
import { matchNameAction, type MatchResult } from "./actions";

/** Active catalog records an unknown name can be matched to. */
export type MatchTargets = { customers: { id: string; name: string }[]; products: { id: string; name: string }[] };

/**
 * The preview's unknown Customer and Product names, each with a way to match it
 * once: to an existing record, or (Customers only) as a new Customer.
 * `onMatched` previews the sheet again.
 */
export function UnknownNames({
  preview,
  targets,
  onMatched,
}: {
  preview: OrderSheetPreview;
  targets: MatchTargets;
  onMatched: () => void;
}) {
  if (preview.unknownCustomers.length === 0 && preview.unknownProducts.length === 0) return null;
  return (
    <div role="alert">
      <p>
        These names don&apos;t match any Customer or Product. Match each one once; the match is remembered for every
        later import. The import stays blocked until all are matched.
      </p>
      <ul>
        {preview.unknownCustomers.map((n) => (
          <MatchRow key={`c:${n.name}`} kind="customer" unknown={n} targets={targets.customers} onMatched={onMatched} />
        ))}
        {preview.unknownProducts.map((n) => (
          <MatchRow key={`p:${n.name}`} kind="product" unknown={n} targets={targets.products} onMatched={onMatched} />
        ))}
      </ul>
    </div>
  );
}

function MatchRow({
  kind,
  unknown,
  targets,
  onMatched,
}: {
  kind: "customer" | "product";
  unknown: UnknownName;
  targets: { id: string; name: string }[];
  onMatched: () => void;
}) {
  const [targetId, setTargetId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const label = kind === "customer" ? "Customer" : "Product";

  const run = (action: () => Promise<MatchResult>) => {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if ("error" in result) setError(result.error);
      else onMatched();
    });
  };
  const match = () =>
    run(() =>
      kind === "customer"
        ? matchNameAction({ kind: "customer", name: unknown.name, customerId: targetId })
        : matchNameAction({ kind: "product", name: unknown.name, productId: targetId }),
    );

  return (
    <li>
      {label} &quot;{unknown.name}&quot; ({unknown.rowCount} {unknown.rowCount === 1 ? "row" : "rows"}){" "}
      <select
        value={targetId}
        onChange={(e) => setTargetId(e.target.value)}
        aria-label={`${label} for "${unknown.name}"`}
        disabled={pending}
      >
        <option value="">Choose a {label}…</option>
        {targets.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>{" "}
      <button type="button" disabled={!targetId || pending} onClick={match}>
        Match
      </button>
      {kind === "customer" && (
        <>
          {" "}
          or{" "}
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => matchNameAction({ kind: "newCustomer", name: unknown.name }))}
          >
            Add as a new Customer
          </button>
        </>
      )}
      {error && <span role="alert"> {error}</span>}
    </li>
  );
}
