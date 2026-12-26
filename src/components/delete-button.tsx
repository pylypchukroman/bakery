"use client";

import { startTransition, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/dialog";

/**
 * A Delete button that first asks "Delete ‹name›?" and says it can't be undone; Delete then
 * posts the id to the action. The action's refusal is shown by the caller, next to the row.
 */
export function DeleteButton({
  id,
  name,
  explanation,
  action,
  pending,
}: {
  id: string;
  name: string;
  explanation: string;
  action: (form: FormData) => void;
  pending: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  function confirm() {
    const form = new FormData();
    form.set("id", id);
    startTransition(() => action(form));
  }
  return (
    <>
      <Button type="button" variant="outline" disabled={pending} onClick={() => setConfirming(true)}>
        Delete
      </Button>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
          <AlertDialogDescription>{explanation} This can&apos;t be undone.</AlertDialogDescription>
          <div className="flex justify-end gap-2">
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={confirm}>Delete</AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
