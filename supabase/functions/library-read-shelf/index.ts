// Entry point of the Edge Function. The logic is in handler.ts; this file only reads the secrets and serves it.
// SUPABASE_URL is set by Supabase. ANTHROPIC_API_KEY is set with `npx supabase secrets set` (docs/platform.md).
import { handle } from "./handler.ts";

Deno.serve((request) =>
  handle(request, {
    supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
    anthropicKey: Deno.env.get("ANTHROPIC_API_KEY") ?? "",
  }),
);
