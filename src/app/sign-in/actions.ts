"use server";

import { APIError } from "better-auth/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth";

export async function signInAction(_prev: string | null, form: FormData): Promise<string | null> {
  try {
    await getAuth().api.signInEmail({
      body: { email: String(form.get("email") ?? ""), password: String(form.get("password") ?? "") },
      headers: await headers(),
    });
  } catch (error) {
    if (error instanceof APIError) return "Wrong email or password.";
    throw error;
  }
  redirect("/");
}

export async function signOutAction() {
  await getAuth().api.signOut({ headers: await headers() });
  redirect("/sign-in");
}
