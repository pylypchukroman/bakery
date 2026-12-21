"use client";

import { useActionState } from "react";
import { signInAction } from "./actions";

export function SignInForm() {
  const [error, action, pending] = useActionState(signInAction, null);
  return (
    <form action={action} style={{ display: "grid", gap: "0.75rem" }}>
      <label>
        Email
        <input name="email" type="email" autoComplete="email" required style={{ width: "100%" }} />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required style={{ width: "100%" }} />
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={pending}>
        Sign in
      </button>
    </form>
  );
}
