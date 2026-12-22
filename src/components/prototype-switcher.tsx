"use client";

// PROTOTYPE: floating bar for flipping between UI variants via ?variant=.
// Lives only on prototype/* branches; never merge it into main.

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect } from "react";

export type PrototypeVariant = { key: string; name: string };

export function PrototypeSwitcher({ variants, current }: { variants: PrototypeVariant[]; current: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const index = Math.max(
    0,
    variants.findIndex((v) => v.key === current),
  );

  const go = useCallback(
    (step: number) => {
      const next = variants[(index + step + variants.length) % variants.length];
      const params = new URLSearchParams(searchParams.toString());
      params.set("variant", next.key);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [index, variants, searchParams, pathname, router],
  );

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.closest("input, textarea, select, [contenteditable]") || target.isContentEditable)) return;
      if (event.key === "ArrowLeft") go(-1);
      if (event.key === "ArrowRight") go(1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  if (process.env.NODE_ENV === "production") return null;
  const variant = variants[index];

  return (
    <div className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border-2 border-foreground bg-foreground px-2 py-1 text-sm text-background shadow-lg print:hidden">
      <button type="button" onClick={() => go(-1)} aria-label="Previous variant" className="rounded-full p-1.5 hover:bg-background/20">
        <ChevronLeftIcon className="size-4" aria-hidden />
      </button>
      <span className="min-w-56 text-center font-medium">
        PROTOTYPE · {variant.key} ({variant.name}) · {index + 1}/{variants.length}
      </span>
      <button type="button" onClick={() => go(1)} aria-label="Next variant" className="rounded-full p-1.5 hover:bg-background/20">
        <ChevronRightIcon className="size-4" aria-hidden />
      </button>
    </div>
  );
}
