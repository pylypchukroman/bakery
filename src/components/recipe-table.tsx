import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { RecipeLine } from "@/server/recipes/values";

/** A Recipe's lines as entered, read-only. No lines: "No Recipe yet". */
export function RecipeTable({ lines }: { lines: RecipeLine[] }) {
  if (lines.length === 0) return <p className="text-muted-foreground">No Recipe yet.</p>;
  return (
    <Table className="w-fit">
      <TableHeader>
        <TableRow>
          <TableHead>Component</TableHead>
          <TableHead className="text-right">Quantity</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((line) => (
          <TableRow key={`${line.componentKind}:${line.componentId}`}>
            <TableCell>{line.name}</TableCell>
            <TableCell className="text-right tabular-nums">
              {line.quantity} {line.entryUnit}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
