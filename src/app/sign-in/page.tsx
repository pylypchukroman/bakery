import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { SignInForm } from "./sign-in-form";

export default function SignInPage() {
  return (
    <main className="mx-auto w-full max-w-sm px-4 py-16">
      <Card>
        <CardHeader>
          <h1>Sign in</h1>
        </CardHeader>
        <CardContent>
          <SignInForm />
        </CardContent>
      </Card>
    </main>
  );
}
