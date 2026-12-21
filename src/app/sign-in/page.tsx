import { SignInForm } from "./sign-in-form";

export default function SignInPage() {
  return (
    <main style={{ maxWidth: 360, margin: "4rem auto", padding: "1rem" }}>
      <h1>Sign in</h1>
      <SignInForm />
    </main>
  );
}
