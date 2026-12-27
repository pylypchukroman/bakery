import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import { Field } from "@/components/field";
import { StatusText } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { addDays, isRealDate, todayIn } from "@/server/dates";
import { getOrganization } from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";
import { getProductionPlan, STAGE_TYPE_NAMES, type PlanLine, type PlanShift } from "@/server/production";
import { param } from "../orders/dates";
import { dayLabel, fullDate } from "../orders/inbox";
import { PrintShiftButton } from "./print-shift-button";

/** The Production Plan for one work date (`?date=`, today by default): each active Shift's bench sheets. */
export default async function ProductionPage({ searchParams }: PageProps<"/production">) {
  const ctx = await requirePageContext();
  const today = todayIn((await getOrganization(ctx)).timezone);
  const asked = param((await searchParams).date);
  const date = asked && isRealDate(asked) ? asked : today;
  const plan = await getProductionPlan(ctx, date);

  return (
    <>
      <h1 data-print="hide">Production</h1>
      <div data-print="hide" className="flex flex-wrap items-end gap-3">
        <nav aria-label="Work date" className="flex items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`/production?date=${addDays(date, -1)}`}>
              <ChevronLeftIcon aria-hidden />
              Previous
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={`/production?date=${addDays(date, 1)}`}>
              Next
              <ChevronRightIcon aria-hidden />
            </Link>
          </Button>
          {date !== today && (
            <Button asChild variant="ghost" size="sm">
              <Link href="/production">Today</Link>
            </Button>
          )}
        </nav>
        <form action="/production" className="flex items-end gap-2">
          <Field label="Work date">
            <Input type="date" name="date" defaultValue={date} required className="w-auto" />
          </Field>
          <Button type="submit" variant="outline">
            Show
          </Button>
        </form>
      </div>
      <h2 data-print="hide">{fullDate(date)}</h2>
      <p data-print="hide" className="text-muted-foreground">
        Calculated from today&apos;s Orders, Forecast and setup{date < today ? ", so a past date isn't a record of what was made" : ""}.
        Pieces are Demand plus the Production Buffer, rounded up. A line is final once the Order Cutoff has passed
        for every Delivery Date behind it.
      </p>
      {plan.warnings.length > 0 && (
        <div role="status" data-print="hide" className="flex flex-col gap-1">
          {plan.warnings.map((w) => (
            <StatusText key={w.productId} tone="warning">
              {w.name} has Demand but no stages, so the plan makes it nowhere.
            </StatusText>
          ))}
        </div>
      )}
      {plan.shifts.length === 0 ? (
        <p>
          No active Shift yet. <Link href="/settings">Add a Shift in Settings</Link>.
        </p>
      ) : (
        plan.shifts.map((shift) => <ShiftSheets key={shift.shiftId} date={date} shift={shift} />)
      )}
    </>
  );
}

/**
 * One Shift's bench sheets. On paper each Shift is headed with the work date and its name; the Print button
 * prints this section alone (see the print styles in globals.css, which apply to every sheet in it).
 */
function ShiftSheets({ date, shift }: { date: string; shift: PlanShift }) {
  return (
    <section aria-label={`${shift.name} Shift`} data-shift-sheets className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>
          <span className="hidden print:inline">{fullDate(date)} · </span>
          {shift.name} <span className="text-muted-foreground tabular-nums">{shift.startTime}–{shift.endTime}</span>
        </h2>
        <PrintShiftButton shiftName={shift.name} />
      </div>
      {shift.mix.length > 0 && <Sheet title="Mix sheet" lines={shift.mix} />}
      <Sheet title="Shape sheet" lines={shift.shape} />
      <Sheet title="Bake sheet" lines={shift.bake} />
    </section>
  );
}

function Sheet({ title, lines }: { title: string; lines: PlanLine[] }) {
  return (
    <div className="flex flex-col gap-1">
      <h3>{title}</h3>
      {lines.length === 0 ? (
        <p className="text-muted-foreground">Nothing.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead>Stage</TableHead>
              <TableHead className="text-right">Pieces</TableHead>
              <TableHead>Trays</TableHead>
              <TableHead>For</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Note</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((line, i) => (
              <TableRow key={i}>
                <TableCell>{line.name}</TableCell>
                <TableCell>{STAGE_TYPE_NAMES[line.stageType]}</TableCell>
                <TableCell className="text-right tabular-nums">{line.quantity}</TableCell>
                <TableCell className="tabular-nums">{traysText(line)}</TableCell>
                <TableCell>{line.deliveryDates.map(dayLabel).join(", ")}</TableCell>
                <TableCell>{line.final ? "Final" : "Includes Forecast"}</TableCell>
                <TableCell>{line.note}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

/** "4 trays, last tray 11", "4 trays" when they're all full, or nothing without pieces per tray. */
function traysText(line: PlanLine): string {
  if (!line.trays) return "";
  const { count, perTray, lastTray } = line.trays;
  const trays = `${count} tray${count === 1 ? "" : "s"}`;
  return lastTray === perTray ? trays : `${trays}, last tray ${lastTray}`;
}
