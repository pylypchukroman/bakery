import { getAuth } from "../../src/server/auth";

/** Signs in through Better Auth and returns request headers carrying the session cookie. */
export async function signIn(email: string, password: string): Promise<Headers> {
  const res = await getAuth().api.signInEmail({ body: { email, password }, asResponse: true });
  if (!res.ok) throw new Error(`sign-in failed for ${email}: ${res.status}`);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return new Headers({ cookie });
}
