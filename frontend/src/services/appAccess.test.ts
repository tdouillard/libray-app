import { appAccessOf, decodeJwtPayload, hasApp, isAppAdmin } from "./appAccess";

const b64url = (value: unknown) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const jwt = (payload: unknown) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url(payload)}.signature`;

describe("app access from the token", () => {
  it("decodes the payload of a JWT, including non-ASCII text", () => {
    expect(decodeJwtPayload(jwt({ sub: "u1", email: "zoé@example.com" }))?.email).toBe("zoé@example.com");
  });

  it("reads the app_access claim, one key per app", () => {
    const access = appAccessOf(jwt({ app_access: { library: "admin", expenses: "member" } }));
    expect(access).toEqual({ library: "admin", expenses: "member" });
    expect(hasApp(access)).toBe(true);
    expect(isAppAdmin(access)).toBe(true);
    expect(isAppAdmin({ library: "member" })).toBe(false);
    expect(hasApp({ expenses: "member" })).toBe(false);
  });

  it("no claim, a malformed token or a claim that is not an object gives no access", () => {
    expect(appAccessOf(jwt({ sub: "u1" }))).toEqual({});
    expect(appAccessOf("not-a-token")).toEqual({});
    expect(appAccessOf(undefined)).toEqual({});
    expect(appAccessOf(jwt({ app_access: ["library"] }))).toEqual({});
    expect(decodeJwtPayload("a.!!!.c")).toBeNull();
  });

  it("decodes every base64url padding length", () => {
    for (let n = 0; n < 8; n++) {
      const payload = { app_access: { library: "admin" }, note: "?".repeat(n) + "~~" };
      expect(decodeJwtPayload(jwt(payload))).toEqual(payload);
    }
  });
});
