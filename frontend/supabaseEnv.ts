import path from "path";
import { loadEnv } from "vite";

/* Browser-safe values only (project URL, publishable key, the Hub's OAuth client id and the Hub URL), read from the repo-root
   .env (same variable names as expense-split's .env) or from the process environment (CI). Never expose the whole env:
   SUPABASE_DB_PASSWORD lives in the same file. */
export function browserValues(mode: string) {
  const env = loadEnv(mode, path.resolve(__dirname, ".."), "");
  return {
    supabaseUrl: env.VITE_SUPABASE_URL || env.SUPABASE_URL || "",
    supabaseKey:
      env.VITE_SUPABASE_KEY ||
      env.SUPABASE_PUBLISHABLE_KEY ||
      env.SUPABASE_ANON_KEY ||
      env.STRIPE_PUBLISHABLE_KEY ||
      "",
    // Hub single sign-on: the OAuth client id switches it on (empty = sign-in off); the hub URL has a default in services/hub.ts.
    oauthClientId: env.VITE_OAUTH_CLIENT_ID || "",
    hubUrl: env.VITE_HUB_URL || "",
  };
}

export function supabaseDefine(mode: string) {
  const values = browserValues(mode);
  return {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(values.supabaseUrl),
    "import.meta.env.VITE_SUPABASE_KEY": JSON.stringify(values.supabaseKey),
    "import.meta.env.VITE_OAUTH_CLIENT_ID": JSON.stringify(values.oauthClientId),
    "import.meta.env.VITE_HUB_URL": JSON.stringify(values.hubUrl),
  };
}
