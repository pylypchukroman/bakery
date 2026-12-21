import { headers } from "next/headers";
import { ActionForm } from "@/app/action-form";
import { getOrganization, listInvitations, listMembers, ROLES } from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";
import {
  cancelInvitationAction,
  changeMemberRoleAction,
  inviteMemberAction,
  removeMemberAction,
  updateTimezoneAction,
} from "./actions";
import { invitationLink } from "./invitation-link";

const row = { display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" } as const;

export default async function SettingsPage() {
  const ctx = await requirePageContext();
  if (ctx.role !== "org_admin") {
    return <p>Only an org admin can change settings and staff.</p>;
  }
  const [organization, members, invitations, requestHeaders] = await Promise.all([
    getOrganization(ctx),
    listMembers(ctx),
    listInvitations(ctx),
    headers(),
  ]);

  return (
    <>
      <h1>Settings</h1>

      <section>
        <h2>Timezone</h2>
        <p>Delivery Dates and &ldquo;today&rdquo; are read in this timezone.</p>
        <ActionForm action={updateTimezoneAction} style={row}>
          <select name="timezone" defaultValue={organization.timezone} aria-label="Timezone">
            {Intl.supportedValuesOf("timeZone").map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
          <button type="submit">Save timezone</button>
        </ActionForm>
      </section>

      <section>
        <h2>Staff</h2>
        <table>
          <thead>
            <tr>
              <th align="left">Name</th>
              <th align="left">Email</th>
              <th align="left">Role</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id}>
                <td>
                  {m.name}
                  {m.userId === ctx.userId && " (you)"}
                </td>
                <td>{m.email}</td>
                <td>
                  <ActionForm action={changeMemberRoleAction} style={row}>
                    <input type="hidden" name="memberId" value={m.id} />
                    <select name="role" defaultValue={m.role} aria-label={`Role of ${m.email}`}>
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                    <button type="submit">Change role</button>
                  </ActionForm>
                </td>
                <td>
                  <ActionForm action={removeMemberAction}>
                    <input type="hidden" name="memberId" value={m.id} />
                    <button type="submit">Remove</button>
                  </ActionForm>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3>Invite staff</h3>
        <ActionForm action={inviteMemberAction} style={row}>
          <input name="email" type="email" required placeholder="email@example.com" aria-label="Email" />
          <select name="role" defaultValue="production" aria-label="Role">
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <button type="submit">Invite</button>
        </ActionForm>

        {invitations.length > 0 && (
          <>
            <h3>Pending invitations</h3>
            <ul>
              {invitations.map((i) => (
                <li key={i.id} style={row}>
                  {i.email} as {i.role}, expires {i.expiresAt.toLocaleDateString("en-AU", { timeZone: organization.timezone })}
                  <input readOnly value={invitationLink(requestHeaders, i.token)} aria-label={`Link for ${i.email}`} />
                  <ActionForm action={cancelInvitationAction}>
                    <input type="hidden" name="invitationId" value={i.id} />
                    <button type="submit">Cancel</button>
                  </ActionForm>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </>
  );
}
