import { Badge } from "@/components/ui/badge";

/** Active or Inactive, as a word (not colour alone). */
export function ActiveBadge({ active }: { active: boolean }) {
  return <Badge variant={active ? "secondary" : "outline"}>{active ? "Active" : "Inactive"}</Badge>;
}
