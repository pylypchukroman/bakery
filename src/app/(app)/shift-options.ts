import type { ShiftOption } from "@/components/stages-form";
import { listShifts } from "@/server/production";
import type { RequestContext } from "@/server/request-context";

/** The active Shifts, in Shift order, as a stage form offers them. */
export async function activeShiftOptions(ctx: RequestContext): Promise<ShiftOption[]> {
  return (await listShifts(ctx)).filter((s) => s.active).map((s) => ({ id: s.id, name: s.name }));
}
