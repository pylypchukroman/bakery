"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import type { FormResult } from "@/app/action-form";
import { actionFailure, parseForm } from "@/server/actions";
import {
  cancelInvitation,
  changeMemberRole,
  inviteMember,
  removeMember,
  ROLES,
  updateOrderCutoff,
  updateTimezone,
} from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";
import {
  createShift,
  deactivateShift,
  reactivateShift,
  renameShift,
  reorderShifts,
  setShiftTimes,
} from "@/server/production";
import { invitationLink } from "./invitation-link";

async function run(work: () => Promise<FormResult>): Promise<FormResult> {
  try {
    const result = await work();
    refresh();
    return result;
  } catch (error) {
    return actionFailure(error);
  }
}

const role = z.enum(ROLES, { error: `Role must be one of ${ROLES.join(", ")}.` });
const timezoneFields = z.object({ timezone: z.string() });
const cutoffFields = z.object({
  daysBefore: z.coerce.number({ error: "Days before must be a number." }),
  time: z.string(),
});
const inviteFields = z.object({ email: z.string(), role });
const invitationFields = z.object({ invitationId: z.string() });
const memberFields = z.object({ memberId: z.string() });
const roleFields = memberFields.extend({ role });
const shiftTimes = { startTime: z.string(), endTime: z.string() };
const newShiftFields = z.object({ name: z.string(), ...shiftTimes });
const shiftFields = z.object({ id: z.string() });
const shiftNameFields = shiftFields.extend({ name: z.string() });
const shiftTimeFields = shiftFields.extend(shiftTimes);
const shiftOrderFields = z.object({ ids: z.array(z.string()) });
const shiftActiveFields = shiftFields.extend({ active: z.enum(["true", "false"]) });

export async function updateTimezoneAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    await updateTimezone(ctx, parseForm(timezoneFields, form).timezone);
    return { notice: "Timezone saved." };
  });
}

export async function updateOrderCutoffAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    await updateOrderCutoff(ctx, parseForm(cutoffFields, form));
    return { notice: "Order Cutoff saved." };
  });
}

export async function inviteMemberAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    const invite = await inviteMember(ctx, parseForm(inviteFields, form));
    return {
      notice: `Invitation for ${invite.email} created. There is no email service yet: send them this link.`,
      link: invitationLink(await headers(), invite.token),
    };
  });
}

export async function cancelInvitationAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    await cancelInvitation(ctx, parseForm(invitationFields, form).invitationId);
    return null;
  });
}

export async function changeMemberRoleAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    const { memberId, role } = parseForm(roleFields, form);
    await changeMemberRole(ctx, memberId, role);
    return { notice: "Role changed." };
  });
}

export async function removeMemberAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    await removeMember(ctx, parseForm(memberFields, form).memberId);
    return null;
  });
}

export async function createShiftAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    const created = await createShift(ctx, parseForm(newShiftFields, form));
    return { notice: `Shift ${created.name} added.` };
  });
}

export async function renameShiftAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    const { id, name } = parseForm(shiftNameFields, form);
    await renameShift(ctx, id, name);
    return null;
  });
}

export async function setShiftTimesAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    const { id, ...times } = parseForm(shiftTimeFields, form);
    await setShiftTimes(ctx, id, times);
    return null;
  });
}

export async function reorderShiftsAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    await reorderShifts(ctx, parseForm(shiftOrderFields, form).ids);
    return null;
  });
}

export async function setShiftActiveAction(_prev: FormResult, form: FormData): Promise<FormResult> {
  const ctx = await requirePageContext();
  return run(async () => {
    const { id, active } = parseForm(shiftActiveFields, form);
    await (active === "true" ? reactivateShift(ctx, id) : deactivateShift(ctx, id));
    return null;
  });
}
