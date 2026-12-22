import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** A label above its control; the control sits inside the label so the two stay linked. */
export function Field({ label, className, children }: { label: ReactNode; className?: string; children: ReactNode }) {
  return (
    <Label className={cn("flex flex-col items-start gap-1.5", className)}>
      <span>{label}</span>
      {children}
    </Label>
  );
}
