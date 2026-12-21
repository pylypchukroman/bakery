import { ForbiddenError, NotFoundError, ValidationError } from "./errors";

/** For server actions: the user-facing message of a domain error, or undefined if it isn't one. */
export function domainErrorMessage(error: unknown): string | undefined {
  if (error instanceof ValidationError) return error.message;
  if (error instanceof NotFoundError) return error.message;
  if (error instanceof ForbiddenError) return "You don't have permission to do that.";
  return undefined;
}
