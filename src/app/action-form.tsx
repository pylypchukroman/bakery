"use client";

import { useActionState, type ReactNode } from "react";
import { StatusText } from "@/components/status";
import { Input } from "@/components/ui/input";

/** What a form's server action reports back: an error, or a notice (optionally with a link to copy). */
export type FormResult = { error: string } | { notice: string; link?: string } | null;

export function ActionForm({
  action,
  children,
  className,
}: {
  action: (prev: FormResult, form: FormData) => Promise<FormResult>;
  children: ReactNode;
  className?: string;
}) {
  const [result, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className={className}>
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      {result && "error" in result && (
        <StatusText tone="error" role="alert" className="basis-full">
          {result.error}
        </StatusText>
      )}
      {result && "notice" in result && (
        <div role="status" className="grid basis-full gap-1.5">
          <StatusText tone="success">{result.notice}</StatusText>
          {result.link && (
            <Input readOnly value={result.link} aria-label="Link to copy" onFocus={(e) => e.target.select()} />
          )}
        </div>
      )}
    </form>
  );
}
