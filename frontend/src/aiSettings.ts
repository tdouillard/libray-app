import { useSyncExternalStore } from "react";
import type { AiModel } from "../../supabase/functions/library-read-shelf/claude";
import { hub, onSessionChange } from "./services/hub";

/* The AI shelf reader's settings (Settings > AI reading). They stay in this browser: localStorage key "library.ai",
   never sent to the database. Every change, from this tab or from another one, reaches the subscribers. */

export interface AiSettings {
  /* Shelf photos are read by Claude instead of on the device. Off by default. */
  enabled: boolean;
  /* The user accepted the warning that photos leave the device. */
  consent: boolean;
  /* "shared": the library's key, on the server. "own": the user's key, kept in this browser only. */
  source: "shared" | "own";
  ownKey: string;
  model: AiModel;
}

/* Whether the app offers AI reading at all. false: no section in the settings, and photos are always read on the device,
   even for users who turned it on before. Their saved settings are kept. */
export const AI_READING_AVAILABLE: boolean = false;

export const AI_STORAGE_KEY = "library.ai";
export const DEFAULT_AI_SETTINGS: AiSettings = { enabled: false, consent: false, source: "shared", ownKey: "", model: "haiku" };

const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T =>
  options.find((option) => option === value) ?? fallback;

/* Keeps valid values only: anything else gets the default. The key is trimmed. Reading is only on with consent, so
   "enabled" can never be true without it. */
export function normaliseAiSettings(value: unknown): AiSettings {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const consent = raw.consent === true;
  return {
    enabled: raw.enabled === true && consent,
    consent,
    source: pick(raw.source, ["shared", "own"] as const, DEFAULT_AI_SETTINGS.source),
    ownKey: typeof raw.ownKey === "string" ? raw.ownKey.trim() : "",
    model: pick(raw.model, ["haiku", "sonnet"] as const, DEFAULT_AI_SETTINGS.model),
  };
}

const sameSettings = (a: AiSettings, b: AiSettings) =>
  a.enabled === b.enabled && a.consent === b.consent && a.source === b.source && a.ownKey === b.ownKey && a.model === b.model;

/* Reads the stored settings. Blocked storage (private mode, settings of the browser) gives the defaults. */
function readStored(): AiSettings {
  try {
    return normaliseAiSettings(JSON.parse(window.localStorage.getItem(AI_STORAGE_KEY) ?? "null"));
  } catch {
    return DEFAULT_AI_SETTINGS;
  }
}

let current: AiSettings = readStored();
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/* The same object until a setting changes: useSyncExternalStore needs stable snapshots. */
export const getAiSettings = (): AiSettings => current;

export function updateAiSettings(changes: Partial<AiSettings>): void {
  const next = normaliseAiSettings({ ...current, ...changes });
  if (sameSettings(next, current)) return;
  current = next;
  try {
    window.localStorage.setItem(AI_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Blocked storage: the settings still hold for this page.
  }
  notify();
}

/* Removes the user's own key (on sign-out, or from the settings). */
export function forgetAiKey(): void {
  updateAiSettings({ ownKey: "" });
}

// Another tab changed the settings (a null key means the whole storage was cleared).
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== AI_STORAGE_KEY) return;
    const next = readStored();
    if (sameSettings(next, current)) return;
    current = next;
    notify();
  });
}

/* Signing out forgets the key: the browser may be shared. The Hub module is read inside try, so a test that mocks it
   without these exports still loads this file. */
function forgetKeyOnSignOut() {
  try {
    let signedIn = Boolean(hub.session);
    onSessionChange(() => {
      const now = Boolean(hub.session);
      if (signedIn && !now) forgetAiKey();
      signedIn = now;
    });
  } catch {
    // The Hub module is mocked without its session helpers.
  }
}
forgetKeyOnSignOut();

export const useAiSettings = (): AiSettings => useSyncExternalStore(subscribe, getAiSettings);
