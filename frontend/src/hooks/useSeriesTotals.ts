import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SeriesQuery, SeriesTotal } from "../collections/types";
import {
  fetchSeriesTotal,
  isStale,
  readCachedTotal,
  setManualTotal as storeManualTotal,
  writeCachedTotal,
} from "../services/seriesTotals";

export interface UseSeriesTotals {
  /** By SeriesQuery.id. undefined = not looked up yet. */
  totals: Record<string, SeriesTotal | undefined>;
  setManualTotal: (id: string, total: number | null) => void;
}

/**
 * Lookups in flight, shared by every hook instance: a series is never fetched twice at the same time.
 * Keyed by series id.
 */
const inFlight = new Map<string, Promise<SeriesTotal>>();

/** Fetches one series total, caches it, and keeps a manual total the user typed meanwhile. */
function lookup(query: SeriesQuery): Promise<SeriesTotal> {
  const running = inFlight.get(query.id);
  if (running) return running;

  const promise = fetchSeriesTotal(query)
    .then((total) => {
      const current = readCachedTotal(query.id);
      if (current?.source === "manual") return current; // typed while the lookup was running
      writeCachedTotal(query.id, total);
      return total;
    })
    .finally(() => {
      inFlight.delete(query.id);
    });
  inFlight.set(query.id, promise);
  return promise;
}

function cachedFor(queries: SeriesQuery[]): Record<string, SeriesTotal | undefined> {
  const totals: Record<string, SeriesTotal | undefined> = {};
  for (const query of queries) totals[query.id] = readCachedTotal(query.id);
  return totals;
}

/**
 * Series totals for the given series. Cached totals are shown at once; missing or stale ones are looked up
 * one at a time (AniList is rate limited). A manual total always wins and is never looked up again.
 */
export function useSeriesTotals(queries: SeriesQuery[]): UseSeriesTotals {
  const [totals, setTotals] = useState<Record<string, SeriesTotal | undefined>>(() => cachedFor(queries));

  // Callers pass a new array on every render: the effect follows the content, not the array identity.
  const queriesRef = useRef(queries);
  queriesRef.current = queries;
  const key = queries
    .map((query) => [query.id, query.name, query.kind, query.originalTitle ?? ""].join("\u0001"))
    .join("\u0002");

  useEffect(() => {
    let cancelled = false;
    const current = queriesRef.current;

    // Show what the cache already knows for these ids.
    const known = Object.entries(cachedFor(current)).filter(
      (entry): entry is [string, SeriesTotal] => entry[1] !== undefined
    );
    if (known.length > 0) setTotals((previous) => ({ ...previous, ...Object.fromEntries(known) }));

    (async () => {
      for (const query of current) {
        if (cancelled) return;
        const cached = readCachedTotal(query.id);
        if (cached?.source === "manual") continue;
        if (cached && !isStale(cached, Date.now())) continue;

        const fresh = await lookup(query);
        if (cancelled) return;
        setTotals((previous) => ({ ...previous, [query.id]: fresh }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [key]);

  const setManualTotal = useCallback((id: string, total: number | null) => {
    storeManualTotal(id, total);
    const stored = readCachedTotal(id);
    setTotals((previous) => ({ ...previous, [id]: stored }));

    // Removing the override: look the series up again straight away.
    if (total === null) {
      const query = queriesRef.current.find((candidate) => candidate.id === id);
      if (query) {
        void lookup(query).then((fresh) => {
          setTotals((previous) => ({ ...previous, [id]: fresh }));
        });
      }
    }
  }, []);

  return useMemo(() => ({ totals, setManualTotal }), [totals, setManualTotal]);
}
