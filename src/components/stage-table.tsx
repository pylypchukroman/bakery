import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { STAGE_TYPE_NAMES, type StageType } from "@/server/production/values";

/** A Product's or Prep's stages as saved, read-only. */
export function StageTable({
  stages,
}: {
  stages: { type: StageType; daysBefore: number; shiftName: string; note: string | null }[];
}) {
  if (stages.length === 0) return <p className="text-muted-foreground">No stages yet.</p>;
  return (
    <Table className="w-fit">
      <TableHeader>
        <TableRow>
          <TableHead>Stage</TableHead>
          <TableHead>Days before</TableHead>
          <TableHead>Shift</TableHead>
          <TableHead>Note</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {stages.map((s, i) => (
          <TableRow key={i}>
            <TableCell>{STAGE_TYPE_NAMES[s.type]}</TableCell>
            <TableCell className="tabular-nums">{s.daysBefore}</TableCell>
            <TableCell>{s.shiftName}</TableCell>
            <TableCell>{s.note}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
