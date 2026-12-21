import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveRequestContext, type RequestContext } from "./request-context";

/** For pages and server actions: the request context, or a redirect to sign-in. */
export async function requirePageContext(): Promise<RequestContext> {
  const ctx = await resolveRequestContext(await headers());
  if (!ctx) redirect("/sign-in");
  return ctx;
}
