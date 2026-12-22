import { CircleAlertIcon, CircleCheckIcon, TriangleAlertIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Status colours always come with an icon (and the text says what happened), never colour alone. */
export type Tone = "error" | "warning" | "success";

const TONES: Record<Tone, { icon: LucideIcon; text: string; box: string }> = {
  error: { icon: CircleAlertIcon, text: "text-destructive", box: "border-destructive/60 bg-destructive/10" },
  warning: { icon: TriangleAlertIcon, text: "text-warning", box: "border-warning/60 bg-warning/10" },
  success: { icon: CircleCheckIcon, text: "text-success", box: "border-success/60 bg-success/10" },
};

/** A one-line message with its icon, inline (in a form row) or as its own paragraph. */
export function StatusText({
  tone,
  role,
  inline = false,
  className,
  children,
}: {
  tone: Tone;
  role?: "alert" | "status";
  inline?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const { icon: Icon, text } = TONES[tone];
  const Tag = inline ? "span" : "p";
  return (
    <Tag role={role} className={cn(inline ? "inline-flex" : "flex", "items-start gap-1.5 text-sm", text, className)}>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </Tag>
  );
}

/** A bordered block for a group of messages (import preview errors, warnings), headed by an icon and a title. */
export function StatusPanel({
  tone,
  title,
  titleId,
  role,
  className,
  children,
}: {
  tone: Tone;
  title: ReactNode;
  /** Gives the title an id and names the panel by it. */
  titleId?: string;
  role?: "alert" | "status";
  className?: string;
  children?: ReactNode;
}) {
  const { icon: Icon, text, box } = TONES[tone];
  return (
    <section
      role={role}
      aria-labelledby={titleId}
      className={cn("space-y-2 rounded-lg border p-4 text-sm", box, className)}
    >
      <h3 id={titleId} className={cn("flex items-start gap-2 text-base font-semibold", text)}>
        <Icon aria-hidden className="mt-1 size-4 shrink-0" />
        <span>{title}</span>
      </h3>
      {children}
    </section>
  );
}
