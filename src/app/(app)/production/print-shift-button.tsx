"use client";

import { PrinterIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { Button } from "@/components/ui/button";

/**
 * Prints only the bench sheets of the Shift this button sits in: it marks that Shift's section and the page,
 * and the print styles in globals.css hide every other Shift until printing is done.
 */
export function PrintShiftButton({ shiftName }: { shiftName: string }) {
  function print(event: MouseEvent<HTMLButtonElement>) {
    const section = event.currentTarget.closest<HTMLElement>("[data-shift-sheets]");
    if (!section) return;
    const root = document.documentElement;
    const done = () => {
      delete root.dataset.printOneShift;
      delete section.dataset.printing;
    };
    root.dataset.printOneShift = "";
    section.dataset.printing = "";
    window.addEventListener("afterprint", done, { once: true });
    window.print();
  }

  return (
    <Button type="button" variant="outline" size="sm" data-print="hide" onClick={print}>
      <PrinterIcon aria-hidden />
      Print {shiftName}
    </Button>
  );
}
