"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import type { FormResult } from "@/app/action-form";
import { domainErrorMessage } from "@/server/action-errors";
import { cancelInvitation, changeMemberRole, inviteMember, removeMember, updateTimezone } from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";
import { invitationLink } from "./invitation-link";

async function run(work: () => Promise<FormResult>): Promise<FormResult> {
  try {
    const result = await work();
    refresh();
    return result;
  } catch (error) {
    const message = domainErrorMessage(error);
    if (message) return { error: message };
    throw error;
  }
}

const field = (form: FormData, name: string) => String(form.get(name) ?? "");

export async function updateTimezoneAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    await updateTimezone(ctx, field(form, "timezone"));
    return { notice: "Timezone saved." };
  });
}

export async function inviteMemberAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    const invite = await inviteMember(ctx, { email: field(form, "email"), role: field(form, "role") });
    return {
      notice: `Invitation for ${invite.email} created. There is no email service yet: send them this link.`,
      link: invitationLink(await headers(), invite.token),
    };
  });
}

export async function cancelInvitationAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    await cancelInvitation(ctx, field(form, "invitationId"));
    return null;
  });
}

export async function changeMemberRoleAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    await changeMemberRole(ctx, field(form, "memberId"), field(form, "role"));
    return { notice: "Role changed." };
  });
}

export async function removeMemberAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    await removeMember(ctx, field(form, "memberId"));
    return null;
  });
}
