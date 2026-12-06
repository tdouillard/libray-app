/* Types of the Hub kit (`hub/kit`, installed from the Hub repository, tag kit-v0.2.x). The kit is plain JavaScript;
   these declarations describe the parts this app uses. See the kit's README for the behaviour. */
declare module "hub/kit" {
  export interface HubUser {
    id: string;
    email?: string;
    new_email?: string;
    user_metadata?: Record<string, unknown> & { username?: string; language?: string };
  }

  export interface HubSession {
    access_token: string;
    refresh_token: string;
    expires_at: number;
    user: HubUser;
    via?: string;
  }

  export interface KitStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  }

  export const DEFAULT_HUB_URL: string;

  export class ApiError extends Error {
    status: number;
    code: string;
    constructor(message: string, status?: number, code?: string);
  }

  export function profileHeaders(method: string, schema?: string | null): Record<string, string>;
  export function decodeJwtPayload(token: string | null | undefined): Record<string, unknown> | null;
  export function appAccessOf(token: string | null | undefined): Record<string, string>;
  export function hasApp(token: string | null | undefined, appId?: string): boolean;
  export function roleOf(token: string | null | undefined, appId?: string): string;

  export interface RestInit {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
    schema?: string | null;
  }

  export class SupabaseClient {
    constructor(options: {
      url: string;
      key: string;
      schema?: string;
      oauthClientId?: string;
      storageKey?: string;
      storage?: KitStorage | null;
      fetchFn?: typeof fetch;
      now?: () => number;
    });
    readonly url: string;
    readonly key: string;
    readonly storageKey: string;
    readonly storage: KitStorage | null;
    readonly oauthClientId: string;
    /* Plain fields in the kit: the session is also written to `storage` by the kit itself. */
    session: HubSession | null;
    readonly user: HubUser | null;
    readonly email: string;
    rest(path: string, init?: RestInit): Promise<any>;
    accessToken(): Promise<string>;
    exchangeCode(options: { code: string; verifier: string; redirectUri: string }): Promise<HubUser | null>;
    signOut(): Promise<void>;
    forgetSession(): void;
  }

  export interface AuthOptions {
    hubUrl?: string;
    appId?: string;
    location?: Pick<Location, "origin" | "pathname" | "search" | "hash" | "assign">;
    sessionStore?: KitStorage;
    base?: string;
    oauthStorageKey?: string;
  }

  export interface HubAuth {
    readonly hubUrl: string;
    readonly appId: string;
    readonly ssoEnabled: boolean;
    readonly user: HubUser | null;
    readonly signedIn: boolean;
    readonly displayName: string;
    readonly email: string;
    readonly hasAccess: boolean;
    readonly role: string;
    signIn(): Promise<void>;
    signOut(): Promise<void>;
    accountUrl(returnTo?: string): string;
  }

  export function createAuth(client: SupabaseClient, options?: AuthOptions): HubAuth;
}
