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
    <span style={{ display: "inline-flex", gap: "0.5rem" }}>
      {WEEKDAYS.map((day) => (
        <label key={day}>
          <input type="checkbox" name="deliveryWeekdays" value={day} defaultChecked={checked.includes(day)} />{" "}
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
    <span style={{ display: "inline-flex", gap: "0.5rem", alignItems: "center" }}>
      Also matched as:
      {aliases.map((alias) =>
        canRemove ? (
          <form key={alias.id} action={removeCustomerAliasAction} style={{ display: "inline-flex", gap: "0.25rem" }}>
            <input type="hidden" name="aliasId" value={alias.id} />
            &quot;{alias.name}&quot;
            <button type="submit" aria-label={`Remove the name "${alias.name}"`}>
              Remove
            </button>
          </form>
        ) : (
          <span key={alias.id}>&quot;{alias.name}&quot;</span>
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
      {typeof error === "string" && <p role="alert">{error}</p>}

      {canEdit && (
        <form action={createCustomerAction} style={{ display: "flex", gap: "1rem", marginBottom: "1.5rem" }}>
          <input name="name" placeholder="New Customer name" required />
          <WeekdayBoxes />
          <button type="submit">Add Customer</button>
        </form>
      )}

      {customers.length === 0 && <p>No Customers yet.</p>}
      <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: "0.75rem" }}>
        {customers.map((c) =>
          canEdit ? (
            <li key={c.id} style={{ display: "flex", gap: "1rem", opacity: c.active ? 1 : 0.6 }}>
              <form action={updateCustomerAction} style={{ display: "flex", gap: "1rem" }}>
                <input type="hidden" name="id" value={c.id} />
                <input name="name" defaultValue={c.name} required aria-label="Name" />
                <WeekdayBoxes checked={c.deliveryWeekdays} />
                <button type="submit">Save</button>
              </form>
              <form action={setCustomerActiveAction}>
                <input type="hidden" name="id" value={c.id} />
                <input type="hidden" name="active" value={String(!c.active)} />
                <button type="submit">{c.active ? "Deactivate" : "Reactivate"}</button>
              </form>
              <Aliases aliases={aliasesOf.get(c.id) ?? []} canRemove />
            </li>
          ) : (
            <li key={c.id} style={{ opacity: c.active ? 1 : 0.6 }}>
              <strong>{c.name}</strong> {c.deliveryWeekdays.map((d) => LABELS[d]).join(", ") || "no usual days"}
              {!c.active && " (inactive)"} <Aliases aliases={aliasesOf.get(c.id) ?? []} canRemove={false} />
            </li>
          ),
        )}
      </ul>
    </>
  );
}
