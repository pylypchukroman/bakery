import type { Role } from "../organizations/roles";

/** Who may read production setup and the Production Plan. Changing it is org_admin only. */
export const PRODUCTION_READ_ROLES = ["org_admin", "production", "baker"] as const satisfies Role[];
