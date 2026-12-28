import type { Role } from "../organizations/roles";

/** Who may read production setup and the Production Plan. Changing it is org_admin only. */
export const PRODUCTION_READ_ROLES = ["org_admin", "production", "baker"] as const satisfies Role[];

/** What a stage is; it decides which bench sheet the stage lands on. */
export const STAGE_TYPES = ["mix", "laminate", "shape", "proof", "bake", "finish", "other"] as const;

export type StageType = (typeof STAGE_TYPES)[number];

export const STAGE_TYPE_NAMES: Record<StageType, string> = {
  mix: "Mix",
  laminate: "Laminate",
  shape: "Shape",
  proof: "Proof",
  bake: "Bake",
  finish: "Finish",
  other: "Other",
};

/** Most days before its Delivery Date a stage may be (the database checks it too). */
export const MAX_STAGE_DAYS_BEFORE = 14;

/** Longest note on a stage. */
export const MAX_STAGE_NOTE_LENGTH = 200;

export function isStageType(value: string): value is StageType {
  return (STAGE_TYPES as readonly string[]).includes(value);
}
