"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { ImportBatch, OrderSheetPreview } from "@/server/orders";
import { importSheetAction, previewSheetAction } from "./actions";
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
    <section>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send("preview");
        }}
        style={{ display: "flex", gap: "1rem", alignItems: "center" }}
      >
        <input
          type="file"
          name="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setPreview(null);
            setImported(null);
            setError(null);
          }}
        />
        <button type="submit" disabled={!file || pending}>
          Preview
        </button>
      </form>

      {error && <p role="alert">{error}</p>}
      {imported && (
        <p role="status">
          Imported {imported.fileName}: {imported.created} created, {imported.replaced} replaced,{" "}
          {imported.unchanged} unchanged. <Link href="/orders">See Orders</Link>
        </p>
      )}
      {preview && (
        <PreviewView
          preview={preview}
          unknownNames={<UnknownNames preview={preview} targets={targets} onMatched={() => send("preview")} />}
        />
      )}
      {preview?.canImport && (
        <button type="button" disabled={pending} onClick={() => send("import")}>
          Confirm import
        </button>
      )}
    </section>
  );
}

function PreviewView({ preview, unknownNames }: { preview: OrderSheetPreview; unknownNames: React.ReactNode }) {
  return (
    <div>
      <h2>Preview of {preview.fileName}</h2>
      {preview.fileErrors.map((message) => (
        <p key={message} role="alert">
          {message}
        </p>
      ))}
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
        <div role="alert">
          <p>These Orders were changed by hand and will be replaced by the sheet:</p>
          <ul>
            {preview.handEditedReplaced.map((o) => (
              <li key={o.orderId}>
                <Link href={`/orders/${o.orderId}`}>
                  {o.customer.name}, {o.deliveryDate}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {unknownNames}
      {preview.rowErrors.length > 0 && (
        <div role="alert">
          <p>Rows with problems:</p>
          <ul>
            {preview.rowErrors.map((e, i) => (
              <li key={i}>
                Row {e.row}
                {e.column && <> ({e.column})</>}: {e.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {preview.orderErrors.length > 0 && (
        <div role="alert">
          <p>Orders with problems:</p>
          <ul>
            {preview.orderErrors.map((e, i) => (
              <li key={i}>
                {e.customer}, {e.deliveryDate} (rows {e.rows.join(", ")}): {e.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
