/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Server-side Simultaneous COMEX GC + XAU/USD Basis, Contract Month Selector,
 * Official CBOE GVZ 1Y History & GLD-Scaled Black-76 Options Proxy Service.
 *
 * Security: Only queries hardcoded, allowlisted public HTTPS endpoints (no user-supplied URLs).
 * Contract symbols are strictly validated against an allowlisted COMEX GC pattern.
 */
import {
  computeBlack76Greeks,
  type GoldBasisQuality,
  type GoldGvzPoint,
  type GoldOptionRow,
} from '../../src/utils/goldOptionsEngine.ts';

const YAHOO_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface CachedValue<T> {
  data: T;
  fetchedAt: number;
}

export interface GoldContractOption {
  symbol: string; // e.g. 'COMEX:GC1!' or 'COMEX:GCG2027'
  label: string;
}

interface SimultaneousBasisSnapshot {
  gcPrice: number | null;
  gcSymbol: string;
  gcSource: string;
  xauPrice: number | null;
  xauSource: string;
  basis: number | null;
  basisQuality: GoldBasisQuality;
  capturedAt: string;
}

let cachedGvzHistory: CachedValue<GoldGvzPoint[]> | null = null;
const cachedBasisByContract = new Map<string, CachedValue<SimultaneousBasisSnapshot>>();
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
  contractSymbol: string;
  availableContracts: GoldContractOption[];
  gcPrice: number | null;
  gcSource: string;
  xauSpotPrice: number | null;
  xauSource: string;
  basis: number | null;
  basisQuality: GoldBasisQuality;
  basisCapturedAt: string;
  gvzCurrent: number | null;
  gvzYearHistory: GoldGvzPoint[];
  gldProxy: GoldGldChainPayload | null;
  barchartNote: string;
  updatedAt: string;
}

const LIQUID_GOLD_MONTHS: Array<{ code: string; monthIdx: number; name: string }> = [
  { code: 'G', monthIdx: 1, name: 'Feb' },
  { code: 'J', monthIdx: 3, name: 'Apr' },
  { code: 'M', monthIdx: 5, name: 'Jun' },
  { code: 'Q', monthIdx: 7, name: 'Aug' },
  { code: 'Z', monthIdx: 11, name: 'Dec' },
];

/**
 * Generates front + next 4 liquid COMEX Gold contract months relative to current date.
 */
export function getAvailableGcContracts(): GoldContractOption[] {
  const out: GoldContractOption[] = [{ symbol: 'COMEX:GC1!', label: 'Front Active (GC1!)' }];
  const now = new Date();
  const startYear = now.getUTCFullYear();
  const startMonth = now.getUTCMonth();

  for (let y = startYear; y <= startYear + 1 && out.length < 6; y++) {
    for (const m of LIQUID_GOLD_MONTHS) {
      if (y === startYear && m.monthIdx < startMonth) continue;
      out.push({
        symbol: `COMEX:GC${m.code}${y}`,
        label: `${m.name} ${y} (GC${m.code}${String(y).slice(-2)})`,
      });
      if (out.length >= 6) break;
    }
  }
  return out;
}

export function sanitizeGcContractSymbol(raw?: string): string {
  const clean = String(raw || '').trim().toUpperCase();
  if (!clean || clean === 'AUTO' || clean === 'COMEX:GC1!' || clean === 'GC1!') {
    return 'COMEX:GC1!';
  }
  if (/^COMEX:GC[FGHJKMNQUVXZ]20\d{2}$/.test(clean)) return clean;
  if (/^GC[FGHJKMNQUVXZ]20\d{2}$/.test(clean)) return `COMEX:${clean}`;
  // Accept short CME format such as GCG27 -> COMEX:GCG2027
  const shortMatch = clean.match(/^(?:COMEX:)?GC([FGHJKMNQUVXZ])(\d{2})$/);
  if (shortMatch) {
    return `COMEX:GC${shortMatch[1]}20${shortMatch[2]}`;
  }
  return 'COMEX:GCG2027';
}

function toYahooContractTicker(comexSymbol: string): string {
  const m = comexSymbol.match(/^COMEX:GC([FGHJKMNQUVXZ])20(\d{2})$/);
  if (m) return `GC${m[1]}${m[2]}.CMX`;
  return 'GC=F';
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

/**
 * Fetches COMEX GC (selected contract) AND Spot OANDA:XAUUSD simultaneously in one parallel round-trip
 * so the computed basis (GC - XAUUSD) has minimal timestamp drift.
 */
export async function fetchSimultaneousGcBasis(input: {
  contractSymbol: string;
  fallbackXauSpotPrice?: number | null;
  forceRefresh?: boolean;
}): Promise<SimultaneousBasisSnapshot> {
  const sym = sanitizeGcContractSymbol(input.contractSymbol);
  const cached = cachedBasisByContract.get(sym);
  if (!input.forceRefresh && cached && Date.now() - cached.fetchedAt < 15_000) {
    return {
      ...cached.data,
      basisQuality: cached.data.basis !== null ? 'SIMULTANEOUS_LIVE' : cached.data.basisQuality,
    };
  }

  // Parallel simultaneous fetch of TradingView COMEX GC + TradingView OANDA:XAUUSD
  const [gcTvResp, xauTvResp] = await Promise.all([
    fetch('https://scanner.tradingview.com/futures/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': YAHOO_UA },
      body: JSON.stringify({
        symbols: { tickers: [sym === 'COMEX:GC1!' ? 'COMEX:GC1!' : sym, 'COMEX:GC1!'] },
        columns: ['name', 'close'],
      }),
      signal: AbortSignal.timeout(4500),
    }).catch(() => null),
    fetch('https://scanner.tradingview.com/cfd/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': YAHOO_UA },
      body: JSON.stringify({
        symbols: { tickers: ['OANDA:XAUUSD', 'FX_IDC:XAUUSD'] },
        columns: ['name', 'close'],
      }),
      signal: AbortSignal.timeout(4500),
    }).catch(() => null),
  ]);

  const capturedAt = new Date().toISOString();
  let gcPrice: number | null = null;
  let gcSource = 'Unavailable';
  let resolvedGcSym = sym;

  if (gcTvResp?.ok) {
    const json: any = await gcTvResp.json().catch(() => null);
    const list: any[] = Array.isArray(json?.data) ? json.data : [];
    const exactMatch = list.find((row) => String(row?.s || '').toUpperCase() === sym);
    const fallbackMatch = list.find((row) => Number(row?.d?.[1]) > 500 && Number(row?.d?.[1]) < 20000);
    const picked = exactMatch || fallbackMatch;
    const p = Number(picked?.d?.[1]);
    if (Number.isFinite(p) && p > 500 && p < 20000) {
      gcPrice = Number(p.toFixed(2));
      resolvedGcSym = String(picked?.s || sym);
      gcSource = exactMatch ? `TradingView ${resolvedGcSym}` : `TradingView Front (${resolvedGcSym})`;
    }
  }

  let xauPrice: number | null = null;
  let xauSource = 'Unavailable';
  let xauLiveTv = false;

  if (xauTvResp?.ok) {
    const json: any = await xauTvResp.json().catch(() => null);
    const list: any[] = Array.isArray(json?.data) ? json.data : [];
    const picked =
      list.find((row) => String(row?.s || '').toUpperCase() === 'OANDA:XAUUSD') ||
      list.find((row) => Number(row?.d?.[1]) > 500 && Number(row?.d?.[1]) < 20000);
    const p = Number(picked?.d?.[1]);
    if (Number.isFinite(p) && p > 500 && p < 20000) {
      xauPrice = Number(p.toFixed(2));
      xauSource = `TradingView ${String(picked?.s || 'OANDA:XAUUSD')}`;
      xauLiveTv = true;
    }
  }

  // Fallback to exact Yahoo Finance contract (e.g. GCG27.CMX) then GC=F
  if (gcPrice === null) {
    const yahooCandidates = Array.from(new Set([toYahooContractTicker(sym), 'GC=F']));
    for (const yfSym of yahooCandidates) {
      try {
        const resp = await fetch(
          `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yfSym)}?interval=1d&range=5d`,
          {
            headers: { 'User-Agent': YAHOO_UA },
            signal: AbortSignal.timeout(4500),
          }
        );
        if (resp.ok) {
          const json: any = await resp.json();
          const price = Number(json?.chart?.result?.[0]?.meta?.regularMarketPrice);
          if (Number.isFinite(price) && price > 500 && price < 20000) {
            gcPrice = Number(price.toFixed(2));
            gcSource = `Yahoo Finance ${yfSym}`;
            break;
          }
        }
      } catch {
        // try next fallback
      }
    }
  }

  // Fallback to caller-provided XAU/USD if TradingView CFD scanner was unavailable
  if (xauPrice === null && input.fallbackXauSpotPrice && input.fallbackXauSpotPrice > 500) {
    xauPrice = Number(input.fallbackXauSpotPrice.toFixed(2));
    xauSource = 'Live Feed Cache';
  }

  if (gcPrice === null && cached?.data.gcPrice) {
    return { ...cached.data, basisQuality: 'STALE_CACHE' };
  }

  const basis =
    gcPrice !== null && xauPrice !== null && Math.abs(gcPrice - xauPrice) < 400
      ? Number((gcPrice - xauPrice).toFixed(2))
      : null;

  const basisQuality: GoldBasisQuality =
    basis === null
      ? 'UNAVAILABLE'
      : xauLiveTv && gcSource.startsWith('TradingView')
      ? 'SIMULTANEOUS_LIVE'
      : 'CLIENT_SYNC';

  const snapshot: SimultaneousBasisSnapshot = {
    gcPrice,
    gcSymbol: resolvedGcSym,
    gcSource,
    xauPrice,
    xauSource,
    basis,
    basisQuality,
    capturedAt,
  };

  if (gcPrice !== null) {
    cachedBasisByContract.set(sym, { data: snapshot, fetchedAt: Date.now() });
  }
  return snapshot;
}

export async function fetchCboeGvzYearHistory(): Promise<GoldGvzPoint[]> {
  if (cachedGvzHistory && Date.now() - cachedGvzHistory.fetchedAt < 60 * 60 * 1000) {
    return cachedGvzHistory.data;
  }

  const cboeUrls = [
    'https://cdn-api.cboe.com/api/global/us_indices/daily_prices/GVZ_History.csv',
    'https://cdn.cboe.com/api/global/us_indices/daily_prices/GVZ_History.csv',
  ];
  for (const url of cboeUrls) {
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': YAHOO_UA },
        redirect: 'follow',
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
      // Try next CBOE mirror / Yahoo ^GVZ
    }
  }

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

  let chosenUnix = expiryList[0];
  if (input.requestedExpiryUnix && expiryList.includes(Math.floor(input.requestedExpiryUnix))) {
    chosenUnix = Math.floor(input.requestedExpiryUnix);
  } else if (input.mode === 'MONTHLY') {
    const monthly = availableExpiries.find((e) => e.isMonthly && e.dte >= 10) || availableExpiries.find((e) => e.dte >= 20);
    if (monthly) chosenUnix = monthly.unix;
  } else {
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
      if (Math.abs(gcStrike - input.gcPrice) > 150) continue; // keep ±$150 of GC
      // Use Black-76 futures options Greeks matching COMEX GC
      const b76 = computeBlack76Greeks({
        futuresPrice: input.gcPrice,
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
        delta: b76.delta,
        gamma: b76.gamma,
        vega: b76.vega,
        theta: b76.theta,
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

const lastGoodContextByContract = new Map<string, GoldOptionsContextPayload>();

export async function getGoldOptionsContext(input: {
  xauSpotPrice: number | null;
  contractSymbol?: string;
  requestedExpiryUnix?: number;
  mode?: 'WEEKLY' | 'MONTHLY';
  forceRefresh?: boolean;
}): Promise<GoldOptionsContextPayload> {
  const safeContract = sanitizeGcContractSymbol(input.contractSymbol);
  const availableContracts = getAvailableGcContracts();

  const [basisResult, gvzResult] = await Promise.allSettled([
    fetchSimultaneousGcBasis({
      contractSymbol: safeContract,
      fallbackXauSpotPrice: input.xauSpotPrice,
      forceRefresh: input.forceRefresh,
    }),
    fetchCboeGvzYearHistory(),
  ]);

  const prevCtx = lastGoodContextByContract.get(safeContract) || null;

  const basisSnap: SimultaneousBasisSnapshot =
    basisResult.status === 'fulfilled'
      ? basisResult.value
      : prevCtx
      ? {
          gcPrice: prevCtx.gcPrice,
          gcSymbol: prevCtx.contractSymbol,
          gcSource: prevCtx.gcSource,
          xauPrice: prevCtx.xauSpotPrice,
          xauSource: prevCtx.xauSource,
          basis: prevCtx.basis,
          basisQuality: 'STALE_CACHE',
          capturedAt: prevCtx.basisCapturedAt,
        }
      : {
          gcPrice: null,
          gcSymbol: safeContract,
          gcSource: 'Unavailable',
          xauPrice: input.xauSpotPrice ?? null,
          xauSource: input.xauSpotPrice ? 'Live Feed Cache' : 'Unavailable',
          basis: null,
          basisQuality: 'UNAVAILABLE',
          capturedAt: new Date().toISOString(),
        };

  const gvzHistory: GoldGvzPoint[] =
    gvzResult.status === 'fulfilled' && gvzResult.value.length > 0
      ? gvzResult.value
      : prevCtx?.gvzYearHistory || [];

  const gvzCurrent = gvzHistory.length > 0 ? gvzHistory[gvzHistory.length - 1].value : null;

  let gldProxy: GoldGldChainPayload | null = null;
  if (basisSnap.gcPrice !== null) {
    try {
      gldProxy = await fetchGldScaledOptionsProxy({
        gcPrice: basisSnap.gcPrice,
        requestedExpiryUnix: input.requestedExpiryUnix,
        mode: input.mode,
      });
    } catch {
      gldProxy = prevCtx?.gldProxy || null;
    }
  } else {
    gldProxy = prevCtx?.gldProxy || null;
  }

  const payload: GoldOptionsContextPayload = {
    success: Boolean(basisSnap.gcPrice || gvzCurrent || gldProxy),
    contractSymbol: basisSnap.gcSymbol,
    availableContracts,
    gcPrice: basisSnap.gcPrice,
    gcSource: basisSnap.gcSource,
    xauSpotPrice: basisSnap.xauPrice,
    xauSource: basisSnap.xauSource,
    basis: basisSnap.basis,
    basisQuality: basisSnap.basisQuality,
    basisCapturedAt: basisSnap.capturedAt,
    gvzCurrent,
    gvzYearHistory: gvzHistory,
    gldProxy,
    barchartNote:
      'GC and XAU/USD are fetched simultaneously to minimize basis drift. Greeks use Black-76 futures pricing. Paste or upload Barchart GC Options + Volatility & Greeks CSV for exact COMEX strikes.',
    updatedAt: new Date().toISOString(),
  };

  if (payload.success) {
    lastGoodContextByContract.set(safeContract, payload);
  }

  return payload;
}
