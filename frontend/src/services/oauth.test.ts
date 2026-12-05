import { authorizeUrl, callbackRedirectUri, challengeFor, createVerifier, currentReturnTo, isOAuthCallbackPath, safeReturnTo } from "./oauth";
import { base64url } from "./base64url";

describe("PKCE", () => {
  it("S256 challenge matches the RFC 7636 appendix B example", async () => {
    expect(await challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("makes 86-character base64url verifiers from random bytes", () => {
    const verifier = createVerifier();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{86}$/);
    expect(createVerifier()).not.toBe(verifier);
  });

  it("encodes base64url without +, / or padding", () => {
    expect(base64url(new Uint8Array([251, 255, 191]))).toBe("-_-_");
    expect(base64url(new Uint8Array([1]))).toBe("AQ");
  });
});

describe("authorize URL", () => {
  it("carries the PKCE challenge, state and the app's callback", () => {
    const url = new URL(
      authorizeUrl({
        supabaseUrl: "https://abc.supabase.co/",
        clientId: "library-client",
        redirectUri: "https://library.tdouillard.fr/auth/callback",
        state: "st-1",
        challenge: "chal",
      })
    );
    expect(url.origin + url.pathname).toBe("https://abc.supabase.co/auth/v1/oauth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "library-client",
      redirect_uri: "https://library.tdouillard.fr/auth/callback",
      state: "st-1",
      code_challenge: "chal",
      code_challenge_method: "S256",
    });
  });

  it("uses the page origin plus /auth/callback as the redirect URI", () => {
    expect(callbackRedirectUri("http://localhost:5173")).toBe("http://localhost:5173/auth/callback");
  });
});

describe("return path", () => {
  it("keeps in-app paths and sends anything that leaves the app back to /", () => {
    expect(safeReturnTo("/collections?x=1")).toBe("/collections?x=1");
    for (const bad of ["https://evil.example/", "//evil.example", "/\\evil.example", "collections", "/auth/callback?code=1", undefined]) {
      expect(safeReturnTo(bad)).toBe("/");
    }
  });

  it("is the current path relative to the Vite base, with its query", () => {
    expect(currentReturnTo({ pathname: "/collections", search: "?a=1" }, "/")).toBe("/collections?a=1");
    expect(currentReturnTo({ pathname: "/app/books", search: "" }, "/app/")).toBe("/books");
    expect(currentReturnTo({ pathname: "/auth/callback", search: "" }, "/")).toBe("/");
  });

  it("recognises the callback route under the base", () => {
    expect(isOAuthCallbackPath("/auth/callback", "/")).toBe(true);
    expect(isOAuthCallbackPath("/auth/callback/", "/")).toBe(true);
    expect(isOAuthCallbackPath("/app/auth/callback", "/app/")).toBe(true);
    expect(isOAuthCallbackPath("/auth/callback", "/app/")).toBe(false);
    expect(isOAuthCallbackPath("/", "/")).toBe(false);
  });
});
