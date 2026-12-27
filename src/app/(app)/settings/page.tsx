import { headers } from "next/headers";
import { ActionForm } from "@/app/action-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getOrderCutoff, getOrganization, listInvitations, listMembers, MAX_CUTOFF_DAYS, ROLES } from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";
import {
  cancelInvitationAction,
  changeMemberRoleAction,
  inviteMemberAction,
  removeMemberAction,
  updateOrderCutoffAction,
  updateTimezoneAction,
} from "./actions";
import { invitationLink } from "./invitation-link";

const row = "flex flex-wrap items-center gap-2";

export default async function SettingsPage() {
  const ctx = await requirePageContext();
  if (ctx.role !== "org_admin") {
    return <p>Only an org admin can change settings and staff.</p>;
  }
  const [organization, cutoff, members, invitations, requestHeaders] = await Promise.all([
    getOrganization(ctx),
    getOrderCutoff(ctx),
    listMembers(ctx),
    listInvitations(ctx),
    headers(),
  ]);

  return (
    <>
      <h1>Settings</h1>

      <Card>
        <CardHeader>
          <h2>Timezone</h2>
          <p className="text-muted-foreground">Delivery Dates and &ldquo;today&rdquo; are read in this timezone.</p>
        </CardHeader>
        <CardContent>
          <ActionForm action={updateTimezoneAction} className={row}>
            <NativeSelect name="timezone" defaultValue={organization.timezone} aria-label="Timezone">
              {Intl.supportedValuesOf("timeZone").map((tz) => (
                <NativeSelectOption key={tz} value={tz}>
                  {tz}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <Button type="submit">Save timezone</Button>
          </ActionForm>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2>Order Cutoff</h2>
          <p className="text-muted-foreground">
            Orders for a Delivery Date are final from this moment, in the timezone above. Until then, Demand is the larger of the
            Orders and the Forecast.
          </p>
        </CardHeader>
        <CardContent>
          <ActionForm action={updateOrderCutoffAction} className={row}>
            <Input
              name="daysBefore"
              type="number"
              min={0}
              max={MAX_CUTOFF_DAYS}
              step={1}
              required
              defaultValue={cutoff.daysBefore}
              aria-label="Days before the Delivery Date"
              className="w-20"
            />
            <span>days before the Delivery Date, at</span>
            <Input name="time" type="time" required defaultValue={cutoff.time} aria-label="Time" className="w-32" />
            <Button type="submit">Save cutoff</Button>
          </ActionForm>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2>Staff</h2>
        </CardHeader>
        <CardContent className="space-y-6">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>
                  <span className="sr-only">Remove</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.map((m) => (
                <TableRow key={m.id}>
                  <TableCell>
                    {m.name}
                    {m.userId === ctx.userId && <span className="text-muted-foreground"> (you)</span>}
                  </TableCell>
                  <TableCell>{m.email}</TableCell>
                  <TableCell>
                    <ActionForm action={changeMemberRoleAction} className={row}>
                      <input type="hidden" name="memberId" value={m.id} />
                      <NativeSelect name="role" defaultValue={m.role} aria-label={`Role of ${m.email}`}>
                        {ROLES.map((r) => (
                          <NativeSelectOption key={r} value={r}>
                            {r}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                      <Button type="submit" variant="outline">
                        Change role
                      </Button>
                    </ActionForm>
                  </TableCell>
                  <TableCell>
                    <ActionForm action={removeMemberAction}>
                      <input type="hidden" name="memberId" value={m.id} />
                      <Button type="submit" variant="outline">
                        Remove
                      </Button>
                    </ActionForm>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="space-y-2">
            <h3>Invite staff</h3>
            <ActionForm action={inviteMemberAction} className={row}>
              <Input
                name="email"
                type="email"
                required
                placeholder="email@example.com"
                aria-label="Email"
                className="w-64"
              />
              <NativeSelect name="role" defaultValue="production" aria-label="Role">
                {ROLES.map((r) => (
                  <NativeSelectOption key={r} value={r}>
                    {r}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <Button type="submit">Invite</Button>
            </ActionForm>
          </div>

          {invitations.length > 0 && (
            <div className="space-y-2">
              <h3>Pending invitations</h3>
              <ul className="divide-y">
                {invitations.map((i) => (
                  <li key={i.id} className={`${row} py-2`}>
                    <span>
                      {i.email} as {i.role}, expires{" "}
                      {i.expiresAt.toLocaleDateString("en-AU", { timeZone: organization.timezone })}
                    </span>
                    <Input
                      readOnly
                      value={invitationLink(requestHeaders, i.token)}
                      aria-label={`Link for ${i.email}`}
                      className="w-80 max-w-full"
                    />
                    <ActionForm action={cancelInvitationAction}>
                      <input type="hidden" name="invitationId" value={i.id} />
                      <Button type="submit" variant="outline">
                        Cancel
                      </Button>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
