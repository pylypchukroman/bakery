import { getAuth } from "../auth";
import { defaultOrganizationId } from "../request-context";

/**
 * Creates a User who can sign in with email and password, without any Membership.
 * For the seed and operator scripts only: there is no public sign-up.
 */
export async function createUserWithPassword(input: { name: string; email: string; password: string }) {
  const ctx = await getAuth().$context;
  const user = await ctx.internalAdapter.createUser(
    { name: input.name, email: input.email.toLowerCase(), emailVerified: true },
    { method: "admin" },
  );
  await ctx.internalAdapter.linkAccount({
    userId: user.id,
    providerId: "credential",
    accountId: user.id,
    password: await ctx.password.hash(input.password),
  });
  return user;
}

/**
 * Signs in with email and password and makes `organizationId` the session's
 * active Organization. Returns request headers carrying the session cookie.
 * Inside a Next.js server action the cookie is also set on the response.
 */
export async function signInToOrganization(email: string, password: string, organizationId: string): Promise<Headers> {
  const { headers } = await signInWithPassword(email, password);
  await getAuth().api.setActiveOrganization({ headers, body: { organizationId } });
  return headers;
}

/**
 * Signs in with email and password and makes the user's default Organization
 * (their newest Membership) the session's active one, so the session stays in
 * it even if they join another Organization meanwhile. Throws Better Auth's
 * APIError on wrong credentials. Like signInToOrganization, sets the cookie
 * inside a Next.js server action.
 */
export async function signInMember(email: string, password: string): Promise<Headers> {
  const { headers, userId } = await signInWithPassword(email, password);
  const organizationId = await defaultOrganizationId(userId);
  if (organizationId) await getAuth().api.setActiveOrganization({ headers, body: { organizationId } });
  return headers;
}

async function signInWithPassword(email: string, password: string) {
  const { headers: responseHeaders, response } = await getAuth().api.signInEmail({
    body: { email, password },
    returnHeaders: true,
  });
  const cookie = responseHeaders
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return { headers: new Headers({ cookie }), userId: response.user.id };
}
