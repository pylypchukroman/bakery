"use server";

import { APIError } from "better-auth/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth";
import { signInMember } from "@/server/organizations";

export async function signInAction(_prev: string | null, form: FormData): Promise<string | null> {
  try {
    await signInMember(String(form.get("email") ?? ""), String(form.get("password") ?? ""));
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
