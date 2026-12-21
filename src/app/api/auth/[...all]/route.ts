import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/server/auth";

/**
 * The only Better Auth organization endpoints reachable over HTTP. Members,
 * roles and invitations change through our own modules (src/server/organizations),
 * which enforce rules Better Auth doesn't know, such as keeping one org_admin.
 */
const ALLOWED_ORGANIZATION_PATHS = new Set(["/api/auth/organization/set-active", "/api/auth/organization/list"]);

function handle(request: Request): Promise<Response> {
  const path = normalisedPath(request);
  if (path.startsWith("/api/auth/organization/") && !ALLOWED_ORGANIZATION_PATHS.has(path)) {
    return Promise.resolve(Response.json({ error: "Not found" }, { status: 404 }));
  }
  return getAuth().handler(request);
}

/** The path compared the way a lenient router might match it: decoded, lower case, no repeated or trailing slashes. */
function normalisedPath(request: Request): string {
  let path = new URL(request.url).pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Malformed escapes: compare as written.
  }
  return path.toLowerCase().replace(/\/+/g, "/").replace(/\/$/, "");
}

export const { GET, POST } = toNextJsHandler(handle);
