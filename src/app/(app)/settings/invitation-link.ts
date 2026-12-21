/** The absolute accept link for an invitation token, built from the current request's host. */
export function invitationLink(headers: Headers, token: string): string {
  const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "localhost:3000";
  const proto = headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}/invite/${encodeURIComponent(token)}`;
}
