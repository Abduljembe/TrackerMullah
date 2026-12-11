import { useState, useEffect } from 'react';
import { ensureDerivTechnicalsStream } from './derivTechnicals.ts';

export interface TimeframeTechnicals {
  recommendAll?: number;
  recommendMa?: number;
  recommendOther?: number;
  rsi?: number;
  macd?: number;
  macdSignal?: number;
  ema20?: number;
  ema50?: number;
  changePercent?: number;
  atr?: number;
  adx?: number;
  bbUpper?: number;
  bbLower?: number;
}

export interface LiveTvQuote {
  symbol: string;
  price: number;
  bid?: number;
  ask?: number;
  changePercent: number;
  changeValue: number;
  high?: number;
  low?: number;
  open?: number;
  time?: string;
  isFallback?: boolean;
  isLiveDerivTechnicals?: boolean;
  recommendAll?: number;
  recommendMa?: number;
  recommendOther?: number;
  rsi?: number;
  macd?: number;
  macdSignal?: number;
  ema20?: number;
  ema50?: number;
  ema200?: number;
  atr?: number;
  adx?: number;
  bbUpper?: number;
  bbLower?: number;
  pivotMiddle?: number;
  pivotR1?: number;
  pivotS1?: number;
  pivotR2?: number;
  pivotS2?: number;
  stochK?: number;
  stochD?: number;
  volume?: number;
  marketCap?: number;
  peRatio?: number;
  dividendYield?: number;
  high52w?: number;
  low52w?: number;
  timeframeSignals?: Record<string, TimeframeTechnicals>;
}

/**
 * Current TradingView benchmark prices across all Forex, Metals, Indices,
 * Commodities, Yields, Crypto, and US Equities.
 */
export const TV_BENCHMARK_PRICES: Record<string, number> = {
  // Forex Majors
  'EUR/USD': 1.0963,
  EURUSD: 1.0963,
  'GBP/USD': 1.3222,
  GBPUSD: 1.3222,
  'USD/JPY': 159.86,
  USDJPY: 159.86,
  'AUD/USD': 0.6776,
  AUDUSD: 0.6776,
  'USD/CAD': 1.4249,
  USDCAD: 1.4249,
  'USD/CHF': 0.8376,
  USDCHF: 0.8376,
  'NZD/USD': 0.5529,
  NZDUSD: 0.5529,

  // Euro Crosses
  'EUR/GBP': 0.8343,
  EURGBP: 0.8343,
  'EUR/JPY': 176.35,
  EURJPY: 176.35,
  'EUR/CHF': 0.9242,
  EURCHF: 0.9242,
  'EUR/AUD': 1.6281,
  EURAUD: 1.6281,
  'EUR/CAD': 1.5719,
  EURCAD: 1.5719,
  'EUR/NZD': 1.9953,
  EURNZD: 1.9953,

  // Pound Crosses
  'GBP/JPY': 211.37,
  GBPJPY: 211.37,
  'GBP/CHF': 1.1076,
  GBPCHF: 1.1076,
  'GBP/AUD': 1.9513,
  GBPAUD: 1.9513,
  'GBP/CAD': 1.8838,
  GBPCAD: 1.8838,
  'GBP/NZD': 2.3915,
  GBPNZD: 2.3915,

  // Yen & Antipodean Crosses
  'AUD/JPY': 108.32,
  AUDJPY: 108.32,
  'CAD/JPY': 112.20,
  CADJPY: 112.20,
  'CHF/JPY': 190.83,
  CHFJPY: 190.83,
  'NZD/JPY': 88.38,
  NZDJPY: 88.38,
  'AUD/CAD': 0.9654,
  AUDCAD: 0.9654,
  'AUD/NZD': 1.2254,
  AUDNZD: 1.2254,
  'CAD/CHF': 0.5879,
  CADCHF: 0.5879,
  'NZD/CAD': 0.7877,
  NZDCAD: 0.7877,

  // Regional & Exotic FX
  'USD/KES': 129.86,
  USDKES: 129.86,
  'GBP/KES': 171.70,
  GBPKES: 171.70,
  'EUR/KES': 143.68,
  EURKES: 143.68,
  'USD/ZAR': 16.94,
  USDZAR: 16.94,
  'USD/UGX': 4121.20,
  USDUGX: 4121.20,
  'USD/TZS': 2634.00,
  USDTZS: 2634.00,
  'USD/MXN': 18.53,
  USDMXN: 18.53,
  'USD/TRY': 50.37,
  USDTRY: 50.37,
  'USD/SGD': 1.2881,
  USDSGD: 1.2881,

  // Metals & Commodities
  'XAU/USD': 3620.00,
  XAUUSD: 3620.00,
  GOLD: 3620.00,
  'XAG/USD': 49.14,
  XAGUSD: 49.14,
  SILVER: 49.14,
  'XPT/USD': 1496.17,
  XPTUSD: 1496.17,
  'XPD/USD': 1008.70,
  XPDUSD: 1008.70,
  'HG/COPPER': 6.06,
  COPPER: 6.06,
  'XAU/EUR': 3515.65,
  XAUEUR: 3515.65,
  'XAU/KES': 503656.82,
  XAUKES: 503656.82,
  'WTI/USD': 89.08,
  WTI_OIL: 89.08,
  WTICOUSD: 89.08,
  OIL_CRUDE: 89.08,
  BRENT: 96.41,

  // Global Indices & Macro
  US500: 7519.06,
  SPX500: 7519.06,
  SPX: 7519.06,
  US_500: 7519.06,
  NAS100: 27744.26,
  US_TECH: 27744.26,
  USTEC: 27744.26,
  US30: 52225.33,
  WALL_ST: 52225.33,
  DJI: 52225.33,
  GER40: 26742.47,
  GER_40: 26742.47,
  DAX: 26742.47,
  UK100: 10895.20,
  UK_100: 10895.20,
  FRA40: 8364.18,
  JPN225: 61142.13,
  JAP_225: 61142.13,
  HK50: 23637.61,
  AUS200: 9066.80,
  EUSTX50: 6388.67,
  DXY: 103.35,
  US10Y: 5.13,

  // Cryptocurrencies
  BTCUSD: 60200.00,
  'BTC/USD': 60200.00,
  ETHUSD: 1919.20,
  'ETH/USD': 1919.20,
  SOLUSD: 79.30,
  'SOL/USD': 79.30,
  XRPUSD: 1.0141,
  'XRP/USD': 1.0141,
  LTCUSD: 48.96,
  'LTC/USD': 48.96,
  DOGEUSD: 0.06456,
  'DOGE/USD': 0.06456,
  ADAUSD: 0.1702,
  'ADA/USD': 0.1702,
  BNBUSD: 629.01,
  'BNB/USD': 629.01,

  // US Equities
  AAPL: 357.95,
  NVDA: 160.43,
  MSFT: 521.08,
  TSLA: 387.97,
  SPY: 749.82,
  AMZN: 210.50,
  GOOGL: 185.20,
  META: 615.40,

  // Nairobi Securities Exchange (NSEKE) Equities
  SCOM: 35.0,
  EQTY: 100.0,
  KCB: 89.0,
  EABL: 273.0,
  SCBK: 310.0,
  BAT: 550.0,
};

let sharedQuotesCache: Record<string, LiveTvQuote> = {};
let lastSharedFetch = 0;
let inflightPromise: Promise<Record<string, LiveTvQuote>> | null = null;
let sharedEventSource: EventSource | null = null;
let lastSseMessageAt = 0;
let sseDisabledByServerless = false;
let activeFocusSymbol = '';
const subscribers = new Set<(quotes: Record<string, LiveTvQuote>) => void>();

function registerClientAliases(
  target: Record<string, LiveTvQuote>,
  key: string,
  q: LiveTvQuote
) {
  target[key] = q;
  const rawSym = q.symbol || key;
  const clean = (rawSym.includes(':') ? rawSym.split(':')[1] : rawSym)
    .replace('/', '')
    .toUpperCase();
  if (!clean) return;

  const isSecondaryFeed =
    (rawSym === 'TVC:GOLD' && Boolean(target['OANDA:XAUUSD'])) ||
    (rawSym === 'TVC:SILVER' && Boolean(target['OANDA:XAGUSD'])) ||
    (rawSym === 'TVC:PLATINUM' && Boolean(target['OANDA:XPTUSD'])) ||
    (rawSym === 'TVC:PALLADIUM' && Boolean(target['OANDA:XPDUSD'])) ||
    (rawSym === 'OANDA:XCUUSD' && Boolean(target['COMEX:HG1!']));

  if (!isSecondaryFeed) {
    target[clean] = q;
    if (clean.length === 6 && !clean.includes('.') && !clean.includes('!')) {
      target[`${clean.slice(0, 3)}/${clean.slice(3)}`] = q;
    }
  }
  if (clean === 'NDX') {
    target['NAS100'] = q;
    target['US_TECH'] = q;
  } else if (clean === 'SPX') {
    target['US500'] = q;
    target['SPX500'] = q;
  } else if (clean === 'DJI') {
    target['US30'] = q;
    target['WALL_ST'] = q;
  } else if (clean === 'DAX') {
    target['GER40'] = q;
  } else if (clean === 'UKX') {
    target['UK100'] = q;
  } else if (clean === 'NI225') {
    target['JPN225'] = q;
  } else if (clean === 'CL1!') {
    target['WTI/USD'] = q;
    target['WTICOUSD'] = q;
  } else if (clean === 'BTCUSDT') {
    target['BTCUSD'] = q;
    target['BTC/USD'] = q;
  } else if (clean === 'ETHUSDT') {
    target['ETHUSD'] = q;
    target['ETH/USD'] = q;
  } else if (clean === 'SOLUSDT') {
    target['SOLUSD'] = q;
    target['SOL/USD'] = q;
  } else if (clean === 'XRPUSDT') {
    target['XRPUSD'] = q;
    target['XRP/USD'] = q;
  }
}

function mergeQuotesSafely(
  prev: Record<string, LiveTvQuote>,
  incoming: Record<string, LiveTvQuote>,
  forceOverwrite = false
): Record<string, LiveTvQuote> {
  const next: Record<string, LiveTvQuote> = { ...prev };
  for (const [k, q] of Object.entries(incoming)) {
    if (!q || typeof q.price !== 'number' || q.price <= 0) continue;
    const existing = next[k] || next[q.symbol || k];
    if (existing && !existing.isFallback && q.isFallback) continue;
    if (existing?.isLiveDerivTechnicals && !q.isLiveDerivTechnicals) continue;
    if (!forceOverwrite && existing && !existing.isFallback && !q.isFallback && existing.time && q.time) {
      const existingTs = Date.parse(existing.time);
      const incomingTs = Date.parse(q.time);
      if (Number.isFinite(existingTs) && Number.isFinite(incomingTs) && incomingTs + 3000 < existingTs) {
        if (q.timeframeSignals && !existing.timeframeSignals) {
          const enriched: LiveTvQuote = {
            ...q,
            price: existing.price,
            bid: existing.bid,
            ask: existing.ask,
            changePercent: existing.changePercent,
            changeValue: existing.changeValue,
            high: existing.high,
            low: existing.low,
            open: existing.open,
            time: existing.time,
          };
          registerClientAliases(next, k, enriched);
        }
        continue;
      }
    }
    const mergedQuote: LiveTvQuote =
      existing?.timeframeSignals && !q.timeframeSignals
        ? { ...q, timeframeSignals: existing.timeframeSignals }
        : q;
    registerClientAliases(next, k, mergedQuote);
  }
  return next;
}

function notifySubscribers() {
  const snapshot = { ...sharedQuotesCache };
  for (const cb of subscribers) {
    try {
      cb(snapshot);
    } catch {}
  }
}

function ensureSharedStream() {
  if (typeof window === 'undefined') return;
  ensureDerivTechnicalsStream((derivQuotes) => {
    const tagged: Record<string, LiveTvQuote> = {};
    for (const [sym, q] of Object.entries(derivQuotes)) {
      const enriched = { ...q, isLiveDerivTechnicals: true };
      tagged[sym] = enriched;
      tagged[sym.replace('_', '')] = enriched;
      if (sym === 'R_75') {
        tagged['VOL75'] = enriched;
        tagged['V75'] = enriched;
      } else if (sym === 'R_100') {
        tagged['VOL100'] = enriched;
      }
    }
    sharedQuotesCache = mergeQuotesSafely(sharedQuotesCache, tagged);
    notifySubscribers();
  });
  if (typeof EventSource === 'undefined' || sharedEventSource || sseDisabledByServerless) return;
  try {
    const es = new EventSource('/api/tradingview/stream');
    sharedEventSource = es;
    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data?.quotes && typeof data.quotes === 'object' && Object.keys(data.quotes).length > 0) {
          sharedQuotesCache = mergeQuotesSafely(sharedQuotesCache, data.quotes);
          lastSharedFetch = Date.now();
          lastSseMessageAt = Date.now();
          notifySubscribers();
        }
        if (data?.serverlessSnapshot) {
          sseDisabledByServerless = true;
          try { es.close(); } catch {}
          sharedEventSource = null;
        }
      } catch {}
    };
    es.onerror = () => {
      try { es.close(); } catch {}
      sharedEventSource = null;
      if (!sseDisabledByServerless && subscribers.size > 0) {
        setTimeout(() => {
          if (!sseDisabledByServerless && subscribers.size > 0) ensureSharedStream();
        }, 1200);
      }
    };
  } catch {
    sharedEventSource = null;
  }
}

let lastDirectTvFetch = 0;

async function fetchDirectBrowserTradingViewQuotes(force = false): Promise<Record<string, LiveTvQuote>> {
  const now = Date.now();
  if (!force && now - lastDirectTvFetch < 4000) return {};
  lastDirectTvFetch = now;

  const baseCols = [
    'close', 'change', 'change_abs', 'high', 'low', 'open',
    'Recommend.All', 'Recommend.MA', 'Recommend.Other', 'RSI',
    'MACD.macd', 'MACD.signal', 'EMA20', 'EMA50', 'EMA200', 'ATR', 'ADX',
    'BB.upper', 'BB.lower', 'bid', 'ask',
  ];
  const tfBuckets = ['5', '15', '60', '240'] as const;
  const tfFields = ['Recommend.All', 'Recommend.MA', 'Recommend.Other', 'RSI', 'MACD.macd', 'MACD.signal', 'EMA20', 'EMA50', 'change', 'ATR', 'ADX'] as const;
  const columns = [...baseCols, ...tfBuckets.flatMap((tf) => tfFields.map((f) => `${f}|${tf}`))];

  const scans: Array<{ url: string; tickers: string[] }> = [
    {
      url: 'https://scanner.tradingview.com/forex/scan',
      tickers: [
        'FX:EURUSD', 'FX:GBPUSD', 'FX:USDJPY', 'FX:AUDUSD', 'FX:USDCAD', 'FX:USDCHF', 'FX:NZDUSD',
        'FX:EURGBP', 'FX:EURJPY', 'FX:EURCHF', 'FX:EURAUD', 'FX:EURCAD', 'FX:EURNZD',
        'FX:GBPJPY', 'FX:GBPCHF', 'FX:GBPAUD', 'FX:GBPCAD', 'FX:GBPNZD',
        'FX:AUDJPY', 'FX:CADJPY', 'FX:CHFJPY', 'FX:NZDJPY', 'FX:AUDCAD', 'FX:AUDNZD',
        'FX:USDZAR', 'FX:USDMXN', 'FX:USDTRY', 'FX_IDC:USDSGD', 'FX_IDC:USDKES', 'FX_IDC:GBPKES', 'FX_IDC:EURKES',
      ],
    },
    {
      url: 'https://scanner.tradingview.com/cfd/scan',
      tickers: [
        'OANDA:XAUUSD', 'OANDA:XAGUSD', 'OANDA:XPTUSD', 'OANDA:XPDUSD', 'OANDA:XAUEUR',
        'SP:SPX', 'DJ:DJI', 'XETR:DAX', 'TVC:UKX', 'TVC:NI225', 'TVC:HSI', 'TVC:DXY',
      ],
    },
    {
      url: 'https://scanner.tradingview.com/crypto/scan',
      tickers: [
        'BINANCE:BTCUSDT', 'BINANCE:ETHUSDT', 'BINANCE:SOLUSDT', 'BINANCE:XRPUSDT',
        'BINANCE:LTCUSDT', 'BINANCE:DOGEUSDT', 'BINANCE:ADAUSDT', 'BINANCE:BNBUSDT',
      ],
    },
    {
      url: 'https://scanner.tradingview.com/america/scan',
      tickers: ['NASDAQ:NDX', 'NASDAQ:AAPL', 'NASDAQ:NVDA', 'NASDAQ:MSFT', 'NASDAQ:TSLA', 'AMEX:SPY'],
    },
  ];

  const out: Record<string, LiveTvQuote> = {};
  const timeIso = new Date().toISOString();

  await Promise.allSettled(
    scans.map(async ({ url, tickers }) => {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({ symbols: { tickers }, columns }),
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(5500) : undefined,
      });
      if (!resp.ok) return;
      const json = await resp.json();
      const rows = Array.isArray(json?.data) ? json.data : [];
      for (const row of rows) {
        const rawSym = String(row?.s || '');
        const d = row?.d;
        if (!rawSym || !Array.isArray(d)) continue;
        const price = Number(d[0]);
        if (!Number.isFinite(price) || price <= 0) continue;

        const timeframeSignals: Record<string, TimeframeTechnicals> = {
          '1D': {
            recommendAll: typeof d[6] === 'number' ? Math.round(d[6] * 100) / 100 : undefined,
            recommendMa: typeof d[7] === 'number' ? Math.round(d[7] * 100) / 100 : undefined,
            recommendOther: typeof d[8] === 'number' ? Math.round(d[8] * 100) / 100 : undefined,
            rsi: typeof d[9] === 'number' ? Math.round(d[9] * 10) / 10 : undefined,
            macd: typeof d[10] === 'number' ? d[10] : undefined,
            macdSignal: typeof d[11] === 'number' ? d[11] : undefined,
            ema20: typeof d[12] === 'number' ? d[12] : undefined,
            ema50: typeof d[13] === 'number' ? d[13] : undefined,
            changePercent: typeof d[1] === 'number' ? Math.round(d[1] * 100) / 100 : undefined,
            atr: typeof d[15] === 'number' ? d[15] : undefined,
            adx: typeof d[16] === 'number' ? Math.round(d[16] * 10) / 10 : undefined,
          },
        };

        tfBuckets.forEach((tfKey, idx) => {
          const offset = baseCols.length + idx * tfFields.length;
          timeframeSignals[tfKey] = {
            recommendAll: typeof d[offset] === 'number' ? Math.round(d[offset] * 100) / 100 : undefined,
            recommendMa: typeof d[offset + 1] === 'number' ? Math.round(d[offset + 1] * 100) / 100 : undefined,
            recommendOther: typeof d[offset + 2] === 'number' ? Math.round(d[offset + 2] * 100) / 100 : undefined,
            rsi: typeof d[offset + 3] === 'number' ? Math.round(d[offset + 3] * 10) / 10 : undefined,
            macd: typeof d[offset + 4] === 'number' ? d[offset + 4] : undefined,
            macdSignal: typeof d[offset + 5] === 'number' ? d[offset + 5] : undefined,
            ema20: typeof d[offset + 6] === 'number' ? d[offset + 6] : undefined,
            ema50: typeof d[offset + 7] === 'number' ? d[offset + 7] : undefined,
            changePercent: typeof d[offset + 8] === 'number' ? Math.round(d[offset + 8] * 100) / 100 : undefined,
            atr: typeof d[offset + 9] === 'number' ? d[offset + 9] : undefined,
            adx: typeof d[offset + 10] === 'number' ? Math.round(d[offset + 10] * 10) / 10 : undefined,
          };
        });

        const rawBid = typeof d[19] === 'number' && d[19] > 0 ? d[19] : undefined;
        const rawAsk = typeof d[20] === 'number' && d[20] > 0 ? d[20] : undefined;
        let bid: number | undefined;
        let ask: number | undefined;
        if (rawBid && rawAsk && rawAsk >= rawBid) {
          const spread = rawAsk - rawBid;
          const maxSkew = Math.max(spread * 2.5, price * 0.00035);
          if (Math.abs(rawBid - price) <= maxSkew && Math.abs(rawAsk - price) <= maxSkew) {
            bid = rawBid;
            ask = rawAsk;
          }
        }

        out[rawSym] = {
          symbol: rawSym,
          price,
          bid,
          ask,
          changePercent: typeof d[1] === 'number' ? Math.round(d[1] * 100) / 100 : 0,
          changeValue: typeof d[2] === 'number' ? d[2] : 0,
          high: typeof d[3] === 'number' ? d[3] : price,
          low: typeof d[4] === 'number' ? d[4] : price,
          open: typeof d[5] === 'number' ? d[5] : price,
          time: timeIso,
          isFallback: false,
          recommendAll: timeframeSignals['1D'].recommendAll,
          recommendMa: timeframeSignals['1D'].recommendMa,
          recommendOther: timeframeSignals['1D'].recommendOther,
          rsi: timeframeSignals['1D'].rsi,
          macd: timeframeSignals['1D'].macd,
          macdSignal: timeframeSignals['1D'].macdSignal,
          ema20: timeframeSignals['1D'].ema20,
          ema50: timeframeSignals['1D'].ema50,
          ema200: typeof d[14] === 'number' ? d[14] : undefined,
          atr: typeof d[15] === 'number' ? d[15] : undefined,
          adx: typeof d[16] === 'number' ? Math.round(d[16] * 10) / 10 : undefined,
          bbUpper: typeof d[17] === 'number' ? d[17] : undefined,
          bbLower: typeof d[18] === 'number' ? d[18] : undefined,
          timeframeSignals,
        };
      }
    })
  );

  return out;
}

async function fetchSharedQuotes(
  force = false,
  fast = false,
  focusSymbol?: string
): Promise<Record<string, LiveTvQuote>> {
  const now = Date.now();
  const resolvedFocus = (focusSymbol || activeFocusSymbol || '').trim();
  if (resolvedFocus) {
    activeFocusSymbol = resolvedFocus;
  }
  const hasLiveGold = Boolean(sharedQuotesCache['OANDA:XAUUSD'] && !sharedQuotesCache['OANDA:XAUUSD'].isFallback);
  if (!force && hasLiveGold && now - lastSharedFetch < 250 && Object.keys(sharedQuotesCache).length > 0) {
    return sharedQuotesCache;
  }
  if (!force && inflightPromise) return inflightPromise;

  const params = new URLSearchParams();
  if (force) {
    params.set('force', '1');
    params.set('_t', String(now));
  } else if (fast && hasLiveGold) {
    params.set('fast', '1');
  }
  if (resolvedFocus) {
    params.set('focus', resolvedFocus);
  }
  const qs = params.toString();
  const url = qs ? `/api/tradingview/prices?${qs}` : '/api/tradingview/prices';

  const requestPromise = fetch(url, {
    cache: force ? 'no-store' : 'default',
    signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(8000) : undefined,
  })
    .then(async (res) => {
      if (res.ok) {
        const data = await res.json();
        if (data?.quotes && typeof data.quotes === 'object' && Object.keys(data.quotes).length > 0) {
          sharedQuotesCache = mergeQuotesSafely(sharedQuotesCache, data.quotes, force);
          lastSharedFetch = Date.now();
          notifySubscribers();
        }
      }
      const hasLiveCore = Boolean(
        sharedQuotesCache['OANDA:XAUUSD'] &&
          !sharedQuotesCache['OANDA:XAUUSD'].isFallback &&
          sharedQuotesCache['FX:EURUSD'] &&
          !sharedQuotesCache['FX:EURUSD'].isFallback
      );
      if (!hasLiveCore) {
        const directQuotes = await fetchDirectBrowserTradingViewQuotes(force);
        if (Object.keys(directQuotes).length > 0) {
          sharedQuotesCache = mergeQuotesSafely(sharedQuotesCache, directQuotes, force);
          lastSharedFetch = Date.now();
          notifySubscribers();
        }
      }
      return sharedQuotesCache;
    })
    .catch(async () => {
      const directQuotes = await fetchDirectBrowserTradingViewQuotes(force);
      if (Object.keys(directQuotes).length > 0) {
        sharedQuotesCache = mergeQuotesSafely(sharedQuotesCache, directQuotes, force);
        lastSharedFetch = Date.now();
        notifySubscribers();
      }
      return sharedQuotesCache;
    })
    .finally(() => {
      if (inflightPromise === requestPromise) {
        inflightPromise = null;
      }
    });

  inflightPromise = requestPromise;
  return requestPromise;
}

/**
 * Force-refresh live TradingView prices across the entire application and reconnect SSE if needed.
 */
export async function forceRefreshTradingViewQuotes(focusSymbol?: string): Promise<Record<string, LiveTvQuote>> {
  if (focusSymbol) {
    activeFocusSymbol = focusSymbol;
  }
  const sseLooksStale =
    sharedEventSource &&
    (sharedEventSource.readyState !== EventSource.OPEN ||
      (lastSseMessageAt > 0 && Date.now() - lastSseMessageAt > 2500));
  if (sseLooksStale && sharedEventSource) {
    try { sharedEventSource.close(); } catch {}
    sharedEventSource = null;
  }
  ensureSharedStream();
  return fetchSharedQuotes(true, false, activeFocusSymbol);
}

/**
 * Look up a symbol cleanly against the TradingView quote dictionary, handling
 * slashed/unslashed/alias tickers (e.g. EUR/USD -> EURUSD, US_TECH -> NAS100, WTI_OIL -> NYMEX:CL1!).
 */
export function lookupTradingViewQuote(
  quotes: Record<string, LiveTvQuote>,
  symbol: string
): LiveTvQuote | undefined {
  if (!quotes || !symbol) return undefined;
  const upper = symbol.toUpperCase().trim();
  const clean = upper.replace(/[/_\s-]/g, '');

  const aliasMap: Record<string, string[]> = {
    XAUUSD: ['OANDA:XAUUSD', 'XAU/USD', 'XAUUSD', 'TVC:GOLD', 'GOLD'],
    XAGUSD: ['OANDA:XAGUSD', 'XAG/USD', 'XAGUSD', 'TVC:SILVER', 'COMEX:SI1!', 'SILVER'],
    XPTUSD: ['OANDA:XPTUSD', 'XPT/USD', 'XPTUSD', 'TVC:PLATINUM'],
    XPDUSD: ['OANDA:XPDUSD', 'XPD/USD', 'XPDUSD', 'TVC:PALLADIUM'],
    XAUEUR: ['OANDA:XAUEUR', 'XAU/EUR', 'XAUEUR'],
    HGCOPPER: ['COMEX:HG1!', 'OANDA:XCUUSD', 'HG/COPPER', 'COPPER'],
    COPPER: ['COMEX:HG1!', 'OANDA:XCUUSD', 'HG/COPPER'],
    WTIUSD: ['NYMEX:CL1!', 'WTI/USD', 'WTICOUSD', 'OIL_CRUDE', 'WTI'],
    WTIOIL: ['NYMEX:CL1!', 'WTI/USD', 'WTICOUSD', 'OIL_CRUDE', 'WTI'],
    WTICOUSD: ['NYMEX:CL1!', 'WTI/USD', 'OIL_CRUDE', 'WTI'],
    OILCRUDE: ['NYMEX:CL1!', 'WTI/USD', 'WTICOUSD', 'OIL_CRUDE'],
    BRENT: ['ICEEUR:BRN1!', 'BCOUSD', 'UKOIL'],
    US500: ['SP:SPX', 'SPX500', 'SP500', 'US_500'],
    SPX500: ['SP:SPX', 'US500', 'SP500'],
    NAS100: ['NASDAQ:NDX', 'US_TECH', 'USTEC', 'NQ1!'],
    USTECH: ['NASDAQ:NDX', 'NAS100', 'USTEC'],
    US30: ['DJ:DJI', 'WALL_ST', 'DJ30', 'DOW'],
    WALLST: ['DJ:DJI', 'US30', 'DJ30'],
    GER40: ['XETR:DAX', 'GER_40', 'DAX40', 'DAX'],
    UK100: ['TVC:UKX', 'UK_100', 'FTSE'],
    FRA40: ['EURONEXT:PX1', 'PX1'],
    JPN225: ['TVC:NI225', 'JAP_225', 'NIKKEI'],
    JAP225: ['TVC:NI225', 'JPN225', 'NIKKEI'],
    HK50: ['TVC:HSI', 'HSI'],
    AUS200: ['OANDA:AU200AUD', 'AU200AUD'],
    EUSTX50: ['TVC:SX5E', 'SX5E'],
    DXY: ['TVC:DXY', 'USDX'],
    US10Y: ['TVC:US10Y', 'US 10Y'],
    BTCUSD: ['BINANCE:BTCUSDT', 'BTC/USD', 'BTC'],
    ETHUSD: ['BINANCE:ETHUSDT', 'ETH/USD', 'ETH'],
    SOLUSD: ['BINANCE:SOLUSDT', 'SOL/USD', 'SOL'],
    XRPUSD: ['BINANCE:XRPUSDT', 'XRP/USD', 'XRP'],
    LTCUSD: ['BINANCE:LTCUSDT', 'LTC/USD'],
    DOGEUSD: ['BINANCE:DOGEUSDT', 'DOGE/USD'],
    ADAUSD: ['BINANCE:ADAUSDT', 'ADA/USD'],
    BNBUSD: ['BINANCE:BNBUSDT', 'BNB/USD'],
    SCOM: ['NSEKE:SCOM', 'SCOM'],
    EQTY: ['NSEKE:EQTY', 'EQTY'],
    KCB: ['NSEKE:KCB', 'KCB'],
    EABL: ['NSEKE:EABL', 'EABL'],
    SCBK: ['NSEKE:SCBK', 'SCBK'],
    BAT: ['NSEKE:BAT', 'BAT'],
    SPY: ['AMEX:SPY', 'SPY'],
    AMZN: ['NASDAQ:AMZN', 'AMZN'],
    GOOGL: ['NASDAQ:GOOGL', 'GOOGL'],
    META: ['NASDAQ:META', 'META'],
  };

  const candidates = [
    ...(aliasMap[clean] || []),
    `OANDA:${clean}`,
    `FX:${clean}`,
    `FX_IDC:${clean}`,
    `NSEKE:${clean}`,
    `NASDAQ:${clean}`,
    `AMEX:${clean}`,
    `NYSE:${clean}`,
    `SP:${clean}`,
    `DJ:${clean}`,
    `TVC:${clean}`,
    upper,
    upper.replace('/', ''),
    upper.replace('_', ''),
    clean,
  ];

  for (const key of candidates) {
    const q = quotes[key];
    if (q && typeof q.price === 'number' && q.price > 0) {
      return q;
    }
  }
  return undefined;
}

/**
 * Resolve price with TradingView quote first, then TV_BENCHMARK_PRICES, then component fallback.
 */
export function resolveTradingViewPrice(
  quotes: Record<string, LiveTvQuote>,
  symbol: string,
  fallbackPrice: number
): number {
  const q = lookupTradingViewQuote(quotes, symbol);
  if (q && q.price > 0) return q.price;
  const upper = symbol.toUpperCase().trim();
  const clean = upper.replace(/[/_\s-]/g, '');
  return TV_BENCHMARK_PRICES[upper] ?? TV_BENCHMARK_PRICES[clean] ?? fallbackPrice;
}

export function extractMacroCorrelationContext(quotes: Record<string, LiveTvQuote>) {
  const dxy = lookupTradingViewQuote(quotes, 'DXY');
  const us10y = lookupTradingViewQuote(quotes, 'US10Y');
  if (!dxy && !us10y) return undefined;
  return {
    dxyChangePercent: dxy?.changePercent,
    dxyRecAll: dxy?.recommendAll,
    us10yChangePercent: us10y?.changePercent,
    us10yRecAll: us10y?.recommendAll,
  };
}

/**
 * Shared React hook to subscribe any desk or panel to live TradingView quotes.
 */
export function useTradingViewQuotes(
  pollMs: number = 1500,
  focusSymbol?: string
): Record<string, LiveTvQuote> {
  const [quotes, setQuotes] = useState<Record<string, LiveTvQuote>>(sharedQuotesCache);

  useEffect(() => {
    let active = true;
    if (focusSymbol) {
      activeFocusSymbol = focusSymbol;
    }
    const listener = (next: Record<string, LiveTvQuote>) => {
      if (active) setQuotes(next);
    };
    subscribers.add(listener);
    ensureSharedStream();

    if (Object.keys(sharedQuotesCache).length > 0) {
      setQuotes({ ...sharedQuotesCache });
      if (sseDisabledByServerless || Date.now() - lastSseMessageAt > Math.max(pollMs, 600)) {
        fetchSharedQuotes(false, true, focusSymbol);
      }
    } else {
      fetchSharedQuotes(false, false, focusSymbol);
    }

    // Fast poll when SSE hasn't delivered a tick recently OR when running in serverless mode
    const effectiveInterval = sseDisabledByServerless ? Math.min(pollMs, 500) : Math.min(pollMs, 1000);
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!sseDisabledByServerless && sharedEventSource && lastSseMessageAt > 0 && Date.now() - lastSseMessageAt > 8000) {
        // Recover silently hung EventSource
        try { sharedEventSource.close(); } catch {}
        sharedEventSource = null;
        ensureSharedStream();
      }
      const hasLiveGold = Boolean(sharedQuotesCache['OANDA:XAUUSD'] && !sharedQuotesCache['OANDA:XAUUSD'].isFallback);
      const sseStale = sseDisabledByServerless || Date.now() - lastSseMessageAt > Math.max(effectiveInterval, 700);
      if ((!hasLiveGold || sseStale) && !inflightPromise) {
        fetchSharedQuotes(!hasLiveGold, hasLiveGold, activeFocusSymbol || focusSymbol);
      }
    }, effectiveInterval);

    return () => {
      active = false;
      subscribers.delete(listener);
      clearInterval(timer);
    };
  }, [pollMs, focusSymbol]);

  return quotes;
}
