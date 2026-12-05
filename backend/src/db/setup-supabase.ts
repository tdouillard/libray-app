import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.join(here, "..", "..");
const repoRoot = path.join(backendRoot, "..");
const schemaFile = path.join(repoRoot, "supabase", "schema.sql");

/* Minimal .env reader (KEY=value) for the repo-root .env; process env wins. Same variable names as expense-split. */
function loadEnv(): Record<string, string | undefined> {
  const out: Record<string, string> = {};
  const file = path.join(repoRoot, ".env");
  if (existsSync(file)) {
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (m && !line.trim().startsWith("#")) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
  return { ...out, ...process.env };
}

/* Applies supabase/schema.sql (schema `library`) to the shared Supabase project ("project A"): point SUPABASE_URL and the
   SUPABASE_DB_* variables at that project. The platform schema (infra: ciam.sql, shared.sql) must be applied first. */
async function main() {
  const env = loadEnv();
  if (!env.SUPABASE_URL || !env.SUPABASE_DB_PASSWORD) {
    throw new Error("SUPABASE_URL and SUPABASE_DB_PASSWORD are required (repo-root .env)");
  }
  const ref = new URL(env.SUPABASE_URL).hostname.split(".")[0];
  // The host may carry its port ("host:6543").
  const [host, hostPort] = (env.SUPABASE_DB_HOST || env.SUPABASE_HOST || `db.${ref}.supabase.co`).split(":");
  const client = new pg.Client({
    host,
    port: Number(env.SUPABASE_DB_PORT) || Number(hostPort) || 5432,
    user: env.SUPABASE_DB_USER || env.SUPABASE_USER || "postgres",
    password: env.SUPABASE_DB_PASSWORD,
    database: "postgres",
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    await client.query(readFileSync(schemaFile, "utf8"));
    console.log("Library schema ready");

    // ADMIN_EMAILS (comma separated) lists the accounts that get the admin scan log: a `library` admin rule in the
    // platform access tables (ciam.user_app_access), replacing the old public.admins. Idempotent.
    const emails = (env.ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
    if (emails.length > 0) {
      const { rowCount } = await client.query(
        "insert into ciam.user_app_access (user_id, app_id, effect, role) select id, 'library', 'allow', 'admin' from auth.users where lower(email) = any($1) on conflict (user_id, app_id) do update set effect = 'allow', role = 'admin', expires_at = null",
        [emails]
      );
      const known = await client.query("select count(*)::int as n from auth.users where lower(email) = any($1)", [emails]);
      console.log(`Admins: ${rowCount} added, ${known.rows[0].n}/${emails.length} email(s) match an existing account`);
    }
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
