import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { getOrganization } from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";

export default async function HomePage() {
  const organization = await getOrganization(await requirePageContext());
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <h1>{organization.name}</h1>
      </CardHeader>
      <CardContent>
        <p className="text-muted-foreground">
          Timezone: <span className="text-foreground">{organization.timezone}</span>
        </p>
      </CardContent>
    </Card>
  );
}
