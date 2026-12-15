// @ts-check
// How the hub reaches its Postgres database (POSTGRES-PLAN.md section 5), for both the hub's pool and
// migrate.mjs: HUB_DATABASE_URL, HUB_DATABASE_CA_CERT (DigitalOcean's project CA, PEM) and
// HUB_PG_POOL_MAX, parsed once with zod. A missing or bad value stops start-up with the variable's
// name, never its value. TLS is always verified against the CA for a non-local host: pg treats
// sslmode=require as verify-full, and an sslmode in the URL would override the `ssl` option, so it is
// taken out of the URL and the CA is passed as ssl.ca.
import { z } from "zod";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1", ""]);
const SSL_PARAMS = ["sslmode", "sslrootcert", "sslcert", "sslkey", "ssl", "uselibpqcompat"];

const databaseUrl = z
  .string({ error: "is not set" })
  .trim()
  .superRefine((value, ctx) => {
    /** @param {string} message */
    const fail = (message) => ctx.addIssue({ code: "custom", message });
    if (value === "") return fail("is empty");
    if (!URL.canParse(value)) return fail("is not a URL");
    const url = new URL(value);
    if (!/^postgres(ql)?:$/.test(url.protocol))
      return fail("must start with postgres:// or postgresql://");
    const sslmode = url.searchParams.get("sslmode") ?? "";
    if (!LOCAL_HOSTS.has(url.hostname) && !/^(require|verify-ca|verify-full)$/.test(sslmode))
      fail("must set sslmode=require (or verify-ca/verify-full) for a non-local host");
  });

const schema = z
  .object({
    HUB_DATABASE_URL: databaseUrl,
    HUB_DATABASE_CA_CERT: z.string().trim().optional(),
    HUB_PG_POOL_MAX: z.coerce.number().int().min(1).max(10).default(3),
  })
  .superRefine((env, ctx) => {
    if (!URL.canParse(env.HUB_DATABASE_URL)) return;
    const local = LOCAL_HOSTS.has(new URL(env.HUB_DATABASE_URL).hostname);
    if (!local && !env.HUB_DATABASE_CA_CERT)
      ctx.addIssue({
        code: "custom",
        path: ["HUB_DATABASE_CA_CERT"],
        message: "is not set (the database's CA certificate, PEM, is needed for a non-local host)",
      });
    else if (env.HUB_DATABASE_CA_CERT && !env.HUB_DATABASE_CA_CERT.includes("BEGIN CERTIFICATE"))
      ctx.addIssue({
        code: "custom",
        path: ["HUB_DATABASE_CA_CERT"],
        message: "is not a PEM certificate",
      });
  });

/**
 * The connection settings from the environment: { connectionString, ssl, poolMax }.
 * @param {Record<string, string | undefined>} env
 * @param {string} [who] the prefix of the error message
 */
export function databaseEnv(env, who = "hub database") {
  const parsed = schema.safeParse({
    HUB_DATABASE_URL: env.HUB_DATABASE_URL,
    HUB_DATABASE_CA_CERT: env.HUB_DATABASE_CA_CERT || undefined,
    HUB_PG_POOL_MAX: env.HUB_PG_POOL_MAX || undefined,
  });
  if (!parsed.success) {
    const reasons = parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`);
    throw new Error(`${who}: ${reasons.join("; ")}`);
  }
  const url = new URL(parsed.data.HUB_DATABASE_URL);
  const local = LOCAL_HOSTS.has(url.hostname);
  const ca = parsed.data.HUB_DATABASE_CA_CERT;
  const wantsTls = !local || Boolean(url.searchParams.get("sslmode"));
  for (const name of SSL_PARAMS) url.searchParams.delete(name);
  return {
    connectionString: url.toString(),
    /** @type {false | { ca?: string, rejectUnauthorized: true }} */
    ssl: wantsTls ? { ...(ca ? { ca } : {}), rejectUnauthorized: true } : false,
    poolMax: parsed.data.HUB_PG_POOL_MAX,
  };
}

/**
 * The hub's pool settings (section 5): at most HUB_PG_POOL_MAX connections, idle ones closed.
 * @param {ReturnType<typeof databaseEnv>} settings
 */
export function poolConfig(settings) {
  return {
    connectionString: settings.connectionString,
    ssl: settings.ssl,
    max: settings.poolMax,
    application_name: "t3-fleet-hub",
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    idle_in_transaction_session_timeout: 15_000,
  };
}
