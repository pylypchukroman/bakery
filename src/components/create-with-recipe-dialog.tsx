"use client";

import { PlusIcon } from "lucide-react";
import Link from "next/link";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { ProblemList } from "@/components/problem-list";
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

/** What a create-with-Recipe action reports: the new item's name, or every problem with what was entered. */
export type CreateResult = { created: string } | { problems: string[] };

/**
 * A button that opens a pop-up for creating an item together with its whole Recipe
 * (New Prep, New Product). `children` are the form's fields; `action` gets them as
 * FormData. A refusal lists its problems and keeps every entry; success closes the
 * pop-up and shows "‹name› created" next to the button. Once anything has been typed,
 * Cancel, Esc and a click outside ask "Discard this Recipe?" first.
 */
export function CreateWithRecipeDialog({
  label,
  title,
  description,
  action,
  children,
}: {
  label: string;
  title: string;
  description?: ReactNode;
  action: (form: FormData) => Promise<CreateResult>;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problems, setProblems] = useState<string[] | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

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
export function MissingComponentLink() {
  return (
    <p className="text-sm text-muted-foreground">
      Missing something?{" "}
      <Link href="/stock" target="_blank" rel="noopener">
        Add it on Stock
      </Link>
    </p>
  );
}
