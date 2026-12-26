import { StatusText } from "@/components/status";

/** Every problem a refused save listed, one per line, above the form. Nothing when there are none. */
export function ProblemList({ problems }: { problems: string[] | null }) {
  if (!problems || problems.length === 0) return null;
  return (
    <div role="alert" className="flex flex-col gap-1">
      {problems.map((problem) => (
        <StatusText key={problem} tone="error">
          {problem}
        </StatusText>
      ))}
    </div>
  );
}
