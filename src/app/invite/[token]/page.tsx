import { ActionForm } from "@/app/action-form";
import { NotFoundError } from "@/server/errors";
import { getInvitation, type InvitationDetails } from "@/server/organizations";
import { acceptInvitationAction } from "./actions";

const field = { width: "100%" } as const;

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  let invitation: InvitationDetails;
  try {
    invitation = await getInvitation(token);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    return (
      <main style={{ maxWidth: 360, margin: "4rem auto", padding: "1rem" }}>
        <h1>Invitation not valid</h1>
        <p>This invitation link has been used, canceled or has expired. Ask your admin for a new one.</p>
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 360, margin: "4rem auto", padding: "1rem" }}>
      <h1>Join {invitation.organizationName}</h1>
      <p>
        You&rsquo;re invited as <strong>{invitation.role}</strong> with {invitation.email}.
      </p>
      <ActionForm action={acceptInvitationAction} style={{ display: "grid", gap: "0.75rem" }}>
        <input type="hidden" name="token" value={token} />
        {!invitation.userExists && (
          <label>
            Your name
            <input name="name" required autoComplete="name" style={field} />
          </label>
        )}
        <label>
          {invitation.userExists ? "Your existing password" : "Choose a password"}
          <input
            name="password"
            type="password"
            required
            autoComplete={invitation.userExists ? "current-password" : "new-password"}
            style={field}
          />
        </label>
        <button type="submit">Accept and sign in</button>
      </ActionForm>
    </main>
  );
}
