"use client";

import { useActionState, type ReactNode } from "react";

/** What a form's server action reports back: an error, or a notice (optionally with a link to copy). */
export type FormResult = { error: string } | { notice: string; link?: string } | null;

export function ActionForm({
  action,
  children,
  style,
}: {
  action: (prev: FormResult, form: FormData) => Promise<FormResult>;
  children: ReactNode;
  style?: React.CSSProperties;
}) {
  const [result, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} style={style}>
      <fieldset disabled={pending} style={{ border: 0, padding: 0, margin: 0, display: "contents" }}>
        {children}
      </fieldset>
      {result && "error" in result && <p role="alert">{result.error}</p>}
      {result && "notice" in result && (
        <p role="status">
          {result.notice}
          {result.link && (
            <>
              {" "}
              <input readOnly value={result.link} style={{ width: "100%" }} onFocus={(e) => e.target.select()} />
            </>
          )}
        </p>
      )}
    </form>
  );
}
