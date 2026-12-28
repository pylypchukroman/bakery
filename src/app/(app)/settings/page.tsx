import { headers } from "next/headers";
import { ActionForm } from "@/app/action-form";
import { ActiveBadge } from "@/components/active-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getOrderCutoff, getOrganization, listInvitations, listMembers, MAX_CUTOFF_DAYS, ROLES } from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";
import { listShifts, type Shift } from "@/server/production";
import {
  cancelInvitationAction,
  changeMemberRoleAction,
  createShiftAction,
  inviteMemberAction,
  removeMemberAction,
  renameShiftAction,
  reorderShiftsAction,
  setShiftActiveAction,
  setShiftTimesAction,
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
  const [organization, cutoff, shifts, members, invitations, requestHeaders] = await Promise.all([
    getOrganization(ctx),
    getOrderCutoff(ctx),
    listShifts(ctx),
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
          <h2>Shifts</h2>
          <p className="text-muted-foreground">
            The parts of the working day the Production Plan schedules work into, in Shift order, with times in the timezone
            above. A Shift may cross midnight (22:00 to 06:00); it belongs to the date it starts on.
          </p>
        </CardHeader>
        <CardContent className="space-y-6">
          {shifts.length === 0 ? (
            <p className="text-muted-foreground">No Shifts yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Times</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>
                    <span className="sr-only">Deactivate or reactivate</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shifts.map((s, index) => (
                  <TableRow key={s.id}>
                    <TableCell>
                      <div className={row}>
                        <MoveShift shifts={shifts} from={index} to={index - 1} label={`Move ${s.name} up`} text="Up" />
                        <MoveShift shifts={shifts} from={index} to={index + 1} label={`Move ${s.name} down`} text="Down" />
                      </div>
                    </TableCell>
                    <TableCell>
                      <ActionForm action={renameShiftAction} className={row}>
                        <input type="hidden" name="id" value={s.id} />
                        <Input name="name" required defaultValue={s.name} aria-label={`Name of ${s.name}`} className="w-40" />
                        <Button type="submit" variant="outline">
                          Rename
                        </Button>
                      </ActionForm>
                    </TableCell>
                    <TableCell>
                      <ActionForm action={setShiftTimesAction} className={row}>
                        <input type="hidden" name="id" value={s.id} />
                        <Input
                          name="startTime"
                          type="time"
                          required
                          defaultValue={s.startTime}
                          aria-label={`Start of ${s.name}`}
                          className="w-32"
                        />
                        <span>to</span>
                        <Input name="endTime" type="time" required defaultValue={s.endTime} aria-label={`End of ${s.name}`} className="w-32" />
                        <Button type="submit" variant="outline">
                          Save times
                        </Button>
                      </ActionForm>
                    </TableCell>
                    <TableCell>
                      <ActiveBadge active={s.active} />
                    </TableCell>
                    <TableCell>
                      <ActionForm action={setShiftActiveAction}>
                        <input type="hidden" name="id" value={s.id} />
                        <input type="hidden" name="active" value={String(!s.active)} />
                        <Button type="submit" variant="outline">
                          {s.active ? "Deactivate" : "Reactivate"}
                        </Button>
                      </ActionForm>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          <div className="space-y-2">
            <h3>Add a Shift</h3>
            <ActionForm action={createShiftAction} className={row}>
              <Input name="name" required placeholder="Night" aria-label="Shift name" className="w-40" />
              <Input name="startTime" type="time" required aria-label="Start" className="w-32" />
              <span>to</span>
              <Input name="endTime" type="time" required aria-label="End" className="w-32" />
              <Button type="submit">Add Shift</Button>
            </ActionForm>
          </div>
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

/** A button that moves one Shift to a neighbouring place in Shift order; disabled at either end. */
function MoveShift({ shifts, from, to, label, text }: { shifts: Shift[]; from: number; to: number; label: string; text: string }) {
  if (to < 0 || to >= shifts.length) {
    return (
      <Button type="button" variant="outline" disabled aria-label={label}>
        {text}
      </Button>
    );
  }
  const ids = shifts.map((s) => s.id);
  [ids[from], ids[to]] = [ids[to], ids[from]];
  return (
    <ActionForm action={reorderShiftsAction}>
      {ids.map((id) => (
        <input key={id} type="hidden" name="ids" value={id} />
      ))}
      <Button type="submit" variant="outline" aria-label={label}>
        {text}
      </Button>
    </ActionForm>
  );
}
