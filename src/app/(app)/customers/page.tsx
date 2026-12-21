import { StatusText } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { listCustomerAliases, type CustomerAlias } from "@/server/catalog/aliases";
import { listCustomers, WEEKDAYS, type Weekday } from "@/server/catalog/customers";
import { requirePageContext } from "@/server/page-context";
import {
  createCustomerAction,
  removeCustomerAliasAction,
  setCustomerActiveAction,
  updateCustomerAction,
} from "./actions";

const LABELS: Record<Weekday, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

function WeekdayBoxes({ checked = [] }: { checked?: readonly Weekday[] }) {
  return (
    <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
      {WEEKDAYS.map((day) => (
        <label key={day} className="inline-flex items-center gap-1.5 text-sm">
          <input type="checkbox" name="deliveryWeekdays" value={day} defaultChecked={checked.includes(day)} />
          {LABELS[day]}
        </label>
      ))}
    </span>
  );
}

/** Names from Order Sheets matched to a Customer. An org_admin can remove a wrong match. */
function Aliases({ aliases, canRemove }: { aliases: CustomerAlias[]; canRemove: boolean }) {
  if (aliases.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      Also matched as:
      {aliases.map((alias) =>
        canRemove ? (
          <form key={alias.id} action={removeCustomerAliasAction} className="inline-flex items-center gap-1 text-foreground">
            <input type="hidden" name="aliasId" value={alias.id} />
            &quot;{alias.name}&quot;
            <Button type="submit" variant="ghost" size="sm" aria-label={`Remove the name "${alias.name}"`}>
              Remove
            </Button>
          </form>
        ) : (
          <span key={alias.id} className="text-foreground">
            &quot;{alias.name}&quot;
          </span>
        ),
      )}
    </span>
  );
}

export default async function CustomersPage({ searchParams }: PageProps<"/customers">) {
  const ctx = await requirePageContext();
  if (ctx.role === "baker") return <p>You don&apos;t have access to Customers.</p>;

  const [customers, aliases] = await Promise.all([listCustomers(ctx), listCustomerAliases(ctx)]);
  const aliasesOf = Map.groupBy(aliases, (a) => a.customerId);
  const { error } = await searchParams;
  const canEdit = ctx.role === "org_admin";

  return (
    <>
      <h1>Customers</h1>
      {typeof error === "string" && (
        <StatusText tone="error" role="alert">
          {error}
        </StatusText>
      )}

      {canEdit && (
        <form action={createCustomerAction} className="flex flex-wrap items-center gap-3">
          <Input name="name" placeholder="New Customer name" required aria-label="New Customer name" className="w-56" />
          <WeekdayBoxes />
          <Button type="submit">Add Customer</Button>
        </form>
      )}

      {customers.length === 0 && <p className="text-muted-foreground">No Customers yet.</p>}
      <ul className="grid gap-2">
        {customers.map((c) =>
          canEdit ? (
            <li key={c.id}>
              <Card className={`flex-row flex-wrap items-center gap-3 px-4 py-3 ${c.active ? "" : "opacity-75"}`}>
                <form action={updateCustomerAction} className="flex flex-wrap items-center gap-3">
                  <input type="hidden" name="id" value={c.id} />
                  <Input name="name" defaultValue={c.name} required aria-label="Name" className="w-56" />
                  <WeekdayBoxes checked={c.deliveryWeekdays} />
                  <Button type="submit" variant="outline">
                    Save
                  </Button>
                </form>
                <form action={setCustomerActiveAction}>
                  <input type="hidden" name="id" value={c.id} />
                  <input type="hidden" name="active" value={String(!c.active)} />
                  <Button type="submit" variant="outline">
                    {c.active ? "Deactivate" : "Reactivate"}
                  </Button>
                </form>
                {!c.active && <Badge variant="outline">Inactive</Badge>}
                <Aliases aliases={aliasesOf.get(c.id) ?? []} canRemove />
              </Card>
            </li>
          ) : (
            <li key={c.id} className={c.active ? "" : "opacity-75"}>
              <strong>{c.name}</strong> {c.deliveryWeekdays.map((d) => LABELS[d]).join(", ") || "no usual days"}
              {!c.active && " (inactive)"} <Aliases aliases={aliasesOf.get(c.id) ?? []} canRemove={false} />
            </li>
          ),
        )}
      </ul>
    </>
  );
}
