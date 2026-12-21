import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements, ownerAc } from "better-auth/plugins/organization/access";
import { getDb } from "./db/client";
import * as schema from "./db/schema";

// Better Auth's own permissions cover only its organization endpoints (members,
// invitations). Bakery permissions are checked in the domain modules.
const ac = createAccessControl(defaultStatements);
const roles = {
  org_admin: ac.newRole(ownerAc.statements),
  production: ac.newRole({}),
  baker: ac.newRole({}),
};

function createAuth() {
  return betterAuth({
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        organization: schema.organization,
        member: schema.member,
        invitation: schema.invitation,
      },
    }),
    emailAndPassword: { enabled: true, disableSignUp: true },
    plugins: [
      organization({
        ac,
        roles,
        creatorRole: "org_admin",
        allowUserToCreateOrganization: false,
      }),
      nextCookies(),
    ],
  });
}

let instance: ReturnType<typeof createAuth> | undefined;

export function getAuth() {
  instance ??= createAuth();
  return instance;
}
