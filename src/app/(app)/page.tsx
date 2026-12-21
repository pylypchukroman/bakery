import { getOrganization } from "@/server/organizations";
import { requirePageContext } from "@/server/page-context";

export default async function HomePage() {
  const organization = await getOrganization(await requirePageContext());
  return (
    <>
      <h1>{organization.name}</h1>
      <p>Timezone: {organization.timezone}</p>
    </>
  );
}
