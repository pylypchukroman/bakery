import { ActionForm } from "@/app/action-form";
import { Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NotFoundError } from "@/server/errors";
import { getInvitation, type InvitationDetails } from "@/server/organizations";
import { acceptInvitationAction } from "./actions";

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  let invitation: InvitationDetails;
  try {
    invitation = await getInvitation(token);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    return (
      <main className="mx-auto w-full max-w-sm px-4 py-16">
        <Card>
          <CardHeader>
            <h1>Invitation not valid</h1>
          </CardHeader>
          <CardContent>
            <p>This invitation link has been used, canceled or has expired. Ask your admin for a new one.</p>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-sm px-4 py-16">
      <Card>
        <CardHeader>
          <h1>Join {invitation.organizationName}</h1>
          <p className="text-muted-foreground">
            You&rsquo;re invited as <strong className="text-foreground">{invitation.role}</strong> with{" "}
            {invitation.email}.
          </p>
        </CardHeader>
        <CardContent>
          <ActionForm action={acceptInvitationAction} className="grid gap-4">
            <input type="hidden" name="token" value={token} />
            {!invitation.userExists && (
              <Field label="Your name">
                <Input name="name" required autoComplete="name" />
              </Field>
            )}
            <Field label={invitation.userExists ? "Your existing password" : "Choose a password"}>
              <Input
                name="password"
                type="password"
                required
                autoComplete={invitation.userExists ? "current-password" : "new-password"}
              />
            </Field>
            <Button type="submit">Accept and sign in</Button>
          </ActionForm>
        </CardContent>
      </Card>
    </main>
  );
}
