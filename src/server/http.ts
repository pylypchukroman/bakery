import { ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { resolveRequestContext, type RequestContext } from "./request-context";

/**
 * Wraps a route handler: resolves the request context from the session (401
 * without one) and maps domain errors to HTTP statuses. Handlers never read an
 * organization id from the request.
 */
export function withRequestContext<Args extends unknown[]>(
  handler: (ctx: RequestContext, request: Request, ...rest: Args) => Promise<Response>,
) {
  return async (request: Request, ...rest: Args): Promise<Response> => {
    const ctx = await resolveRequestContext(request.headers);
    if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });
    try {
      return await handler(ctx, request, ...rest);
    } catch (error) {
      if (error instanceof NotFoundError) return Response.json({ error: error.message }, { status: 404 });
      if (error instanceof ForbiddenError) return Response.json({ error: error.message }, { status: 403 });
      if (error instanceof ValidationError) return Response.json({ error: error.message }, { status: 400 });
      throw error;
    }
  };
}
