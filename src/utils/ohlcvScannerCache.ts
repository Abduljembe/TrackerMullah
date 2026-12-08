import { useEffect, useMemo, useState } from 'react';
import { enrichCandlesWithIndicators, getTimeframeSeconds, type Candle } from './stockCandles.ts';

interface CachedOhlcvEntry {
  candles: Candle[];
  fetchedAt: number;
  ok: boolean;
}

const CACHE_TTL_MS = 45_000;
const NEGATIVE_TTL_MS = 60_000;
const ohlcvCache = new Map<string, CachedOhlcvEntry>();
const inflightFetches = new Map<string, Promise<Candle[] | null>>();
const listeners = new Set<() => void>();

function makeCacheKey(ticker: string, timeframe: string): string {
  return `${ticker.trim().toUpperCase().replace(/\s+/g, '')}::${timeframe.trim().toUpperCase()}`;
}

function notifyListeners() {
  listeners.forEach((cb) => cb());
}

export function getCachedOhlcvCandles(ticker: string, timeframe: string): Candle[] | undefined {
  const key = makeCacheKey(ticker, timeframe);
  const entry = ohlcvCache.get(key);
  if (!entry || !entry.ok || entry.candles.length < 26) return undefined;
  return entry.candles;
}

export function isCachedOhlcvFresh(ticker: string, timeframe: string, nowMs = Date.now()): boolean {
  const key = makeCacheKey(ticker, timeframe);
  const entry = ohlcvCache.get(key);
  if (!entry) return false;
  const ttl = entry.ok ? CACHE_TTL_MS : NEGATIVE_TTL_MS;
  return nowMs - entry.fetchedAt < ttl;
}

export async function fetchCachedOhlcvCandles(
  ticker: string,
  timeframe: string
): Promise<Candle[] | null> {
  const cleanSym = ticker.trim().toUpperCase().replace('/', '').replace(/\s+/g, '');
  if (!cleanSym || /^(R_|1HZ|BOOM|CRASH|STP|JD\d+|RB\d+)/.test(cleanSym)) {
    return null;
  }
  const key = makeCacheKey(ticker, timeframe);
  const existing = ohlcvCache.get(key);
  const now = Date.now();
  if (existing) {
    const ttl = existing.ok ? CACHE_TTL_MS : NEGATIVE_TTL_MS;
    if (now - existing.fetchedAt < ttl) {
      return existing.ok ? existing.candles : null;
    }
  }

  const pending = inflightFetches.get(key);
  if (pending) return pending;

  const task = (async () => {
    try {
      const url = `/api/stocks/history?ticker=${encodeURIComponent(ticker)}&timeframe=${encodeURIComponent(timeframe)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
      if (!res.ok) {
        ohlcvCache.set(key, { candles: [], fetchedAt: Date.now(), ok: false });
        return null;
      }
      const json = await res.json();
      if (json?.success && Array.isArray(json.candles) && json.candles.length >= 26) {
        const enriched = enrichCandlesWithIndicators(json.candles, getTimeframeSeconds(timeframe));
        ohlcvCache.set(key, { candles: enriched, fetchedAt: Date.now(), ok: true });
        notifyListeners();
        return enriched;
      }
      ohlcvCache.set(key, { candles: [], fetchedAt: Date.now(), ok: false });
      return null;
    } catch {
      ohlcvCache.set(key, { candles: [], fetchedAt: Date.now(), ok: false });
      return null;
    } finally {
      inflightFetches.delete(key);
    }
  })();

  inflightFetches.set(key, task);
  return task;
}

export function getCachedOhlcvMapForRequests(
  requests: Array<{ symbol: string; timeframes: string[] }>
): Record<string, Record<string, Candle[]>> {
  const result: Record<string, Record<string, Candle[]>> = {};
  for (const req of requests) {
    const clean = req.symbol.trim().toUpperCase().replace('/', '');
    const tfMap: Record<string, Candle[]> = {};
    let count = 0;
    for (const tf of req.timeframes) {
      const bars = getCachedOhlcvCandles(req.symbol, tf);
      if (bars && bars.length >= 26) {
        tfMap[tf] = bars;
        count++;
      }
    }
    if (count > 0) {
      result[req.symbol] = tfMap;
      result[clean] = tfMap;
    }
  }
  return result;
}

/**
 * Fetches & caches real OHLCV candles in the background for a small batch of top candidate setups
 * so multi-pair scanner cards run full candle structure + Order Block + swing-SL verification.
 */
export function useVerifiedOhlcvMap(
  requests: Array<{ symbol: string; timeframes: string[] }>
): Record<string, Record<string, Candle[]>> {
  const [version, setVersion] = useState(0);

  const requestKey = useMemo(
    () =>
      requests
        .map((r) => `${r.symbol}:${r.timeframes.join(',')}`)
        .sort()
        .join('|'),
    [requests]
  );

  useEffect(() => {
    const onUpdate = () => setVersion((v) => v + 1);
    listeners.add(onUpdate);
    return () => {
      listeners.delete(onUpdate);
    };
  }, []);

  useEffect(() => {
    if (!requestKey) return;
    let active = true;

    const syncBatch = () => {
      if (!active) return;
      const tasks: Promise<Candle[] | null>[] = [];
      for (const req of requests) {
        for (const tf of req.timeframes) {
          if (!isCachedOhlcvFresh(req.symbol, tf)) {
            tasks.push(fetchCachedOhlcvCandles(req.symbol, tf));
          }
        }
      }
      if (tasks.length > 0) {
        Promise.allSettled(tasks).catch(() => {});
      }
    };

    syncBatch();
    const timer = setInterval(syncBatch, 30_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [requestKey]);

  return useMemo(() => getCachedOhlcvMapForRequests(requests), [requestKey, version]);
}
