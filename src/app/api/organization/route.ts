import { getOrganization } from "@/server/organizations";
import { withRequestContext } from "@/server/http";

export const GET = withRequestContext(async (ctx) => {
  const organization = await getOrganization(ctx);
  return Response.json({ ...organization, role: ctx.role });
});
