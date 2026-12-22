"use client";

import { useState, useTransition } from "react";
import { StatusPanel, StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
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
    <StatusPanel tone="warning" role="alert" title="Unknown names">
      <p>
        These names don&apos;t match any Customer or Product. Match each one once; the match is remembered for every
        later import. The import stays blocked until all are matched.
      </p>
      <ul className="divide-y divide-warning/30">
        {preview.unknownCustomers.map((n) => (
          <MatchRow key={`c:${n.name}`} kind="customer" unknown={n} targets={targets.customers} onMatched={onMatched} />
        ))}
        {preview.unknownProducts.map((n) => (
          <MatchRow key={`p:${n.name}`} kind="product" unknown={n} targets={targets.products} onMatched={onMatched} />
        ))}
      </ul>
    </StatusPanel>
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
    <li className="flex flex-wrap items-center gap-2 py-2 text-foreground">
      <span>
        {label} &quot;{unknown.name}&quot; ({unknown.rowCount} {unknown.rowCount === 1 ? "row" : "rows"})
      </span>
      <NativeSelect
        value={targetId}
        onChange={(e) => setTargetId(e.target.value)}
        aria-label={`${label} for "${unknown.name}"`}
        disabled={pending}
      >
        <NativeSelectOption value="">Choose a {label}…</NativeSelectOption>
        {targets.map((t) => (
          <NativeSelectOption key={t.id} value={t.id}>
            {t.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <Button type="button" variant="secondary" disabled={!targetId || pending} onClick={match}>
        Match
      </Button>
      {kind === "customer" && (
        <>
          <span className="text-muted-foreground">or</span>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => run(() => matchNameAction({ kind: "newCustomer", name: unknown.name }))}
          >
            Add as a new Customer
          </Button>
        </>
      )}
      {error && (
        <StatusText tone="error" role="alert" inline>
          {error}
        </StatusText>
      )}
    </li>
  );
}
