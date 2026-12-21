"use server";

import { APIError } from "better-auth/api";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseForm } from "@/server/actions";
import { getAuth } from "@/server/auth";
import { signInMember } from "@/server/organizations";

const credentials = z.object({ email: z.string(), password: z.string() });

export async function signInAction(_prev: string | null, form: FormData): Promise<string | null> {
  const { email, password } = parseForm(credentials, form);
  try {
    await signInMember(email, password);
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
