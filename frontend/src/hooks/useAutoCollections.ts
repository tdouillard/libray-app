import { useCallback, useEffect, useMemo, useState } from "react";
import type { Book, Collection } from "../types";
import type {
  ActivityEvent,
  ActivitySnapshot,
  AutoCollection,
  AutoCollectionPrefs,
  AutoCollectionSettings,
  AutoCollectionsResult,
  Grouping,
} from "../collections/types";
import { GROUPINGS } from "../collections/types";
import {
  DEFAULT_PREFS,
  DEFAULT_SETTINGS,
  computeAutoCollections,
  diffSnapshots,
  snapshotOf,
} from "../services/autoCollections";

export interface UseAutoCollections {
  result: AutoCollectionsResult;
  settings: AutoCollectionSettings;
  setSettings: (next: AutoCollectionSettings) => void;
  prefs: AutoCollectionPrefs;
  setPrefs: (update: Partial<AutoCollectionPrefs>) => void;
  togglePin: (id: string) => void;
  hide: (id: string) => void;
  unhide: (id: string) => void;
  /** null clears the custom name. */
  rename: (id: string, name: string | null) => void;
  /** Newest first, at most 50. */
  activity: ActivityEvent[];
  clearActivity: () => void;
  /** Any automatic collection by id, hidden ones included. */
  findById: (id: string) => AutoCollection | undefined;
}

const SETTINGS_KEY = "libray.autoCollections.settings";
const PREFS_KEY = "libray.autoCollections.prefs";
const SNAPSHOT_KEY = "libray.autoCollections.snapshot";
const ACTIVITY_KEY = "libray.autoCollections.activity";
const ACTIVITY_LIMIT = 50;

const VIEWS = [...GROUPINGS, "manual", "all"] as const;
const SORTS = ["recent", "name", "size", "completion"] as const;
const LAYOUTS = ["grid", "list"] as const;
const KINDS = ["all", "Book", "BD", "Manga"] as const;
const EVENT_KINDS = ["created", "updated", "removed"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly unknown[]).includes(value) ? (value as T) : fallback;
}

/** Reads and parses localStorage; undefined when missing, unreadable or corrupt. */
function readStored(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function writeStored(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or disabled: the feature keeps working for this session.
  }
}

function mergeSettings(raw: unknown): AutoCollectionSettings {
  const source = isRecord(raw) ? raw : {};
  const enabledRaw = isRecord(source.enabled) ? source.enabled : {};
  const thresholdsRaw = isRecord(source.thresholds) ? source.thresholds : {};

  const enabled = { ...DEFAULT_SETTINGS.enabled };
  const thresholds = { ...DEFAULT_SETTINGS.thresholds };
  for (const grouping of GROUPINGS) {
    const flag = enabledRaw[grouping];
    if (typeof flag === "boolean") enabled[grouping] = flag;
    const value = thresholdsRaw[grouping];
    if (typeof value === "number" && Number.isFinite(value)) thresholds[grouping] = Math.max(2, Math.floor(value));
  }

  return {
    enabled,
    thresholds,
    countWishlist:
      typeof source.countWishlist === "boolean" ? source.countWishlist : DEFAULT_SETTINGS.countWishlist,
  };
}

function mergePrefs(raw: unknown): AutoCollectionPrefs {
  const source = isRecord(raw) ? raw : {};
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

  const renamed: Record<string, string> = {};
  if (isRecord(source.renamed)) {
    for (const [id, name] of Object.entries(source.renamed)) {
      if (typeof name === "string" && name.trim()) renamed[id] = name.trim();
    }
  }

  return {
    pinned: strings(source.pinned),
    hidden: strings(source.hidden),
    renamed,
    view: pick(source.view, VIEWS, DEFAULT_PREFS.view),
    sort: pick(source.sort, SORTS, DEFAULT_PREFS.sort),
    layout: pick(source.layout, LAYOUTS, DEFAULT_PREFS.layout),
    kind: pick(source.kind, KINDS, DEFAULT_PREFS.kind),
  };
}

function readActivity(): ActivityEvent[] {
  const raw = readStored(ACTIVITY_KEY);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is ActivityEvent =>
        isRecord(item) &&
        typeof item.id === "string" &&
        typeof item.at === "number" &&
        typeof item.name === "string" &&
        typeof item.collectionId === "string" &&
        typeof item.grouping === "string" &&
        (EVENT_KINDS as readonly unknown[]).includes(item.kind)
    )
    .slice(0, ACTIVITY_LIMIT);
}

/** null when there is no usable snapshot yet (first visit). */
function readSnapshot(): ActivitySnapshot | null {
  const raw = readStored(SNAPSHOT_KEY);
  if (!isRecord(raw)) return null;
  const snapshot: ActivitySnapshot = {};
  for (const [id, entry] of Object.entries(raw)) {
    if (
      isRecord(entry) &&
      typeof entry.name === "string" &&
      typeof entry.count === "number" &&
      (GROUPINGS as readonly unknown[]).includes(entry.grouping)
    ) {
      snapshot[id] = { name: entry.name, grouping: entry.grouping as Grouping, count: entry.count };
    }
  }
  return snapshot;
}

/** `isLoading` stays true while the books are not known, a failed load included: comparing an empty list with the last
    visit would log every collection as removed. */
export function useAutoCollections(books: Book[], saved: Collection[], isLoading: boolean): UseAutoCollections {
  const [settings, setSettingsState] = useState<AutoCollectionSettings>(() => mergeSettings(readStored(SETTINGS_KEY)));
  const [prefs, setPrefsState] = useState<AutoCollectionPrefs>(() => mergePrefs(readStored(PREFS_KEY)));
  const [activity, setActivity] = useState<ActivityEvent[]>(readActivity);

  useEffect(() => {
    writeStored(SETTINGS_KEY, settings);
  }, [settings]);
  useEffect(() => {
    writeStored(PREFS_KEY, prefs);
  }, [prefs]);
  useEffect(() => {
    writeStored(ACTIVITY_KEY, activity);
  }, [activity]);

  const result = useMemo(
    () => computeAutoCollections(books, saved, settings, prefs),
    [books, saved, settings, prefs]
  );

  // Hidden collections stay in the snapshot, so hiding one does not log "removed".
  const snapshotJson = useMemo(
    () => JSON.stringify(snapshotOf([...result.collections, ...result.hidden])),
    [result]
  );

  useEffect(() => {
    if (isLoading) return;
    const current = JSON.parse(snapshotJson) as ActivitySnapshot;
    const previous = readSnapshot();
    writeStored(SNAPSHOT_KEY, current);
    // First visit: remember the state without logging every collection as "created".
    if (previous === null) return;
    const events = diffSnapshots(previous, current, Date.now());
    if (events.length > 0) {
      setActivity((prev) => [...events, ...prev].slice(0, ACTIVITY_LIMIT));
    }
  }, [isLoading, snapshotJson]);

  const setSettings = useCallback((next: AutoCollectionSettings) => setSettingsState(next), []);

  const setPrefs = useCallback(
    (update: Partial<AutoCollectionPrefs>) => setPrefsState((prev) => ({ ...prev, ...update })),
    []
  );

  const togglePin = useCallback(
    (id: string) =>
      setPrefsState((prev) => ({
        ...prev,
        pinned: prev.pinned.includes(id) ? prev.pinned.filter((item) => item !== id) : [...prev.pinned, id],
      })),
    []
  );

  const hide = useCallback(
    (id: string) =>
      setPrefsState((prev) => (prev.hidden.includes(id) ? prev : { ...prev, hidden: [...prev.hidden, id] })),
    []
  );

  const unhide = useCallback(
    (id: string) =>
      setPrefsState((prev) =>
        prev.hidden.includes(id) ? { ...prev, hidden: prev.hidden.filter((item) => item !== id) } : prev
      ),
    []
  );

  const rename = useCallback((id: string, name: string | null) => {
    const trimmed = name?.trim() ?? "";
    setPrefsState((prev) => {
      const renamed = { ...prev.renamed };
      if (trimmed) renamed[id] = trimmed;
      else delete renamed[id];
      return { ...prev, renamed };
    });
  }, []);

  const clearActivity = useCallback(() => setActivity([]), []);

  const findById = useCallback(
    (id: string) => [...result.collections, ...result.hidden].find((c) => c.id === id),
    [result]
  );

  return {
    result,
    settings,
    setSettings,
    prefs,
    setPrefs,
    togglePin,
    hide,
    unhide,
    rename,
    activity,
    clearActivity,
    findById,
  };
}
