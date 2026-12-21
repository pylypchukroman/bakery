"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import type { FormResult } from "@/app/action-form";
import { actionFailure, parseForm } from "@/server/actions";
import { acceptInvitation, signInToOrganization } from "@/server/organizations";

/** `name` is only asked of a new user; an existing one confirms with their password. */
const acceptFields = z.object({ token: z.string(), password: z.string(), name: z.string() });

export async function acceptInvitationAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  try {
    const { token, password, name } = parseForm(acceptFields, form);
    const accepted = await acceptInvitation(token, { password, name });
    await signInToOrganization(accepted.email, password, accepted.organizationId);
  } catch (error) {
    return actionFailure(error);
  }
  redirect("/");
}
