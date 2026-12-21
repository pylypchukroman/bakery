import postgres from "postgres";

/** Server-level connection used only to create and drop throwaway test databases. */
export const ADMIN_URL =
  process.env.TEST_DATABASE_ADMIN_URL ?? "postgres://bakery:bakery@localhost:54329/postgres";

export function databaseUrl(name: string) {
  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  return url.toString();
}

export function adminSql() {
  return postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
}

export function randomId() {
  return Math.random().toString(36).slice(2, 8);
}

/**
 * Throwaway database names: `bakery_test_<unix time>_<run id>_<suffix>`. The run
 * id lets a run drop everything it created; the time lets any run drop
 * databases left behind by a crashed one.
 */
export function throwawayName(runId: string, suffix: string) {
  return `bakery_test_${Math.floor(Date.now() / 1000)}_${runId}_${suffix}`;
}
