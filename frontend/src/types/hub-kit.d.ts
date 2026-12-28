/* Types of the Hub kit (`hub/kit`, installed from the Hub repository, tag kit-v0.5.0). The kit is plain JavaScript;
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

  /* Language and theme (kit/prefs.js). */
  export const LANGS: readonly ("en" | "fr" | "de")[];
  export const THEMES: readonly ("light" | "dark")[];
  export type HubLang = "en" | "fr" | "de";
  export type HubTheme = "light" | "dark";
  export const LANG_KEY: string;
  export const THEME_KEY: string;
  export function validLang(value: unknown): HubLang | null;
  export function validTheme(value: unknown): HubTheme | null;
  export function languageFromUser(user: HubUser | null | undefined): HubLang | null;
  export function getLang(user?: HubUser | null): HubLang;
  export function setLang(lang: string): HubLang;
  export function getTheme(): HubTheme;
  export function setTheme(theme: string): HubTheme;
  export function applyTheme(): HubTheme;
  export function applyLang(user?: HubUser | null): HubLang;
  export function onPrefsChange(callback: (prefs: { lang: HubLang; theme: HubTheme }) => void): () => void;

  /* Custom elements (kit/elements/index.js). */
  export function defineHubElements(): boolean;

  /* The changelog rules of the "What's new" panel (kit/changelog.js). */
  export interface ChangelogEntry {
    heading: string;
    version: string | null;
    numbers: number[] | null;
    date: string | null;
    body: string;
  }
  export interface ChangelogSection {
    kind: "new" | "fixed";
    items: string[];
  }
  export function parseChangelog(text: string): ChangelogEntry[];
  export function changelogSections(entry: ChangelogEntry): ChangelogSection[];
  /* The lists of a version in its translation: for each English section, the translated items when the translation has the same
     version and that section with the same number of items; otherwise the English items (translated: false). */
  export interface TranslatedSection extends ChangelogSection {
    translated: boolean;
  }
  export function translatedSections(entry: ChangelogEntry, translatedEntry?: ChangelogEntry | null): TranslatedSection[];
  /* The URL of a language's changelog next to src: CHANGELOG.md -> CHANGELOG.fr.md. null when src does not end in .md. */
  export function changelogTranslationUrl(src: string, lang: string): string | null;

  /* App settings (kit/settings-schema.js). */
  export type Label = string | { en?: string; fr?: string; de?: string };
  export type FieldType = "toggle" | "select" | "segmented" | "number" | "text" | "color";
  export interface FieldOption {
    value: string | number;
    label?: Label;
  }
  export interface SettingField {
    key: string;
    type: FieldType;
    label?: Label;
    hint?: Label;
    default?: unknown;
    options?: (FieldOption | string | number)[];
    min?: number;
    max?: number;
    step?: number;
    maxLength?: number;
    required?: boolean;
    validate?: (value: unknown) => string | null;
  }
  export interface SettingsSectionContext {
    lang: HubLang;
    values: Record<string, unknown>;
    set: (key: string, value: unknown) => Promise<boolean>;
    auth: HubAuth | null;
    element: HTMLElement;
  }
  export interface SettingsSection {
    id: string;
    title: Label;
    icon?: string;
    hint?: Label;
    danger?: boolean;
    fields?: SettingField[];
    render?: (container: HTMLElement, ctx: SettingsSectionContext) => void | (() => void);
  }
  export interface SettingsConfig {
    appId: string;
    title?: Label;
    subtitle?: Label;
    account?: "link" | "none";
    preferences?: boolean | "after";
    store?: "device" | "account" | { load(): unknown; save(values: Record<string, unknown>): unknown };
    sections: SettingsSection[];
  }
  export interface NormalizedSchema {
    appId: string;
    store: unknown;
    sections: { id: string; fields: { key: string; default: unknown }[] }[];
  }
  export function normalizeSchema(config: SettingsConfig): NormalizedSchema;
  export function mergeDefaults(schema: NormalizedSchema, stored: Record<string, unknown> | null): Record<string, unknown>;
  export function createDeviceStore(
    appId: string,
    storage?: KitStorage | null,
  ): { load(): Record<string, unknown>; save(values: Record<string, unknown>): void };
  export function loadAppSettings(
    config: SettingsConfig,
    options?: { client?: SupabaseClient; storage?: KitStorage | null },
  ): Promise<Record<string, unknown>>;
}
