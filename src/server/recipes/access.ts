/** Roles that may see Doughs and Recipes. Changing them is org_admin only; bakers see none, as with Products. */
export const READ_ROLES = ["org_admin", "production"] as const;
