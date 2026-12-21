"use server";

import { redirect } from "next/navigation";
import type { FormResult } from "@/app/action-form";
import { domainErrorMessage } from "@/server/action-errors";
import { acceptInvitation, signInToOrganization } from "@/server/organizations";

export async function acceptInvitationAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const token = String(form.get("token") ?? "");
  const password = String(form.get("password") ?? "");
  const name = form.get("name");
  try {
    const accepted = await acceptInvitation(token, { password, name: name === null ? undefined : String(name) });
    await signInToOrganization(accepted.email, password, accepted.organizationId);
  } catch (error) {
    const message = domainErrorMessage(error);
    if (message) return { error: message };
    throw error;
  }
  redirect("/");
}
