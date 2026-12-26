/** A record that doesn't exist, or belongs to another Organization. Callers can't tell which. */
export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = "NotFoundError";
  }
}

/** The caller's role doesn't allow this operation in their own Organization. */
export class ForbiddenError extends Error {
  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

/**
 * Input that breaks a domain rule. The message is safe to show to the user.
 * When one input breaks several rules (a whole Recipe), `problems` lists each one
 * and the message joins them; otherwise `problems` is just the message.
 */
export class ValidationError extends Error {
  readonly problems: string[];

  constructor(message: string | string[]) {
    const problems = typeof message === "string" ? [message] : message;
    super(problems.join(" "));
    this.name = "ValidationError";
    this.problems = problems;
  }
}
