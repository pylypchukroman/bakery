import { getAuth } from "../auth";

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
  const auth = getAuth();
  const { headers: signInHeaders } = await auth.api.signInEmail({ body: { email, password }, returnHeaders: true });
  const cookie = signInHeaders
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const headers = new Headers({ cookie });
  await auth.api.setActiveOrganization({ headers, body: { organizationId } });
  return headers;
}
