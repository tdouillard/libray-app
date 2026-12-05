import { SupabaseClient, issuedBy } from "./supabase";

const b64url = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const token = (iss: string) => `${b64url({ alg: "HS256" })}.${b64url({ iss, sub: "u1", exp: 9999999999 })}.sig`;

function storageWith(session: unknown) {
  const map = new Map<string, string>([["libray.session", JSON.stringify(session)]]);
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}
const session = (access_token: string) => ({ access_token, refresh_token: "rt", expires_at: 9999999999, user: { id: "u1" } });

describe("issuedBy", () => {
  it("matches the project's auth issuer", () => {
    expect(issuedBy(token("https://aaa.supabase.co/auth/v1"), "https://aaa.supabase.co")).toBe(true);
    expect(issuedBy(token("https://aaa.supabase.co/auth/v1"), "https://aaa.supabase.co/")).toBe(true);
  });
  it("rejects a token from another project", () => {
    expect(issuedBy(token("https://bbb.supabase.co/auth/v1"), "https://aaa.supabase.co")).toBe(false);
  });
  it("keeps tokens it cannot read, and refuses a missing token", () => {
    expect(issuedBy("at", "https://aaa.supabase.co")).toBe(true);
    expect(issuedBy(undefined, "https://aaa.supabase.co")).toBe(false);
  });
});

describe("saved session from another project", () => {
  it("is dropped at start-up so the user signs in again", () => {
    const storage = storageWith(session(token("https://old.supabase.co/auth/v1")));
    const client = new SupabaseClient({ url: "https://new.supabase.co", key: "k", storage, fetchFn: vi.fn() });
    expect(client.user).toBeNull();
    expect(storage.map.has("libray.session")).toBe(false);
  });

  it("is kept when it belongs to this project", () => {
    const storage = storageWith(session(token("https://new.supabase.co/auth/v1")));
    const client = new SupabaseClient({ url: "https://new.supabase.co", key: "k", storage, fetchFn: vi.fn() });
    expect(client.user).toEqual({ id: "u1" });
    expect(storage.map.has("libray.session")).toBe(true);
  });
});
