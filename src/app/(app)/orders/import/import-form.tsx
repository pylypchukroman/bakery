"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { ImportBatch, OrderSheetPreview } from "@/server/orders";
import { StatusPanel, StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { importSheetAction, previewSheetAction } from "./actions";
import { PreviewErrors } from "./preview-errors";
import { UnknownNames, type MatchTargets } from "./unknown-names";

/** Upload → preview → confirm. The chosen file is kept here so the confirm step sends the same bytes. */
export function ImportForm({ targets }: { targets: MatchTargets }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<OrderSheetPreview | null>(null);
  const [imported, setImported] = useState<ImportBatch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const send = (action: "preview" | "import") => {
    if (!file) return;
    const form = new FormData();
    form.set("file", file);
    setError(null);
    startTransition(async () => {
      if (action === "preview") {
        const result = await previewSheetAction(form);
        if ("error" in result) setError(result.error);
        else setPreview(result.preview);
      } else {
        const result = await importSheetAction(form);
        if ("error" in result) setError(result.error);
        else {
          setImported(result.imported);
          setPreview(null);
        }
      }
    });
  };

  return (
    <section className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send("preview");
        }}
        className="flex flex-wrap items-center gap-3"
      >
        <Input
          type="file"
          name="file"
          aria-label="Order Sheet"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="w-auto max-w-full"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setPreview(null);
            setImported(null);
            setError(null);
          }}
        />
        <Button type="submit" variant="secondary" disabled={!file || pending}>
          Preview
        </Button>
      </form>

      {error && (
        <StatusText tone="error" role="alert">
          {error}
        </StatusText>
      )}
      {imported && (
        <StatusText tone="success" role="status">
          Imported {imported.fileName}: {imported.created} created, {imported.replaced} replaced,{" "}
          {imported.unchanged} unchanged. <Link href="/orders">See Orders</Link>
        </StatusText>
      )}
      {preview && (
        <PreviewView
          preview={preview}
          unknownNames={<UnknownNames preview={preview} targets={targets} onMatched={() => send("preview")} />}
        />
      )}
      {preview?.canImport && (
        <Button type="button" disabled={pending} onClick={() => send("import")}>
          Confirm import
        </Button>
      )}
    </section>
  );
}

function PreviewView({ preview, unknownNames }: { preview: OrderSheetPreview; unknownNames: React.ReactNode }) {
  return (
    <div className="max-w-3xl space-y-3">
      <h2>Preview of {preview.fileName}</h2>
      <PreviewErrors {...preview} />
      {preview.fileErrors.length === 0 && (
        <p>
          {preview.created} Orders will be created, {preview.replaced} replaced and {preview.unchanged} left unchanged
          {preview.dateRange && (
            <>
              , covering {preview.dateRange.from} to {preview.dateRange.to}
            </>
          )}
          . Nothing is saved until you confirm.
        </p>
      )}
      {preview.handEditedReplaced.length > 0 && (
        <StatusPanel
          tone="warning"
          role="alert"
          title="Warning: these Orders were changed by hand and will be replaced by the sheet"
        >
          <ul className="list-disc pl-6">
            {preview.handEditedReplaced.map((o) => (
              <li key={o.orderId}>
                <Link href={`/orders/${o.orderId}`}>
                  {o.customer.name}, {o.deliveryDate}
                </Link>
              </li>
            ))}
          </ul>
        </StatusPanel>
      )}
      {unknownNames}
    </div>
  );
}
