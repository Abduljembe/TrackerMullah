/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Server-side Live COMEX GC, Official CBOE GVZ History & GLD-Scaled Options Proxy Service
 *
 * Only queries hardcoded, allowlisted public HTTPS endpoints (no user-supplied URLs).
 * Results are cached in memory to avoid hammering upstream market data endpoints.
 */
import {
  computeBlackScholesGreeks,
  type GoldGvzPoint,
  type GoldOptionRow,
} from '../../src/utils/goldOptionsEngine.ts';

const YAHOO_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface CachedValue<T> {
  data: T;
  fetchedAt: number;
}

let cachedGvzHistory: CachedValue<GoldGvzPoint[]> | null = null;
let cachedGcQuote: CachedValue<{ price: number; symbol: string; source: string; updatedAt: string }> | null = null;
let cachedYahooAuth: { cookies: string; crumb: string; fetchedAt: number } | null = null;
const cachedGldChain = new Map<string, CachedValue<GoldGldChainPayload>>();

export interface GoldGldChainPayload {
  gldSpot: number;
  selectedExpiryUnix: number;
  selectedExpiryDate: string;
  availableExpiries: Array<{ unix: number; date: string; dte: number; isMonthly: boolean }>;
  rows: GoldOptionRow[];
  scaleFactor: number;
}

export interface GoldOptionsContextPayload {
  success: boolean;
  gcPrice: number | null;
  gcSource: string;
  xauSpotPrice: number | null;
  basis: number | null;
  gvzCurrent: number | null;
  gvzYearHistory: GoldGvzPoint[];
  gldProxy: GoldGldChainPayload | null;
  barchartNote: string;
  updatedAt: string;
}

async function getYahooAuth(): Promise<{ cookies: string; crumb: string } | null> {
  if (cachedYahooAuth && Date.now() - cachedYahooAuth.fetchedAt < 25 * 60 * 1000) {
    return cachedYahooAuth;
  }
  try {
    const r1 = await fetch('https://fc.yahoo.com/', {
      headers: { 'User-Agent': YAHOO_UA },
      signal: AbortSignal.timeout(4500),
    });
    const setCookies =
      typeof r1.headers.getSetCookie === 'function'
        ? r1.headers.getSetCookie()
        : [r1.headers.get('set-cookie')].filter((v): v is string => Boolean(v));
    const cookies = setCookies.map((c) => c.split(';')[0]).join('; ');
    if (!cookies) return null;

    const r2 = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', {
      headers: { 'User-Agent': YAHOO_UA, Cookie: cookies },
      signal: AbortSignal.timeout(4500),
    });
    if (!r2.ok) return null;
    const crumb = (await r2.text()).trim();
    if (!crumb || crumb.length > 64 || crumb.includes('<')) return null;

    cachedYahooAuth = { cookies, crumb, fetchedAt: Date.now() };
    return cachedYahooAuth;
  } catch {
    return null;
  }
}

export async function fetchComexGcFrontQuote(): Promise<{
  price: number;
  symbol: string;
  source: string;
  updatedAt: string;
} | null> {
  if (cachedGcQuote && Date.now() - cachedGcQuote.fetchedAt < 30_000) {
    return cachedGcQuote.data;
  }

  // Primary: TradingView futures scanner for COMEX:GC1!
  try {
    const resp = await fetch('https://scanner.tradingview.com/futures/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': YAHOO_UA },
      body: JSON.stringify({
        symbols: { tickers: ['COMEX:GC1!'] },
        columns: ['name', 'close'],
      }),
      signal: AbortSignal.timeout(4500),
    });
    if (resp.ok) {
      const json: any = await resp.json();
      const price = Number(json?.data?.[0]?.d?.[1]);
      if (Number.isFinite(price) && price > 500 && price < 20000) {
        const data = {
          price: Number(price.toFixed(2)),
          symbol: 'COMEX:GC1!',
          source: 'TradingView Futures',
          updatedAt: new Date().toISOString(),
        };
        cachedGcQuote = { data, fetchedAt: Date.now() };
        return data;
      }
    }
  } catch {
    // Fall through to Yahoo GC=F
  }

  // Secondary: Yahoo Finance GC=F front-month chart
  try {
    const resp = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/GC=F?interval=1d&range=5d', {
      headers: { 'User-Agent': YAHOO_UA },
      signal: AbortSignal.timeout(4500),
    });
    if (resp.ok) {
      const json: any = await resp.json();
      const price = Number(json?.chart?.result?.[0]?.meta?.regularMarketPrice);
      if (Number.isFinite(price) && price > 500 && price < 20000) {
        const data = {
          price: Number(price.toFixed(2)),
          symbol: 'GC=F',
          source: 'Yahoo Finance COMEX',
          updatedAt: new Date().toISOString(),
        };
        cachedGcQuote = { data, fetchedAt: Date.now() };
        return data;
      }
    }
  } catch {
    // ignore
  }

  return cachedGcQuote?.data || null;
}

export async function fetchCboeGvzYearHistory(): Promise<GoldGvzPoint[]> {
  if (cachedGvzHistory && Date.now() - cachedGvzHistory.fetchedAt < 60 * 60 * 1000) {
    return cachedGvzHistory.data;
  }

  // Primary: Official CBOE GVZ CSV history
  try {
    const resp = await fetch('https://cdn.cboe.com/api/global/us_indices/daily_prices/GVZ_History.csv', {
      headers: { 'User-Agent': YAHOO_UA },
      signal: AbortSignal.timeout(6000),
    });
    if (resp.ok) {
      const text = await resp.text();
      const lines = text.trim().split('\n');
      const parsed: GoldGvzPoint[] = [];
      for (let i = 1; i < lines.length; i++) {
        const [rawDate, rawVal] = lines[i].split(',');
        if (!rawDate || !rawVal) continue;
        const m = rawDate.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        const val = Number(rawVal.trim());
        if (!m || !Number.isFinite(val) || val <= 0) continue;
        parsed.push({ date: `${m[3]}-${m[1]}-${m[2]}`, value: Number(val.toFixed(2)) });
      }
      if (parsed.length >= 20) {
        const lastYear = parsed.slice(-260);
        cachedGvzHistory = { data: lastYear, fetchedAt: Date.now() };
        return lastYear;
      }
    }
  } catch {
    // Fall through to Yahoo ^GVZ
  }

  // Secondary: Yahoo Finance ^GVZ 1-year daily chart
  try {
    const resp = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/%5EGVZ?interval=1d&range=1y', {
      headers: { 'User-Agent': YAHOO_UA },
      signal: AbortSignal.timeout(5000),
    });
    if (resp.ok) {
      const json: any = await resp.json();
      const res = json?.chart?.result?.[0];
      const ts: number[] = Array.isArray(res?.timestamp) ? res.timestamp : [];
      const closes: Array<number | null> = Array.isArray(res?.indicators?.quote?.[0]?.close)
        ? res.indicators.quote[0].close
        : [];
      const parsed: GoldGvzPoint[] = [];
      for (let i = 0; i < ts.length; i++) {
        const v = Number(closes[i]);
        if (!Number.isFinite(v) || v <= 0) continue;
        const d = new Date(ts[i] * 1000).toISOString().slice(0, 10);
        parsed.push({ date: d, value: Number(v.toFixed(2)) });
      }
      if (parsed.length >= 20) {
        cachedGvzHistory = { data: parsed, fetchedAt: Date.now() };
        return parsed;
      }
    }
  } catch {
    // ignore
  }

  return cachedGvzHistory?.data || [];
}

function isMonthlyExpiryDate(dateStr: string): boolean {
  const d = new Date(`${dateStr}T16:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  // Standard monthly equity/ETF options expire on the 3rd Friday (days 15..21)
  return d.getUTCDay() === 5 && d.getUTCDate() >= 15 && d.getUTCDate() <= 21;
}

export async function fetchGldScaledOptionsProxy(input: {
  gcPrice: number;
  requestedExpiryUnix?: number;
  mode?: 'WEEKLY' | 'MONTHLY';
}): Promise<GoldGldChainPayload | null> {
  const reqExpiryKey =
    input.requestedExpiryUnix && Number.isFinite(input.requestedExpiryUnix)
      ? String(Math.floor(input.requestedExpiryUnix))
      : input.mode || 'WEEKLY';

  const cached = cachedGldChain.get(reqExpiryKey);
  if (cached && Date.now() - cached.fetchedAt < 120_000) {
    return cached.data;
  }

  const auth = await getYahooAuth();
  if (!auth) return cached?.data || null;

  const baseUrl = `https://query2.finance.yahoo.com/v7/finance/options/GLD?crumb=${encodeURIComponent(auth.crumb)}`;
  const initialResp = await fetch(baseUrl, {
    headers: { 'User-Agent': YAHOO_UA, Cookie: auth.cookies },
    signal: AbortSignal.timeout(5500),
  }).catch(() => null);

  if (!initialResp || !initialResp.ok) {
    if (initialResp?.status === 401) cachedYahooAuth = null;
    return cached?.data || null;
  }

  const initialJson: any = await initialResp.json().catch(() => null);
  const initialResult = initialJson?.optionChain?.result?.[0];
  const expiryList: number[] = Array.isArray(initialResult?.expirationDates)
    ? initialResult.expirationDates.filter((n: any) => typeof n === 'number' && Number.isFinite(n) && n > 0)
    : [];
  const gldSpot = Number(initialResult?.quote?.regularMarketPrice) || 0;
  if (!(gldSpot > 0) || expiryList.length === 0) return cached?.data || null;

  const nowSec = Math.floor(Date.now() / 1000);
  const availableExpiries = expiryList.slice(0, 14).map((unix) => {
    const date = new Date(unix * 1000).toISOString().slice(0, 10);
    const dte = Math.max(1, Math.round((unix - nowSec) / 86400));
    return { unix, date, dte, isMonthly: isMonthlyExpiryDate(date) };
  });

  // Choose expiry strictly from the returned allowlist
  let chosenUnix = expiryList[0];
  if (input.requestedExpiryUnix && expiryList.includes(Math.floor(input.requestedExpiryUnix))) {
    chosenUnix = Math.floor(input.requestedExpiryUnix);
  } else if (input.mode === 'MONTHLY') {
    const monthly = availableExpiries.find((e) => e.isMonthly && e.dte >= 10) || availableExpiries.find((e) => e.dte >= 20);
    if (monthly) chosenUnix = monthly.unix;
  } else {
    // Weekly: pick nearest expiry at least 2 days out so Greeks aren't 0-DTE distorted
    const weekly = availableExpiries.find((e) => e.dte >= 2 && e.dte <= 10) || availableExpiries[0];
    if (weekly) chosenUnix = weekly.unix;
  }

  let targetResult = initialResult;
  if (chosenUnix !== initialResult?.options?.[0]?.expirationDate) {
    const expResp = await fetch(`${baseUrl}&date=${encodeURIComponent(String(chosenUnix))}`, {
      headers: { 'User-Agent': YAHOO_UA, Cookie: auth.cookies },
      signal: AbortSignal.timeout(5500),
    }).catch(() => null);
    if (expResp?.ok) {
      const expJson: any = await expResp.json().catch(() => null);
      if (expJson?.optionChain?.result?.[0]?.options?.[0]) {
        targetResult = expJson.optionChain.result[0];
      }
    }
  }

  const optBlock = targetResult?.options?.[0];
  if (!optBlock) return cached?.data || null;

  const scaleFactor = input.gcPrice / gldSpot;
  const dteYears = Math.max(1, (chosenUnix - nowSec) / 86400) / 365;
  const mapLegs = (list: any[], type: 'CALL' | 'PUT'): GoldOptionRow[] => {
    if (!Array.isArray(list)) return [];
    const out: GoldOptionRow[] = [];
    for (const item of list) {
      const gldStrike = Number(item?.strike);
      const ivDec = Number(item?.impliedVolatility);
      const oi = Math.max(0, Math.round(Number(item?.openInterest) || 0));
      if (!(gldStrike > 0) || !Number.isFinite(ivDec) || ivDec <= 0.01) continue;
      const gcStrike = Number((gldStrike * scaleFactor).toFixed(2));
      if (Math.abs(gcStrike - input.gcPrice) > 120) continue; // keep ±$120 of GC
      const bs = computeBlackScholesGreeks({
        spot: input.gcPrice,
        strike: gcStrike,
        timeYears: dteYears,
        ivDecimal: ivDec,
        type,
      });
      out.push({
        strike: gcStrike,
        type,
        iv: Number((ivDec * 100).toFixed(2)),
        openInterest: oi,
        volume: Math.max(0, Math.round(Number(item?.volume) || 0)),
        delta: bs.delta,
        gamma: bs.gamma,
        vega: bs.vega,
        theta: bs.theta,
        lastPrice: Number.isFinite(Number(item?.lastPrice)) ? Number(item.lastPrice) : undefined,
        bid: Number.isFinite(Number(item?.bid)) ? Number(item.bid) : undefined,
        ask: Number.isFinite(Number(item?.ask)) ? Number(item.ask) : undefined,
        rawSymbol: typeof item?.contractSymbol === 'string' ? item.contractSymbol : undefined,
      });
    }
    return out;
  };

  const rows = [...mapLegs(optBlock.calls, 'CALL'), ...mapLegs(optBlock.puts, 'PUT')];
  const payload: GoldGldChainPayload = {
    gldSpot: Number(gldSpot.toFixed(2)),
    selectedExpiryUnix: chosenUnix,
    selectedExpiryDate: new Date(chosenUnix * 1000).toISOString().slice(0, 10),
    availableExpiries,
    rows,
    scaleFactor: Number(scaleFactor.toFixed(4)),
  };

  cachedGldChain.set(reqExpiryKey, { data: payload, fetchedAt: Date.now() });
  return payload;
}

export async function getGoldOptionsContext(input: {
  xauSpotPrice: number | null;
  requestedExpiryUnix?: number;
  mode?: 'WEEKLY' | 'MONTHLY';
}): Promise<GoldOptionsContextPayload> {
  const [gcQuote, gvzHistory] = await Promise.all([
    fetchComexGcFrontQuote(),
    fetchCboeGvzYearHistory(),
  ]);

  const gcPrice = gcQuote?.price ?? null;
  const xauSpotPrice =
    input.xauSpotPrice && Number.isFinite(input.xauSpotPrice) && input.xauSpotPrice > 500
      ? Number(input.xauSpotPrice.toFixed(2))
      : null;

  const basis =
    gcPrice !== null && xauSpotPrice !== null && Math.abs(gcPrice - xauSpotPrice) < 400
      ? Number((gcPrice - xauSpotPrice).toFixed(2))
      : null;

  const gvzCurrent = gvzHistory.length > 0 ? gvzHistory[gvzHistory.length - 1].value : null;

  const gldProxy =
    gcPrice !== null
      ? await fetchGldScaledOptionsProxy({
          gcPrice,
          requestedExpiryUnix: input.requestedExpiryUnix,
          mode: input.mode,
        })
      : null;

  return {
    success: Boolean(gcPrice || gvzCurrent || gldProxy),
    gcPrice,
    gcSource: gcQuote?.source || 'Unavailable',
    xauSpotPrice,
    basis,
    gvzCurrent,
    gvzYearHistory: gvzHistory,
    gldProxy,
    barchartNote:
      'Barchart blocks direct automated scraping (HTTP 403), so GC front-month price, official CBOE GVZ 1-year history, and a GLD-scaled live options proxy are auto-extracted here. Paste your Barchart GC Options / Volatility & Greeks table anytime for exact COMEX strikes.',
    updatedAt: new Date().toISOString(),
  };
}
