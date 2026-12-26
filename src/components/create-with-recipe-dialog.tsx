"use client";

import { PlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { ProblemList } from "@/components/problem-list";
import { RecipeLinesField } from "@/components/recipe-lines-field";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { CreateResult } from "@/server/actions";
import type { RecipeComponent } from "@/server/recipes/values";

/**
 * A button that opens a pop-up for creating an item together with its whole Recipe
 * (New Prep, New Product). `children` are the item's own fields; below them come
 * `recipeHeading`, the Recipe lines picking from `components`, and a link for adding a
 * missing Stock Item. `action` gets it all as FormData. A refusal lists its problems
 * and keeps every entry; success closes the pop-up and shows "‹name› created" next to
 * the button. Once anything has been typed or a line added or removed, Cancel, Esc and
 * a click outside ask "Discard this Recipe?" first. While open, the components are
 * refreshed whenever the window regains focus, so a Stock Item added in another tab is
 * offered without losing what's been entered.
 */
export function CreateWithRecipeDialog({
  label,
  title,
  description,
  recipeHeading,
  components,
  action,
  children,
}: {
  label: string;
  title: string;
  description?: ReactNode;
  recipeHeading: string;
  components: RecipeComponent[];
  action: (form: FormData) => Promise<CreateResult>;
  children: ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problems, setProblems] = useState<string[] | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    // A refresh re-renders the page on the server and keeps this pop-up's state and entries.
    const refresh = () => router.refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [open, router]);

  const show = () => {
    setDirty(false);
    setProblems(null);
    setCreated(null);
    setOpen(true);
  };
  /** Closes straight away when nothing was typed; otherwise asks first. */
  const requestClose = () => (dirty ? setConfirming(true) : setOpen(false));
  const askFirst = (event: Event) => {
    if (!dirty) return;
    event.preventDefault();
    setConfirming(true);
  };

  // Submitted by hand, not through the form's `action`, so React never resets the fields after a refusal.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(async () => {
      const result = await action(form);
      startTransition(() => {
        if ("created" in result) {
          setOpen(false);
          setCreated(result.created);
        } else {
          setProblems(result.problems);
        }
      });
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" onClick={show}>
        <PlusIcon aria-hidden className="size-4" />
        {label}
      </Button>
      {created && (
        <StatusText tone="success" role="status" inline>
          {created} created
        </StatusText>
      )}
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : requestClose())}>
        <DialogContent onEscapeKeyDown={askFirst} onInteractOutside={askFirst}>
          <form onSubmit={submit} onInput={() => setDirty(true)} className="flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 sm:p-6">
              <DialogTitle>{title}</DialogTitle>
              {description && <DialogDescription>{description}</DialogDescription>}
              <ProblemList problems={problems} />
              <fieldset disabled={pending} className="contents">
                {children}
                <h3>{recipeHeading}</h3>
                <div className="flex flex-col items-start gap-2">
                  <RecipeLinesField lines={[]} components={components} onRowsChange={() => setDirty(true)} />
                </div>
                <MissingComponentLink />
              </fieldset>
            </div>
            <div className="flex justify-end gap-2 border-t p-4">
              <Button type="button" variant="outline" onClick={requestClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                Save
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogTitle>Discard this Recipe?</AlertDialogTitle>
          <AlertDialogDescription>Nothing you entered has been saved.</AlertDialogDescription>
          <div className="flex justify-end gap-2">
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={() => setOpen(false)}>Discard</AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Where to go for a component that isn't offered yet: a new tab, so the pop-up keeps what's been entered. */
function MissingComponentLink() {
  return (
    <p className="text-sm text-muted-foreground">
      Missing something?{" "}
      <Link href="/stock" target="_blank" rel="noopener">
        Add it on Stock
      </Link>
    </p>
  );
}
