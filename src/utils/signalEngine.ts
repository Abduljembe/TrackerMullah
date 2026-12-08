import type { LiveTvQuote, TimeframeTechnicals } from './tradingViewSync.ts';

export const MAX_RISK_REWARD = 5.0;

export type SignalDirection = 'BUY' | 'SELL';
export type SignalAction = 'STRONG BUY' | 'BUY' | 'NEUTRAL' | 'SELL' | 'STRONG SELL';
export type TimeframeCategory = 'Ultra-Scalp' | 'Scalp' | 'Intraday' | 'Swing' | 'Position';
export type ExecutionMode = 'MARKET_NOW' | 'PULLBACK_LIMIT' | 'WAIT_FOR_CONFIRMATION';
export type SignalGrade = 'A+' | 'A' | 'B' | 'C';
export type SignalTier = 'CONFIRMED' | 'EARLY_BIAS';

export interface SignalCandleInput {
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  takerBuyVolume?: number;
  timeLabel?: string;
}

export interface OrderBlockZoneInput {
  type: 'BULLISH' | 'BEARISH';
  kind?: string;
  priceLow: number;
  priceHigh: number;
  midpoint: number;
  status?: string;
}

export interface LiquidityPoolInput {
  type: string;
  price: number;
}

export interface ScorecardEdgeInput {
  winRate: number;
  sampleSize: number;
  scoreDelta: number;
  note: string;
}

export interface MacroCorrelationContext {
  dxyChangePercent?: number;
  dxyRecAll?: number;
  us10yChangePercent?: number;
  us10yRecAll?: number;
  currencyStrengths?: Record<string, number>;
}

export interface PairStrategyProfile {
  archetype:
    | 'GOLD_MACRO'
    | 'PRECIOUS_METAL'
    | 'JPY_CARRY_CROSS'
    | 'MAJOR_USD_SESSION'
    | 'COMMODITY_FX'
    | 'CROSS_EXOTIC_SWING'
    | 'US_INDEX_MOMENTUM'
    | 'CRYPTO_BETA'
    | 'SYNTHETIC_SPIKE'
    | 'EQUITY_SWING';
  preferredTimeframes: string[];
  minTrendAdx: number;
  oscillatorBiasAdj: number;
  strategyLabel: string;
}

export function getPairStrategyProfile(symbol: string, market?: string): PairStrategyProfile {
  const s = symbol.toUpperCase().replace(/[^A-Z0-9_]/g, '');

  if (s.includes('XAU') || s.includes('GOLD')) {
    return {
      archetype: 'GOLD_MACRO',
      preferredTimeframes: ['15m', '1H', '5m', '4H'],
      minTrendAdx: 19,
      oscillatorBiasAdj: 0.05,
      strategyLabel: 'Gold Macro Liquidity & DXY/Yield Inverse',
    };
  }
  if (s.includes('XAG') || s.includes('XPT') || s.includes('XPD') || market === 'METALS') {
    return {
      archetype: 'PRECIOUS_METAL',
      preferredTimeframes: ['1H', '4H', '15m', '1D'],
      minTrendAdx: 19,
      oscillatorBiasAdj: 0,
      strategyLabel: 'Metals Structural Swing & Commodity Flow',
    };
  }
  if (s.includes('BOOM') || s.includes('CRASH') || s.includes('R_') || s.includes('1HZ') || s === 'STP' || market === 'SYNTHETICS') {
    return {
      archetype: 'SYNTHETIC_SPIKE',
      preferredTimeframes: s.includes('BOOM') || s.includes('CRASH') ? ['1m', '5m', '15m'] : ['5m', '15m', '1H'],
      minTrendAdx: 18,
      oscillatorBiasAdj: 0.12,
      strategyLabel: s.includes('BOOM') || s.includes('CRASH') ? 'Synthetic Spike Order-Block Timing' : '24/7 Volatility Mean-Trend Engine',
    };
  }
  if (s.includes('BTC') || s.includes('ETH') || s.includes('SOL') || s.includes('XRP') || s.includes('BNB') || market === 'CRYPTO') {
    return {
      archetype: 'CRYPTO_BETA',
      preferredTimeframes: ['15m', '1H', '4H', '1D'],
      minTrendAdx: 20,
      oscillatorBiasAdj: 0.04,
      strategyLabel: '24/7 Spot Volume & Momentum Expansion',
    };
  }
  if (s.includes('NAS') || s.includes('US30') || s.includes('US500') || s.includes('GER') || s.includes('UK100') || s.includes('JPN') || market === 'INDICES') {
    return {
      archetype: 'US_INDEX_MOMENTUM',
      preferredTimeframes: ['15m', '5m', '1H', '4H'],
      minTrendAdx: 19,
      oscillatorBiasAdj: -0.05,
      strategyLabel: 'Index Cash-Open VWAP & Momentum Drive',
    };
  }
  if (market === 'NSE' || market === 'US') {
    return {
      archetype: 'EQUITY_SWING',
      preferredTimeframes: ['1D', '4H', '1H', '1W'],
      minTrendAdx: 18,
      oscillatorBiasAdj: -0.1,
      strategyLabel: market === 'NSE' ? 'NSE Institutional Accumulation' : 'US Equity Institutional Trend',
    };
  }
  if (s.includes('KES') || s.includes('ZAR') || s.includes('MXN') || s.includes('TRY') || s.includes('UGX') || s.includes('TZS')) {
    return {
      archetype: 'CROSS_EXOTIC_SWING',
      preferredTimeframes: ['4H', '1D', '1H'],
      minTrendAdx: 20,
      oscillatorBiasAdj: -0.1,
      strategyLabel: 'Carry Differential & Swing Trend Follow',
    };
  }
  if (s.includes('JPY')) {
    return {
      archetype: 'JPY_CARRY_CROSS',
      preferredTimeframes: ['1H', '15m', '4H', '5m'],
      minTrendAdx: 20,
      oscillatorBiasAdj: 0,
      strategyLabel: 'JPY Carry & Yield-Spread Impulse',
    };
  }
  if (s.includes('AUD') || s.includes('NZD') || s.includes('CAD')) {
    return {
      archetype: 'COMMODITY_FX',
      preferredTimeframes: ['1H', '4H', '15m'],
      minTrendAdx: 18.5,
      oscillatorBiasAdj: -0.04,
      strategyLabel: 'Commodity-Beta & Risk-Appetite Divergence',
    };
  }
  return {
    archetype: 'MAJOR_USD_SESSION',
    preferredTimeframes: ['15m', '1H', '4H', '5m'],
    minTrendAdx: 18,
    oscillatorBiasAdj: 0,
    strategyLabel: 'London/NY Killzone Structure & Liquidity',
  };
}

const STRENGTH_BENCHMARK_FX_PAIRS = [
  'EURUSD',
  'GBPUSD',
  'USDJPY',
  'AUDUSD',
  'USDCAD',
  'USDCHF',
  'NZDUSD',
  'EURGBP',
  'EURJPY',
  'GBPJPY',
  'AUDJPY',
  'CADJPY',
  'USDKES',
  'EURKES',
  'GBPKES',
] as const;

/**
 * Computes live relative currency strength (-3.0 to +3.0) across major & regional currencies
 * directly from live TradingView cross-pair performance & technical ratings.
 */
export function computeCurrencyStrengthFromQuotes(
  quotes: Record<string, Partial<LiveTvQuote>>,
  timeframe?: string
): Record<string, number> {
  const accum: Record<string, number> = {};
  const counts: Record<string, number> = {};
  if (!quotes || typeof quotes !== 'object') return {};

  for (const pair of STRENGTH_BENCHMARK_FX_PAIRS) {
    const q =
      quotes[pair] ||
      quotes[`FX:${pair}`] ||
      quotes[`OANDA:${pair}`] ||
      quotes[`FX_IDC:${pair}`] ||
      quotes[`${pair.slice(0, 3)}/${pair.slice(3)}`];
    if (!q || typeof q.price !== 'number' || q.price <= 0) continue;

    const tfSlice = timeframe ? resolveQuoteForTimeframe(q, timeframe) : q;
    const chp = typeof tfSlice.changePercent === 'number' ? tfSlice.changePercent : (q.changePercent ?? 0);
    const rec = typeof tfSlice.recommendAll === 'number' ? tfSlice.recommendAll : (q.recommendAll ?? 0);
    const rsi = typeof tfSlice.rsi === 'number' ? tfSlice.rsi : q.rsi;
    const rsiBias = typeof rsi === 'number' ? (rsi - 50) / 25 : 0;

    // Combined directional impulse of BASE vs QUOTE on this pair
    const pairImpulse = Math.max(-2.5, Math.min(2.5, chp * 1.35 + rec * 1.15 + rsiBias * 0.5));
    const base = pair.slice(0, 3);
    const quoteCcy = pair.slice(3, 6);

    accum[base] = (accum[base] || 0) + pairImpulse;
    counts[base] = (counts[base] || 0) + 1;
    accum[quoteCcy] = (accum[quoteCcy] || 0) - pairImpulse;
    counts[quoteCcy] = (counts[quoteCcy] || 0) + 1;
  }

  const normalized: Record<string, number> = {};
  for (const [ccy, total] of Object.entries(accum)) {
    const cnt = counts[ccy] || 1;
    normalized[ccy] = Number(Math.max(-3.0, Math.min(3.0, total / cnt)).toFixed(2));
  }
  return normalized;
}

function evaluateCurrencyPairStrength(
  symbol: string,
  direction: SignalDirection,
  strengths?: Record<string, number>
): { spread: number; aligned: boolean; scoreDelta: number; note?: string } {
  const clean = symbol.toUpperCase().replace(/[^A-Z]/g, '');
  if (!strengths || clean.length !== 6 || clean.startsWith('XAU') || clean.startsWith('XAG') || clean.startsWith('XPT') || clean.startsWith('XPD')) {
    return { spread: 0, aligned: true, scoreDelta: 0 };
  }
  const base = clean.slice(0, 3);
  const quote = clean.slice(3, 6);
  const baseStr = strengths[base];
  const quoteStr = strengths[quote];
  if (typeof baseStr !== 'number' || typeof quoteStr !== 'number') {
    return { spread: 0, aligned: true, scoreDelta: 0 };
  }

  const diff = Number((baseStr - quoteStr).toFixed(2)); // >0 favors BUY, <0 favors SELL
  const absDiff = Math.abs(diff);
  const fmt = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;
  if (absDiff < 0.22) {
    return {
      spread: diff,
      aligned: true,
      scoreDelta: -2,
      note: `Balanced FX Strength: ${base}(${fmt(baseStr)}) vs ${quote}(${fmt(quoteStr)})`,
    };
  }
  const matchesDirection = (direction === 'BUY' && diff > 0) || (direction === 'SELL' && diff < 0);
  if (matchesDirection) {
    return {
      spread: diff,
      aligned: true,
      scoreDelta: absDiff >= 0.85 ? 5 : 3,
      note: `${base}(${fmt(baseStr)}) vs ${quote}(${fmt(quoteStr)}) Strength Edge`,
    };
  }
  return {
    spread: diff,
    aligned: false,
    scoreDelta: absDiff >= 0.85 ? -6 : -3,
    note: `Strength Conflict: ${base}(${fmt(baseStr)}) vs ${quote}(${fmt(quoteStr)})`,
  };
}

export interface NewsHazardInput {
  isHazardWindow: boolean;
  severity: 'HIGH_PAUSE' | 'MEDIUM_CAUTION' | 'CLEAR';
  title?: string;
  currency?: string;
  minutesToNext?: number | null;
}

export interface SessionTimingInfo {
  sessionName: string;
  quality: 'PRIME' | 'ACTIVE' | 'OFF_PEAK';
  scoreDelta: number;
  note: string;
}

export interface TimeframeProfile {
  normalized: string;
  label: string;
  category: TimeframeCategory;
  /** Scales SL/TP volatility relative to a 1H baseline */
  volatilityScale: number;
  /** High-probability conservative TP1 Risk-Reward multiple (auto-breakeven trigger) */
  baseTp1RR: number;
  /** Realistic structural TP2 Risk-Reward multiple (strictly <= 5.0) */
  baseTp2RR: number;
  /** Preferred directional weighting: faster oscillators vs structural EMAs */
  oscillatorWeight: number;
  trendWeight: number;
}

/**
 * Normalizes any timeframe string (e.g. "M1", "1m", "15m", "1H", "H4", "1D", "1W", "1M")
 * while carefully distinguishing "1m" (1-minute) from "1M" (1-month).
 */
export function getTimeframeProfile(rawTf?: string): TimeframeProfile {
  const tf = (rawTf || 'M5').trim();

  // Case-sensitive check for "1M" (1 Month) vs "1m" / "M1" (1 Minute)
  if (tf === '1M' || tf === 'M' || tf === 'MN' || tf === 'MN1' || tf.toUpperCase() === '6M' || tf.toUpperCase() === '1Y' || tf.toUpperCase() === 'ALL') {
    const label = tf === '1M' || tf === 'M' || tf === 'MN' || tf === 'MN1' ? '1M' : tf.toUpperCase();
    return {
      normalized: label,
      label,
      category: 'Position',
      volatilityScale: label === '1M' ? 3.8 : 4.5,
      baseTp1RR: 1.4,
      baseTp2RR: 3.0,
      oscillatorWeight: 0.25,
      trendWeight: 0.75,
    };
  }

  const upper = tf.toUpperCase();
  if (upper === '1S') {
    return {
      normalized: '1s',
      label: '1s',
      category: 'Ultra-Scalp',
      volatilityScale: 0.22,
      baseTp1RR: 1.1,
      baseTp2RR: 1.8,
      oscillatorWeight: 0.75,
      trendWeight: 0.25,
    };
  }
  if (upper === 'M1' || upper === '1M_SCALP' || tf === '1m') {
    return {
      normalized: 'M1',
      label: '1m',
      category: 'Scalp',
      volatilityScale: 0.30,
      baseTp1RR: 1.15,
      baseTp2RR: 1.9,
      oscillatorWeight: 0.7,
      trendWeight: 0.3,
    };
  }
  if (upper === 'M3' || tf === '3m') {
    return {
      normalized: 'M3',
      label: '3m',
      category: 'Scalp',
      volatilityScale: 0.40,
      baseTp1RR: 1.15,
      baseTp2RR: 2.0,
      oscillatorWeight: 0.65,
      trendWeight: 0.35,
    };
  }
  if (upper === 'M5' || tf === '5m') {
    return {
      normalized: 'M5',
      label: '5m',
      category: 'Scalp',
      volatilityScale: 0.50,
      baseTp1RR: 1.2,
      baseTp2RR: 2.1,
      oscillatorWeight: 0.6,
      trendWeight: 0.4,
    };
  }
  if (upper === 'M15' || tf === '15m') {
    return {
      normalized: 'M15',
      label: '15m',
      category: 'Scalp',
      volatilityScale: 0.72,
      baseTp1RR: 1.25,
      baseTp2RR: 2.3,
      oscillatorWeight: 0.55,
      trendWeight: 0.45,
    };
  }
  if (upper === 'M30' || tf === '30m' || upper === '45M' || tf === '45m') {
    const lbl = upper === '45M' ? '45m' : '30m';
    return {
      normalized: upper === '45M' ? '45m' : 'M30',
      label: lbl,
      category: 'Intraday',
      volatilityScale: 0.90,
      baseTp1RR: 1.3,
      baseTp2RR: 2.4,
      oscillatorWeight: 0.48,
      trendWeight: 0.52,
    };
  }
  if (upper === 'H1' || tf === '1H') {
    return {
      normalized: 'H1',
      label: '1H',
      category: 'Intraday',
      volatilityScale: 1.15,
      baseTp1RR: 1.3,
      baseTp2RR: 2.5,
      oscillatorWeight: 0.42,
      trendWeight: 0.58,
    };
  }
  if (upper === 'H2' || tf === '2H') {
    return {
      normalized: 'H2',
      label: '2H',
      category: 'Intraday',
      volatilityScale: 1.45,
      baseTp1RR: 1.35,
      baseTp2RR: 2.6,
      oscillatorWeight: 0.38,
      trendWeight: 0.62,
    };
  }
  if (upper === 'H4' || tf === '4H') {
    return {
      normalized: 'H4',
      label: '4H',
      category: 'Swing',
      volatilityScale: 1.95,
      baseTp1RR: 1.35,
      baseTp2RR: 2.8,
      oscillatorWeight: 0.33,
      trendWeight: 0.67,
    };
  }
  if (upper === 'D1' || upper === '1D' || upper === 'DAILY') {
    return {
      normalized: 'D1',
      label: '1D',
      category: 'Swing',
      volatilityScale: 2.65,
      baseTp1RR: 1.4,
      baseTp2RR: 3.0,
      oscillatorWeight: 0.3,
      trendWeight: 0.7,
    };
  }
  if (upper === 'W1' || upper === '1W' || upper === 'WEEKLY') {
    return {
      normalized: 'W1',
      label: '1W',
      category: 'Position',
      volatilityScale: 3.30,
      baseTp1RR: 1.4,
      baseTp2RR: 3.2,
      oscillatorWeight: 0.25,
      trendWeight: 0.75,
    };
  }

  return {
    normalized: 'M5',
    label: '5m',
    category: 'Scalp',
    volatilityScale: 0.50,
    baseTp1RR: 1.2,
    baseTp2RR: 2.1,
    oscillatorWeight: 0.6,
    trendWeight: 0.4,
  };
}

export function clampRiskRewardRatio(rr: number, minRR = 1.1): number {
  if (!Number.isFinite(rr) || rr <= 0) return 2.0;
  return Number(Math.min(MAX_RISK_REWARD, Math.max(minRR, rr)).toFixed(1));
}

export function formatRiskReward(rr: number): string {
  return `1:${clampRiskRewardRatio(rr).toFixed(1)}`;
}

/**
 * Maps a normalized timeframe to the nearest TradingView scanner timeframe bucket key
 * (`1`, `5`, `15`, `30`, `60`, `240`, `1D`, `1W`, `1M`).
 */
export function mapToTvScannerBucket(rawTf?: string): string {
  const tf = getTimeframeProfile(rawTf).normalized;
  if (tf === '1s' || tf === 'M1') return '1';
  if (tf === 'M3' || tf === 'M5') return '5';
  if (tf === 'M15') return '15';
  if (tf === 'M30' || tf === '45m') return '30';
  if (tf === 'H1' || tf === 'H2') return '60';
  if (tf === 'H4') return '240';
  if (tf === 'W1') return '1W';
  if (tf === '1M' || tf === '6M' || tf === '1Y' || tf === 'ALL') return '1M';
  return '1D';
}

export function resolveQuoteForTimeframe(
  quote: Partial<LiveTvQuote> | undefined,
  timeframe: string
): TimeframeTechnicals & { price?: number; open?: number; adx?: number; atr?: number } {
  if (!quote) return {};
  const bucket = mapToTvScannerBucket(timeframe);
  const tfSlice = quote.timeframeSignals?.[bucket];
  if (!tfSlice) {
    return {
      recommendAll: quote.recommendAll,
      recommendMa: quote.recommendMa,
      recommendOther: quote.recommendOther,
      rsi: quote.rsi,
      macd: quote.macd,
      macdSignal: quote.macdSignal,
      ema20: quote.ema20,
      ema50: quote.ema50,
      changePercent: quote.changePercent,
      atr: quote.atr,
      adx: quote.adx,
      bbUpper: quote.bbUpper,
      bbLower: quote.bbLower,
      price: quote.price,
      open: quote.open,
    };
  }
  return {
    recommendAll: typeof tfSlice.recommendAll === 'number' ? tfSlice.recommendAll : quote.recommendAll,
    recommendMa: typeof tfSlice.recommendMa === 'number' ? tfSlice.recommendMa : quote.recommendMa,
    recommendOther: typeof tfSlice.recommendOther === 'number' ? tfSlice.recommendOther : quote.recommendOther,
    rsi: typeof tfSlice.rsi === 'number' ? tfSlice.rsi : quote.rsi,
    macd: typeof tfSlice.macd === 'number' ? tfSlice.macd : quote.macd,
    macdSignal: typeof tfSlice.macdSignal === 'number' ? tfSlice.macdSignal : quote.macdSignal,
    ema20: typeof tfSlice.ema20 === 'number' ? tfSlice.ema20 : quote.ema20,
    ema50: typeof tfSlice.ema50 === 'number' ? tfSlice.ema50 : quote.ema50,
    changePercent: typeof tfSlice.changePercent === 'number' ? tfSlice.changePercent : quote.changePercent,
    atr: typeof tfSlice.atr === 'number' ? tfSlice.atr : quote.atr,
    adx: typeof tfSlice.adx === 'number' ? tfSlice.adx : quote.adx,
    bbUpper: typeof tfSlice.bbUpper === 'number' ? tfSlice.bbUpper : quote.bbUpper,
    bbLower: typeof tfSlice.bbLower === 'number' ? tfSlice.bbLower : quote.bbLower,
    price: quote.price,
    open: quote.open,
  };
}

/**
 * Evaluates current market session liquidity quality so setups during dead rollover
 * hours are tempered while London/NY overlaps & active cash sessions get priority.
 */
export function evaluateTradingSession(
  symbol: string,
  market?: string,
  now: Date = new Date()
): SessionTimingInfo {
  const s = symbol.toUpperCase();
  const utcHour = now.getUTCHours() + now.getUTCMinutes() / 60;
  const day = now.getUTCDay(); // 0=Sun, 6=Sat

  const isCryptoOrSynth =
    market === 'CRYPTO' ||
    market === 'SYNTHETICS' ||
    s.includes('BTC') ||
    s.includes('ETH') ||
    s.includes('SOL') ||
    s.includes('XRP') ||
    s.includes('R_') ||
    s.includes('1HZ') ||
    s.includes('BOOM') ||
    s.includes('CRASH') ||
    s.includes('STP');

  if (isCryptoOrSynth) {
    if (utcHour >= 12 && utcHour <= 20) {
      return {
        sessionName: '24/7 Peak US Volume',
        quality: 'PRIME',
        scoreDelta: 2,
        note: 'High-liquidity 24/7 window with tight spreads.',
      };
    }
    return {
      sessionName: '24/7 Continuous Session',
      quality: 'ACTIVE',
      scoreDelta: 0,
      note: '24/7 algorithmic feed active.',
    };
  }

  if (market === 'NSE' || s.includes('KES')) {
    // Nairobi cash session: 06:00 - 12:00 UTC (09:00 - 15:00 EAT) Mon-Fri
    if (day >= 1 && day <= 5 && utcHour >= 6 && utcHour <= 12.25) {
      return {
        sessionName: 'Nairobi Cash Session (EAT)',
        quality: 'PRIME',
        scoreDelta: 2,
        note: 'Active NSE/CBK East Africa institutional liquidity.',
      };
    }
    return {
      sessionName: 'NSE / CBK After-Hours',
      quality: 'OFF_PEAK',
      scoreDelta: -2,
      note: 'Outside Nairobi cash session — confirm spread at open.',
    };
  }

  const isUsEquityOrIndex =
    market === 'US' ||
    market === 'INDICES' ||
    s.includes('NAS') ||
    s.includes('US30') ||
    s.includes('US500') ||
    s.includes('SPX') ||
    s.includes('DJI');

  if (isUsEquityOrIndex) {
    if (day >= 1 && day <= 5 && utcHour >= 13.5 && utcHour <= 20.0) {
      return {
        sessionName: 'New York Cash Session',
        quality: 'PRIME',
        scoreDelta: 3,
        note: 'Peak US cash equity & futures order flow.',
      };
    }
    if (day >= 1 && day <= 5 && utcHour >= 7.0 && utcHour < 13.5) {
      return {
        sessionName: 'London Pre-Market Flow',
        quality: 'ACTIVE',
        scoreDelta: 0,
        note: 'European session futures volume active.',
      };
    }
    return {
      sessionName: 'After-Hours / Rollover',
      quality: 'OFF_PEAK',
      scoreDelta: -3,
      note: 'Thin after-hours index liquidity — avoid chasing breakouts.',
    };
  }

  // Forex & Spot Metals (London 07:00-16:00 UTC, NY 12:00-20:00 UTC, Overlap 12:00-16:00 UTC)
  if (utcHour >= 12.0 && utcHour <= 16.5) {
    return {
      sessionName: 'London / NY Overlap',
      quality: 'PRIME',
      scoreDelta: 3,
      note: 'Peak institutional FX & Gold killzone liquidity.',
    };
  }
  if ((utcHour >= 7.0 && utcHour < 12.0) || (utcHour > 16.5 && utcHour <= 20.0)) {
    return {
      sessionName: utcHour < 12.0 ? 'London Session' : 'New York Session',
      quality: 'ACTIVE',
      scoreDelta: 1,
      note: 'Healthy directional liquidity window.',
    };
  }
  if (utcHour >= 21.0 || utcHour < 1.0) {
    return {
      sessionName: 'NY Rollover / Dead Zone',
      quality: 'OFF_PEAK',
      scoreDelta: -4,
      note: 'Wide rollover spreads & low follow-through — higher fakeout risk.',
    };
  }
  return {
    sessionName: 'Asian Liquidity Session',
    quality: 'ACTIVE',
    scoreDelta: -1,
    note: 'Range-prone Asian flow — favor structure & tight TP1.',
  };
}

export function getHigherTimeframeChain(rawTf: string): string[] {
  const norm = getTimeframeProfile(rawTf).normalized;
  if (norm === '1s' || norm === 'M1' || norm === 'M3' || norm === 'M5') return ['15m', '1H'];
  if (norm === 'M15' || norm === 'M30' || norm === '45m') return ['1H', '4H'];
  if (norm === 'H1' || norm === 'H2') return ['4H', '1D'];
  if (norm === 'H4') return ['1D', '1W'];
  if (norm === 'D1') return ['1W'];
  return [];
}

function evaluateMacroCorrelation(
  symbol: string,
  direction: SignalDirection,
  macro?: MacroCorrelationContext
): { aligned: boolean; scoreDelta: number; note: string } {
  if (!macro || (typeof macro.dxyChangePercent !== 'number' && typeof macro.us10yChangePercent !== 'number')) {
    return { aligned: true, scoreDelta: 0, note: 'Macro DXY/US10Y Neutral' };
  }
  const s = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  // Inverse USD correlation assets (rise when DXY/Yields fall)
  const isInverseUsd =
    s.includes('XAU') ||
    s.includes('XAG') ||
    s.startsWith('EURUSD') ||
    s.startsWith('GBPUSD') ||
    s.startsWith('AUDUSD') ||
    s.startsWith('NZDUSD') ||
    s.includes('NAS') ||
    s.includes('US500') ||
    s.includes('US30') ||
    s.includes('BTC') ||
    s.includes('ETH') ||
    s.includes('SOL');

  // Direct USD base correlation assets (rise when DXY/Yields rise)
  const isDirectUsd =
    s.startsWith('USDJPY') ||
    s.startsWith('USDCAD') ||
    s.startsWith('USDCHF') ||
    s.startsWith('USDKES') ||
    s.startsWith('USDZAR');

  if (!isInverseUsd && !isDirectUsd) {
    return { aligned: true, scoreDelta: 0, note: 'Cross-Pair / Local Flow' };
  }

  const dxyChg = typeof macro.dxyChangePercent === 'number' ? macro.dxyChangePercent : 0;
  const dxyRec = typeof macro.dxyRecAll === 'number' ? macro.dxyRecAll : 0;
  const y10Chg = typeof macro.us10yChangePercent === 'number' ? macro.us10yChangePercent : 0;

  const usdMacroScore =
    (Math.abs(dxyChg) > 0.05 ? Math.sign(dxyChg) : 0) +
    (Math.abs(dxyRec) > 0.15 ? Math.sign(dxyRec) : 0) +
    (Math.abs(y10Chg) > 0.1 ? Math.sign(y10Chg) * 0.8 : 0);

  if (Math.abs(usdMacroScore) < 0.8) {
    return { aligned: true, scoreDelta: 0, note: 'DXY & US10Y Yields Flat' };
  }

  const usdBullish = usdMacroScore > 0;
  const assetExpectedBull = isInverseUsd ? !usdBullish : usdBullish;
  const alignsWithTrade = (direction === 'BUY' && assetExpectedBull) || (direction === 'SELL' && !assetExpectedBull);

  if (alignsWithTrade) {
    return {
      aligned: true,
      scoreDelta: 4,
      note: `Macro Tailwind: ${usdBullish ? 'Rising' : 'Falling'} DXY & US10Y support ${direction}`,
    };
  }
  return {
    aligned: false,
    scoreDelta: -5,
    note: `Macro Headwind: ${usdBullish ? 'Rising' : 'Falling'} DXY & US10Y oppose ${direction}`,
  };
}

export interface CandleTechnicalSummary {
  ema20: number;
  ema50: number;
  ema200?: number;
  rsi: number;
  macd: number;
  macdSignal: number;
  adx: number;
  atr: number;
  bbUpper: number;
  bbLower: number;
  swingHigh: number;
  swingLow: number;
  bosDirection?: SignalDirection;
}

function calcEmaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

/**
 * Computes institutional technical indicators directly from real OHLCV candles
 * so signals never depend solely on delayed summary quotes.
 */
export function computeCandleTechnicalSummary(candles?: SignalCandleInput[]): CandleTechnicalSummary | null {
  if (!Array.isArray(candles) || candles.length < 26) return null;
  const closes = candles.map((c) => c.close);
  const n = closes.length;

  const ema20Arr = calcEmaSeries(closes, 20);
  const ema50Arr = calcEmaSeries(closes, 50);
  const ema200Arr = n >= 120 ? calcEmaSeries(closes, 200) : undefined;
  const ema12Arr = calcEmaSeries(closes, 12);
  const ema26Arr = calcEmaSeries(closes, 26);
  const macdLine = ema12Arr.map((v, i) => v - ema26Arr[i]);
  const macdSigArr = calcEmaSeries(macdLine, 9);

  // Wilder RSI(14)
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= 14; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) avgGain += d;
    else avgLoss += Math.abs(d);
  }
  avgGain /= 14;
  avgLoss /= 14;
  for (let i = 15; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * 13 + (d > 0 ? d : 0)) / 14;
    avgLoss = (avgLoss * 13 + (d < 0 ? Math.abs(d) : 0)) / 14;
  }
  const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  // Wilder ATR(14) & ADX(14)
  let trSmooth = 0;
  let plusDmSmooth = 0;
  let minusDmSmooth = 0;
  const dxValues: number[] = [];
  for (let i = 1; i < n; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    const upMove = cur.high - prev.high;
    const downMove = prev.low - cur.low;
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;

    if (i <= 14) {
      trSmooth += tr;
      plusDmSmooth += plusDm;
      minusDmSmooth += minusDm;
      if (i === 14 && trSmooth > 0) {
        const pDi = (plusDmSmooth / trSmooth) * 100;
        const mDi = (minusDmSmooth / trSmooth) * 100;
        const sumDi = pDi + mDi;
        dxValues.push(sumDi > 0 ? (Math.abs(pDi - mDi) / sumDi) * 100 : 0);
      }
    } else {
      trSmooth = trSmooth - trSmooth / 14 + tr;
      plusDmSmooth = plusDmSmooth - plusDmSmooth / 14 + plusDm;
      minusDmSmooth = minusDmSmooth - minusDmSmooth / 14 + minusDm;
      if (trSmooth > 0) {
        const pDi = (plusDmSmooth / trSmooth) * 100;
        const mDi = (minusDmSmooth / trSmooth) * 100;
        const sumDi = pDi + mDi;
        dxValues.push(sumDi > 0 ? (Math.abs(pDi - mDi) / sumDi) * 100 : 0);
      }
    }
  }
  const atr = trSmooth > 0 ? trSmooth / 14 : Math.max(closes[n - 1] * 0.001, 0.0001);
  let adx = 20;
  if (dxValues.length > 0) {
    const seedLen = Math.min(14, dxValues.length);
    adx = dxValues.slice(0, seedLen).reduce((a, b) => a + b, 0) / seedLen;
    for (let i = seedLen; i < dxValues.length; i++) {
      adx = (adx * 13 + dxValues[i]) / 14;
    }
  }

  // Bollinger Bands (20, 2)
  const bbSlice = closes.slice(-20);
  const bbMean = bbSlice.reduce((a, b) => a + b, 0) / bbSlice.length;
  const bbVar = bbSlice.reduce((acc, v) => acc + (v - bbMean) ** 2, 0) / bbSlice.length;
  const bbStd = Math.sqrt(bbVar);

  // Recent 20-bar Swing Structure & Break of Structure (BOS)
  const structWindow = candles.slice(-22, -2);
  const swingHigh = structWindow.length > 0 ? Math.max(...structWindow.map((c) => c.high)) : candles[n - 1].high;
  const swingLow = structWindow.length > 0 ? Math.min(...structWindow.map((c) => c.low)) : candles[n - 1].low;
  const lastClose = closes[n - 1];
  const bosDirection: SignalDirection | undefined =
    lastClose > swingHigh ? 'BUY' : lastClose < swingLow ? 'SELL' : undefined;

  return {
    ema20: ema20Arr[n - 1],
    ema50: ema50Arr[n - 1],
    ema200: ema200Arr ? ema200Arr[n - 1] : undefined,
    rsi: Number(rsi.toFixed(1)),
    macd: macdLine[n - 1],
    macdSignal: macdSigArr[n - 1],
    adx: Number(adx.toFixed(1)),
    atr,
    bbUpper: bbMean + 2 * bbStd,
    bbLower: bbMean - 2 * bbStd,
    swingHigh,
    swingLow,
    bosDirection,
  };
}

function evaluateSingleTimeframeScore(
  quote: Partial<LiveTvQuote> | undefined,
  spotPrice: number,
  timeframe: string,
  candles?: SignalCandleInput[],
  pairProfile?: PairStrategyProfile
): {
  direction: SignalDirection;
  composite: number;
  avgTrend: number;
  avgOsc: number;
  avgPriceAction: number;
  eff: ReturnType<typeof resolveQuoteForTimeframe>;
  candleStats: CandleTechnicalSummary | null;
  confluenceCount: number;
  candleTrigger?: string;
} {
  const tf = getTimeframeProfile(timeframe);
  const baseEff = resolveQuoteForTimeframe(quote, timeframe);
  const candleStats = computeCandleTechnicalSummary(candles);

  // Hydrate missing per-timeframe fields with real OHLCV-computed indicators
  const eff = candleStats
    ? {
        ...baseEff,
        ema20: typeof baseEff.ema20 === 'number' && baseEff.ema20 > 0 ? baseEff.ema20 : candleStats.ema20,
        ema50: typeof baseEff.ema50 === 'number' && baseEff.ema50 > 0 ? baseEff.ema50 : candleStats.ema50,
        rsi: typeof baseEff.rsi === 'number' ? baseEff.rsi : candleStats.rsi,
        macd: typeof baseEff.macd === 'number' ? baseEff.macd : candleStats.macd,
        macdSignal: typeof baseEff.macdSignal === 'number' ? baseEff.macdSignal : candleStats.macdSignal,
        adx: typeof baseEff.adx === 'number' && baseEff.adx > 0 ? baseEff.adx : candleStats.adx,
        atr: typeof baseEff.atr === 'number' && baseEff.atr > 0 ? baseEff.atr : candleStats.atr,
        bbUpper: typeof baseEff.bbUpper === 'number' && baseEff.bbUpper > 0 ? baseEff.bbUpper : candleStats.bbUpper,
        bbLower: typeof baseEff.bbLower === 'number' && baseEff.bbLower > 0 ? baseEff.bbLower : candleStats.bbLower,
      }
    : baseEff;

  // 1. Trend & Moving Average score (-1 to +1)
  let trendSignal = 0;
  let trendCount = 0;
  if (typeof eff.recommendMa === 'number') {
    trendSignal += eff.recommendMa;
    trendCount++;
  }
  if (typeof eff.ema20 === 'number' && typeof eff.ema50 === 'number' && eff.ema50 > 0) {
    trendSignal += eff.ema20 >= eff.ema50 ? 0.6 : -0.6;
    trendSignal += spotPrice >= eff.ema20 ? 0.45 : -0.45;
    trendCount += 1.5;
  } else if (typeof eff.ema20 === 'number' && eff.ema20 > 0) {
    trendSignal += spotPrice >= eff.ema20 ? 0.5 : -0.5;
    trendCount += 1;
  }
  const ema200Val = typeof quote?.ema200 === 'number' && quote.ema200 > 0 ? quote.ema200 : candleStats?.ema200;
  if (typeof ema200Val === 'number' && ema200Val > 0 && (tf.category === 'Swing' || tf.category === 'Position' || tf.category === 'Intraday')) {
    trendSignal += spotPrice >= ema200Val ? 0.35 : -0.35;
    trendCount += 0.5;
  }
  const avgTrend = trendCount > 0 ? trendSignal / trendCount : 0;

  // 2. Oscillator / Momentum score (-1 to +1)
  let oscSignal = 0;
  let oscCount = 0;
  if (typeof eff.recommendOther === 'number') {
    oscSignal += eff.recommendOther;
    oscCount++;
  }
  if (typeof eff.rsi === 'number') {
    if (eff.rsi >= 52) {
      oscSignal += Math.min(0.85, (eff.rsi - 50) / 22);
    } else if (eff.rsi <= 48) {
      oscSignal -= Math.min(0.85, (50 - eff.rsi) / 22);
    }
    oscCount++;
  }
  if (typeof eff.macd === 'number' && typeof eff.macdSignal === 'number') {
    oscSignal += eff.macd >= eff.macdSignal ? 0.65 : -0.65;
    oscCount++;
  }
  if (typeof quote?.stochK === 'number' && typeof quote?.stochD === 'number') {
    oscSignal += quote.stochK >= quote.stochD ? 0.35 : -0.35;
    oscCount += 0.5;
  }
  const avgOsc = oscCount > 0 ? oscSignal / oscCount : 0;

  // 3. Real-time Price Action & Candle Slope (-1 to +1)
  let priceActionSignal = 0;
  let priceActionCount = 0;

  // Timeframe-proportional changePercent scaling so 1m/5m/15m moves aren't crushed by a 1D 0.65% divisor
  const tfChpDivisor =
    tf.normalized === '1s' || tf.normalized === 'M1'
      ? 0.06
      : tf.normalized === 'M3' || tf.normalized === 'M5'
      ? 0.10
      : tf.normalized === 'M15'
      ? 0.16
      : tf.category === 'Intraday'
      ? 0.25
      : tf.normalized === 'H4'
      ? 0.42
      : 0.65;

  if (typeof eff.changePercent === 'number' && Math.abs(eff.changePercent) > 0.004) {
    const scaled = Math.max(-0.9, Math.min(0.9, eff.changePercent / tfChpDivisor));
    priceActionSignal += scaled;
    priceActionCount++;
  }
  if (
    typeof quote?.open === 'number' &&
    quote.open > 0 &&
    spotPrice > 0 &&
    (tf.category === 'Swing' || tf.category === 'Position' || tf.category === 'Intraday')
  ) {
    const openDeltaPct = ((spotPrice - quote.open) / quote.open) * 100;
    const chpAgrees =
      typeof quote.changePercent !== 'number' ||
      quote.changePercent === 0 ||
      openDeltaPct * quote.changePercent >= 0;
    if (chpAgrees && Math.abs(openDeltaPct) > 0.015) {
      priceActionSignal += Math.max(-0.8, Math.min(0.8, openDeltaPct / (tf.category === 'Intraday' ? 0.28 : 0.5)));
      priceActionCount++;
    }
  }
  // When watchlist scanner runs without OHLCV array, use spot-vs-EMA20/50 alignment as clean price-structure proxy
  if ((!Array.isArray(candles) || candles.length < 4) && typeof eff.ema20 === 'number' && eff.ema20 > 0 && spotPrice > 0) {
    const emaAnchor = typeof eff.ema50 === 'number' && eff.ema50 > 0 ? eff.ema50 : eff.ema20;
    const pctAbove20 = ((spotPrice - eff.ema20) / eff.ema20) * 100;
    const emaAlignedBull = spotPrice > eff.ema20 && eff.ema20 >= emaAnchor;
    const emaAlignedBear = spotPrice < eff.ema20 && eff.ema20 <= emaAnchor;
    if (emaAlignedBull) {
      priceActionSignal += Math.min(0.75, 0.32 + Math.abs(pctAbove20) * 2.5);
      priceActionCount += 0.8;
    } else if (emaAlignedBear) {
      priceActionSignal -= Math.min(0.75, 0.32 + Math.abs(pctAbove20) * 2.5);
      priceActionCount += 0.8;
    }
  }

  let candleTrigger: string | undefined;
  if (Array.isArray(candles) && candles.length >= 4) {
    // Use closed bars for candlestick reversal patterns so live intra-bar ticks don't flicker Engulfing/Pinbar
    const closedSlice = candles.slice(-7, -1);
    const recent = candles.slice(-6);
    const firstOpen = recent[0].open;
    const lastClose = recent[recent.length - 1].close;
    const candleReturnPct = firstOpen > 0 ? ((lastClose - firstOpen) / firstOpen) * 100 : 0;
    const redCount = recent.filter((c) => c.close < c.open).length;
    const greenCount = recent.length - redCount;
    const candleBalance = (greenCount - redCount) / recent.length;
    let slopeScore = Math.max(-1, Math.min(1, candleReturnPct * 1.4)) * 0.6 + candleBalance * 0.4;

    // Candlestick Pattern & Order-Flow Delta Confirmation on most recent CLOSED bars (falls back to recent if <2)
    const patBars = closedSlice.length >= 2 ? closedSlice : recent;
    const lastBar = patBars[patBars.length - 1];
    const prevBar = patBars[patBars.length - 2];
    const body = Math.abs(lastBar.close - lastBar.open);
    const prevBody = Math.abs(prevBar.close - prevBar.open);
    const upperWick = lastBar.high - Math.max(lastBar.open, lastBar.close);
    const lowerWick = Math.min(lastBar.open, lastBar.close) - lastBar.low;
    const safeBody = Math.max(body, lastBar.close * 0.0001);

    if (lastBar.close > lastBar.open && prevBar.close < prevBar.open && body > prevBody * 1.05 && lastBar.close >= prevBar.open) {
      slopeScore += 0.35;
      candleTrigger = 'Bullish Engulfing';
    } else if (lastBar.close < lastBar.open && prevBar.close > prevBar.open && body > prevBody * 1.05 && lastBar.close <= prevBar.open) {
      slopeScore -= 0.35;
      candleTrigger = 'Bearish Engulfing';
    } else if (lowerWick >= safeBody * 1.8 && lowerWick > upperWick * 1.5) {
      slopeScore += 0.3;
      candleTrigger = 'Bullish Rejection Pinbar';
    } else if (upperWick >= safeBody * 1.8 && upperWick > lowerWick * 1.5) {
      slopeScore -= 0.3;
      candleTrigger = 'Bearish Rejection Pinbar';
    }

    // Real Order-Flow Taker Volume Delta check when takerBuyVolume is available
    const deltaBars = recent.slice(-3).filter((c) => typeof c.volume === 'number' && c.volume > 0 && typeof c.takerBuyVolume === 'number');
    if (deltaBars.length > 0) {
      const totalV = deltaBars.reduce((acc, c) => acc + (c.volume || 0), 0);
      const buyV = deltaBars.reduce((acc, c) => acc + (c.takerBuyVolume || 0), 0);
      const buyRatio = totalV > 0 ? buyV / totalV : 0.5;
      if (buyRatio >= 0.56) {
        slopeScore += 0.25;
        candleTrigger = candleTrigger ? `${candleTrigger} + Buy Delta` : 'Buy Volume Delta Surge';
      } else if (buyRatio <= 0.44) {
        slopeScore -= 0.25;
        candleTrigger = candleTrigger ? `${candleTrigger} + Sell Delta` : 'Sell Volume Delta Surge';
      }
    }

    if (candleStats?.bosDirection === 'BUY') {
      slopeScore += 0.25;
      candleTrigger = candleTrigger ? `${candleTrigger} + Bullish BOS` : 'Bullish BOS (20-Bar High)';
    } else if (candleStats?.bosDirection === 'SELL') {
      slopeScore -= 0.25;
      candleTrigger = candleTrigger ? `${candleTrigger} + Bearish BOS` : 'Bearish BOS (20-Bar Low)';
    }

    slopeScore = Math.max(-1, Math.min(1, slopeScore));
    priceActionSignal += slopeScore;
    priceActionCount += 1.5;
  }
  const avgPriceAction = priceActionCount > 0 ? priceActionSignal / priceActionCount : 0;

  const recAll = typeof eff.recommendAll === 'number' ? eff.recommendAll : undefined;
  const hasAnySignal = trendCount > 0 || oscCount > 0 || priceActionCount > 0 || typeof recAll === 'number';

  let composite = 0;
  if (hasAnySignal) {
    const oscW = Math.max(0.15, Math.min(0.8, tf.oscillatorWeight + (pairProfile?.oscillatorBiasAdj || 0)));
    const trendW = 1 - oscW;
    const tvComponent = typeof recAll === 'number' ? recAll : 0;
    const weightedIndicators = avgOsc * oscW + avgTrend * trendW;
    if (priceActionCount > 0 && (trendCount > 0 || oscCount > 0 || typeof recAll === 'number')) {
      composite = weightedIndicators * 0.48 + tvComponent * 0.27 + avgPriceAction * 0.25;
    } else if (priceActionCount > 0) {
      composite = avgPriceAction;
    } else {
      composite = weightedIndicators * 0.65 + tvComponent * 0.35;
    }
  }

  // Hard alignment guard: prevent noise from flipping strong TradingView rating
  if (typeof recAll === 'number' && Math.abs(recAll) >= 0.12) {
    const tvSign = recAll > 0 ? 1 : -1;
    const trendAgrees = avgTrend === 0 || avgTrend * tvSign >= 0;
    const paAgreesOrNeutral = avgPriceAction === 0 || avgPriceAction * tvSign >= -0.15;
    if ((paAgreesOrNeutral || (Math.abs(recAll) >= 0.15 && trendAgrees)) && composite * tvSign < 0) {
      composite = recAll * 0.75 + avgTrend * 0.25;
    }
  }

  composite = Math.max(-1, Math.min(1, composite));
  const direction: SignalDirection =
    composite === 0
      ? (typeof eff.changePercent === 'number' && eff.changePercent < 0 ? 'SELL' : 'BUY')
      : composite > 0
      ? 'BUY'
      : 'SELL';

  const dirSign = direction === 'BUY' ? 1 : -1;
  let confluenceCount = 0;
  if (avgTrend * dirSign > 0.10) confluenceCount++;
  if (avgOsc * dirSign > 0.08) confluenceCount++;
  if (typeof recAll === 'number' && recAll * dirSign >= 0.10) confluenceCount++;
  if (avgPriceAction * dirSign > 0.06) confluenceCount++;
  if (candleStats?.bosDirection === direction) confluenceCount++;

  return { direction, composite, avgTrend, avgOsc, avgPriceAction, eff, candleStats, confluenceCount, candleTrigger };
}

function lookupHtfCandles(
  htfCandles: Record<string, SignalCandleInput[]> | undefined,
  htfLabel: string
): SignalCandleInput[] | undefined {
  if (!htfCandles) return undefined;
  const clean = htfLabel.trim().toUpperCase();
  const aliasMap: Record<string, string[]> = {
    '15M': ['15m', 'M15', '15M', '15'],
    'M15': ['15m', 'M15', '15M', '15'],
    '1H': ['1H', 'H1', '1h', '60'],
    'H1': ['1H', 'H1', '1h', '60'],
    '4H': ['4H', 'H4', '4h', '240'],
    'H4': ['4H', 'H4', '4h', '240'],
    '1D': ['1D', 'D1', '1d', 'D'],
    'D1': ['1D', 'D1', '1d', 'D'],
    '1W': ['1W', 'W1', '1w', 'W'],
    'W1': ['1W', 'W1', '1w', 'W'],
  };
  const keysToTry = [htfLabel, clean, ...(aliasMap[clean] || [])];
  for (const k of keysToTry) {
    const arr = htfCandles[k];
    if (Array.isArray(arr) && arr.length >= 26) return arr;
  }
  return undefined;
}

function parseEffectiveSpreadInfo(
  symbol: string,
  spotPrice: number,
  bid?: number,
  ask?: number,
  pipSpreadStr?: string
): { spreadPrice: number; isLiveBidAsk: boolean } {
  if (
    typeof bid === 'number' &&
    typeof ask === 'number' &&
    bid > 0 &&
    ask > bid &&
    (spotPrice <= 0 || ask - bid < spotPrice * 0.12)
  ) {
    return { spreadPrice: ask - bid, isLiveBidAsk: true };
  }
  if (!pipSpreadStr) return { spreadPrice: 0, isLiveBidAsk: false };
  const numMatch = pipSpreadStr.replace(/,/g, '').match(/([0-9]+(?:\.[0-9]+)?)/);
  if (!numMatch) return { spreadPrice: 0, isLiveBidAsk: false };
  const val = parseFloat(numMatch[1]);
  if (!Number.isFinite(val) || val <= 0) return { spreadPrice: 0, isLiveBidAsk: false };
  const lower = pipSpreadStr.toLowerCase();
  const s = symbol.toUpperCase();
  if (lower.includes('pip')) {
    if (s.includes('XAU') || s.includes('GOLD')) return { spreadPrice: val * 0.1, isLiveBidAsk: false };
    if (s.includes('JPY') || s.includes('KES') || spotPrice >= 20) return { spreadPrice: val * 0.01, isLiveBidAsk: false };
    return { spreadPrice: val * 0.0001, isLiveBidAsk: false };
  }
  return { spreadPrice: val, isLiveBidAsk: false };
}

/**
 * Evaluates live TradingView timeframe indicators + Higher-Timeframe (HTF) confluence +
 * ADX anti-chop filter + Session timing so weak/conflicting markets return NEUTRAL / WAIT.
 */
export function evaluateDirectionalConfluence(
  quote: Partial<LiveTvQuote> | undefined,
  spotPrice: number,
  timeframe: string,
  fallbackDirection?: SignalDirection,
  candles?: SignalCandleInput[],
  symbolHint?: string,
  marketHint?: string,
  macroContext?: MacroCorrelationContext,
  newsHazard?: NewsHazardInput,
  htfCandles?: Record<string, SignalCandleInput[]>,
  scorecardEdge?: ScorecardEdgeInput,
  candlesAreSynthetic?: boolean
): {
  direction: SignalDirection;
  action: SignalAction;
  confidenceScore: number;
  compositeScore: number;
  setupLabel: string;
  isTradeable: boolean;
  waitReason?: string;
  htfAligned: boolean;
  htfSummary: string;
  htfTimeframes: { tf: string; direction: SignalDirection; score: number }[];
  adxValue?: number;
  isChoppy: boolean;
  confluenceCount: number;
  signalGrade: SignalGrade;
  signalTier: SignalTier;
  session: SessionTimingInfo;
  macroAligned: boolean;
  macroNote: string;
  currencyEdgeNote?: string;
  pairProfileLabel: string;
  newsBlocked: boolean;
  candleTrigger?: string;
  scorecardNote?: string;
  computedIndicators?: ComputedSignalLevels['computedIndicators'];
} {
  const tf = getTimeframeProfile(timeframe);
  const resolvedSym = symbolHint || quote?.symbol || '';
  const pairProfile = getPairStrategyProfile(resolvedSym, marketHint);
  const single = evaluateSingleTimeframeScore(quote, spotPrice, timeframe, candles, pairProfile);
  const eff = single.eff;

  const hasRealCandles = Boolean(Array.isArray(candles) && candles.length >= 26 && !candlesAreSynthetic);
  const hasMtfData = Boolean(quote?.timeframeSignals && Object.keys(quote.timeframeSignals).length > 1);
  const hasDirectionalEvidence = Boolean(
    hasRealCandles ||
      hasMtfData ||
      typeof eff.recommendAll === 'number' ||
      typeof eff.recommendMa === 'number' ||
      typeof eff.recommendOther === 'number' ||
      typeof eff.ema20 === 'number' ||
      typeof eff.rsi === 'number' ||
      typeof eff.macd === 'number' ||
      (typeof eff.changePercent === 'number' && Math.abs(eff.changePercent) > 0.004) ||
      (Array.isArray(candles) && candles.length >= 4)
  );

  const tieBreakerBias: SignalDirection =
    fallbackDirection ||
    (typeof eff.recommendAll === 'number' && eff.recommendAll !== 0
      ? eff.recommendAll > 0 ? 'BUY' : 'SELL'
      : typeof eff.ema20 === 'number' && typeof eff.ema50 === 'number' && eff.ema20 !== eff.ema50
      ? eff.ema20 > eff.ema50 ? 'BUY' : 'SELL'
      : typeof eff.rsi === 'number' && eff.rsi !== 50
      ? eff.rsi > 50 ? 'BUY' : 'SELL'
      : typeof eff.changePercent === 'number' && eff.changePercent !== 0
      ? eff.changePercent > 0 ? 'BUY' : 'SELL'
      : 'BUY');

  let composite = single.composite;
  if (Math.abs(composite) < 0.03 && fallbackDirection) {
    composite = fallbackDirection === 'SELL' ? -0.22 : 0.22;
  } else if (Math.abs(composite) < 0.03 && typeof eff.changePercent === 'number' && Math.abs(eff.changePercent) > 0.02) {
    composite = Math.max(-0.22, Math.min(0.22, eff.changePercent * 0.25));
  }

  const direction: SignalDirection =
    Math.abs(composite) < 0.03 ? tieBreakerBias : composite > 0 ? 'BUY' : 'SELL';

  // Evaluate Higher-Timeframe (HTF) Trend Chain from real HTF OHLCV candles and/or multi-timeframe quote data
  const htfChain = getHigherTimeframeChain(timeframe);
  const htfTimeframes: { tf: string; direction: SignalDirection; score: number }[] = [];
  let htfRealOhlcvCount = 0;

  if (htfChain.length > 0) {
    for (const htf of htfChain) {
      const htfBars = lookupHtfCandles(htfCandles, htf);
      if (htfBars || hasMtfData) {
        if (htfBars) htfRealOhlcvCount++;
        const hRes = evaluateSingleTimeframeScore(quote, spotPrice, htf, htfBars, pairProfile);
        htfTimeframes.push({
          tf: htf,
          direction: hRes.direction,
          score: Number(hRes.composite.toFixed(2)),
        });
      }
    }
  }

  const htfOpposing = htfTimeframes.filter((h) => h.direction !== direction && Math.abs(h.score) >= 0.16);
  const htfAgreeing = htfTimeframes.filter((h) => h.direction === direction);
  const hasHtfContext = htfTimeframes.length > 0 || (hasRealCandles && htfChain.length === 0);
  const htfAligned = htfTimeframes.length === 0 ? (htfChain.length === 0 && hasDirectionalEvidence) : htfOpposing.length === 0;
  const primaryHtfConflict =
    !fallbackDirection &&
    htfTimeframes.length > 0 &&
    (htfOpposing.length === htfTimeframes.length ||
      (htfTimeframes[0] && htfTimeframes[0].direction !== direction && Math.abs(htfTimeframes[0].score) >= 0.27));

  const htfVerifiedTag = htfRealOhlcvCount > 0 ? ' OHLCV' : '';
  const htfSummary =
    !hasDirectionalEvidence
      ? `Syncing ${tf.label} Live Feed...`
      : htfTimeframes.length === 0
      ? (htfChain.length === 0 ? `${tf.label} Macro Anchor` : `${tf.label} Spot Feed (Awaiting HTF)`)
      : htfAligned
      ? `${htfAgreeing.map((h) => h.tf).join('+')}${htfVerifiedTag} Aligned (${direction})`
      : `Conflict vs ${htfOpposing.map((h) => `${h.tf} ${h.direction}`).join(', ')}`;

  // ADX Anti-Chop Filter (pair-profile tuned threshold)
  const adxValue =
    typeof eff.adx === 'number' && eff.adx > 0
      ? Number(eff.adx.toFixed(1))
      : typeof quote?.adx === 'number' && quote.adx > 0
      ? Number(quote.adx.toFixed(1))
      : undefined;
  const minAdx = pairProfile.minTrendAdx;
  const isChoppy =
    typeof adxValue === 'number' &&
    ((adxValue < minAdx - 2 && Math.abs(composite) < 0.28) ||
      (adxValue < minAdx && single.confluenceCount <= 2 && Math.abs(composite) < 0.24));

  // Session Quality + DXY/US10Y Macro Correlation + Currency Strength Divergence + Candle Trigger
  const session = evaluateTradingSession(resolvedSym, marketHint);
  const macroEval = evaluateMacroCorrelation(resolvedSym, direction, macroContext);
  const strengthEval = evaluateCurrencyPairStrength(resolvedSym, direction, macroContext?.currencyStrengths);
  const candleAligned = Boolean(
    single.candleTrigger &&
      ((direction === 'BUY' && (single.candleTrigger.includes('Bullish') || single.candleTrigger.includes('Buy'))) ||
        (direction === 'SELL' && (single.candleTrigger.includes('Bearish') || single.candleTrigger.includes('Sell'))))
  );

  // Compute Confluence Count (max 5 independent institutional pillars)
  // Do NOT award free HTF confluence points when neither HTF data nor real OHLCV candles exist
  let confluenceCount = single.confluenceCount;
  if (hasHtfContext && htfAligned && (!adxValue || adxValue >= minAdx - 1)) confluenceCount++;
  if (hasDirectionalEvidence && (macroEval.scoreDelta > 0 || strengthEval.scoreDelta >= 3 || candleAligned)) confluenceCount++;
  confluenceCount = Math.min(5, Math.max(0, confluenceCount));

  // Confidence Scoring (calibrated so clean aligned trends reach 74-96% and truly flat/conflicted setups fall <70%)
  const absStrength = Math.abs(composite);
  const adxBoost =
    typeof adxValue === 'number'
      ? adxValue >= 28
        ? 7
        : adxValue >= 21
        ? 4
        : adxValue < minAdx - 2
        ? -8
        : adxValue < minAdx
        ? -3
        : 0
      : 0;
  const htfBoost = htfTimeframes.length === 0 ? 0 : htfAligned ? (htfRealOhlcvCount > 0 ? 6 : 4) : primaryHtfConflict ? -14 : -5;
  const newsPenalty = newsHazard?.severity === 'MEDIUM_CAUTION' ? -4 : 0;
  const candleBoost = candleAligned ? 3 : 0;
  const confluenceBonus = confluenceCount >= 4 ? 4 : confluenceCount === 3 ? 1 : confluenceCount <= 1 ? -8 : -4;
  const scorecardDelta = scorecardEdge?.scoreDelta || 0;

  const rawConf = !hasDirectionalEvidence
    ? 52
    : 71 +
      absStrength * 22 +
      adxBoost +
      htfBoost +
      session.scoreDelta +
      macroEval.scoreDelta +
      strengthEval.scoreDelta +
      newsPenalty +
      candleBoost +
      confluenceBonus +
      scorecardDelta;
  const confidenceScore = Math.round(Math.min(96, Math.max(48, rawConf)));

  // Balanced Tradeable Gate: block genuinely conflicted/dead setups while passing clean active-timeframe trends
  const newsBlocked = Boolean(!fallbackDirection && newsHazard?.isHazardWindow && newsHazard.severity === 'HIGH_PAUSE');
  const activeRecAll = typeof eff.recommendAll === 'number' ? eff.recommendAll : undefined;
  const strongTwoPillarMomentum = confluenceCount === 2 && absStrength >= 0.24 && htfAligned && confidenceScore >= 75;
  let isTradeable = true;
  let waitReason: string | undefined;

  if (!fallbackDirection) {
    if (!hasDirectionalEvidence) {
      isTradeable = false;
      waitReason = `Syncing live TradingView feed & ${tf.label} OHLCV candles before firing confirmed signals.`;
    } else if (newsBlocked) {
      isTradeable = false;
      const minsTxt = typeof newsHazard?.minutesToNext === 'number'
        ? newsHazard.minutesToNext <= 0 ? 'LIVE' : `in ${newsHazard.minutesToNext}m`
        : 'imminent';
      waitReason = `High-Impact News Caution: ${newsHazard?.currency || 'USD'} ${newsHazard?.title || 'Release'} (${minsTxt}) — widen stops or trade 0.25x size.`;
    } else if (primaryHtfConflict) {
      isTradeable = false;
      waitReason = `Counter-HTF Pullback: ${tf.label} ${direction} opposes ${htfOpposing.map((h) => `${h.tf} ${h.direction}`).join(' & ')} — treat as scalp or wait for HTF flip.`;
    } else if (isChoppy) {
      isTradeable = false;
      waitReason = `Low-ADX Range (${adxValue} < ${minAdx}) on ${tf.label} — early ${direction} bias; check Best-TF or confirm on 1H.`;
    } else if (!htfAligned && typeof adxValue === 'number' && adxValue < minAdx && absStrength < 0.24) {
      isTradeable = false;
      waitReason = `Mixed HTF + Soft Trend (ADX ${adxValue}) on ${tf.label} — Grade C early ${direction} bias.`;
    } else if (!strengthEval.aligned && Math.abs(strengthEval.spread) >= 0.9 && absStrength < 0.30) {
      isTradeable = false;
      waitReason = `${strengthEval.note} on ${tf.label} — Grade C early ${direction} bias; wait for currency flow alignment.`;
    } else if (session.quality === 'OFF_PEAK' && confidenceScore < 72) {
      isTradeable = false;
      waitReason = `${session.sessionName} (${confidenceScore}%): thinner off-peak liquidity — use conservative size until London/NY.`;
    } else if (confluenceCount < 3 && !strongTwoPillarMomentum) {
      isTradeable = false;
      waitReason = `Building Confluence (${confluenceCount}/5 pillars aligned on ${tf.label}) — early ${direction} bias, wait pullback for stronger fill.`;
    } else if (absStrength < 0.11 || (absStrength < 0.15 && confluenceCount < 3 && typeof activeRecAll === 'number' && Math.abs(activeRecAll) < 0.08 && !single.candleStats)) {
      isTradeable = false;
      waitReason = `Mild Momentum (${tf.label}) — early ${direction} lean; tighten TP expectations or switch to Best-TF.`;
    } else if (confidenceScore < 71) {
      isTradeable = false;
      waitReason = `Moderate Conviction (${confidenceScore}%) on ${tf.label} — Grade C early ${direction} bias.`;
    }
  }

  let action: SignalAction = direction;
  if (isTradeable && absStrength >= 0.34 && confidenceScore >= 85 && htfAligned && confluenceCount >= 4) {
    action = direction === 'BUY' ? 'STRONG BUY' : 'STRONG SELL';
  }

  const signalGrade: SignalGrade = !isTradeable
    ? 'C'
    : confidenceScore >= 88 && htfAligned && confluenceCount >= 4
    ? 'A+'
    : confidenceScore >= 80 && htfAligned
    ? 'A'
    : 'B';
  const signalTier: SignalTier = isTradeable ? 'CONFIRMED' : 'EARLY_BIAS';

  // Pair-Specific Dynamic Setup Label based on the actual drivers firing on THIS instrument
  const rsiNum = typeof eff.rsi === 'number' ? eff.rsi : undefined;
  const rsiDriver =
    typeof rsiNum === 'number'
      ? rsiNum >= 68
        ? `Overbought RSI ${rsiNum.toFixed(0)} Momentum`
        : rsiNum <= 32
        ? `Oversold RSI ${rsiNum.toFixed(0)} Reversal`
        : `RSI ${rsiNum.toFixed(0)}`
      : undefined;
  const adxDriver =
    typeof adxValue === 'number' && adxValue >= 24 ? `ADX ${adxValue.toFixed(0)} Trend` : undefined;
  const emaDriver =
    typeof eff.ema20 === 'number' && typeof eff.ema50 === 'number'
      ? eff.ema20 >= eff.ema50
        ? 'EMA20>50 Stack'
        : 'EMA20<50 Cross'
      : undefined;

  let setupLabel = '';
  if (!isTradeable) {
    setupLabel = newsBlocked
      ? `${tf.label} ${direction} Bias · News Caution (${newsHazard?.currency || 'Macro'})`
      : `${tf.label} Early ${direction} Bias (${primaryHtfConflict ? 'Counter-HTF' : isChoppy ? `Range ADX ${adxValue ?? ''}`.trim() : strengthEval.note ? 'Split Currency Flow' : 'Developing'})`;
  } else {
    const keyDrivers = [
      single.candleTrigger,
      strengthEval.scoreDelta >= 3 ? strengthEval.note?.replace(' Strength Edge', '') : undefined,
      macroEval.scoreDelta > 0 && pairProfile.archetype === 'GOLD_MACRO' ? 'DXY/US10Y Tailwind' : undefined,
      adxDriver,
      emaDriver,
      rsiDriver,
    ].filter((v): v is string => Boolean(v));
    const driverSuffix = keyDrivers.slice(0, 2).join(' + ');

    if (pairProfile.archetype === 'GOLD_MACRO') {
      setupLabel = `${tf.label} Gold ${direction === 'BUY' ? 'Demand Sweep' : 'Supply Rejection'}${driverSuffix ? ` · ${driverSuffix}` : ''}`;
    } else if (pairProfile.archetype === 'JPY_CARRY_CROSS') {
      setupLabel = `${tf.label} JPY Carry ${direction === 'BUY' ? 'Expansion' : 'Unwind'}${driverSuffix ? ` · ${driverSuffix}` : ''}`;
    } else if (pairProfile.archetype === 'COMMODITY_FX') {
      setupLabel = `${tf.label} Commodity FX ${direction === 'BUY' ? 'Breakout' : 'Breakdown'}${driverSuffix ? ` · ${driverSuffix}` : ''}`;
    } else if (pairProfile.archetype === 'US_INDEX_MOMENTUM') {
      setupLabel = `${tf.label} Index ${direction === 'BUY' ? 'Opening Drive' : 'Distribution Drop'}${driverSuffix ? ` · ${driverSuffix}` : ''}`;
    } else if (pairProfile.archetype === 'CROSS_EXOTIC_SWING') {
      setupLabel = `${tf.label} Carry Swing ${direction === 'BUY' ? 'Accumulation' : 'Reversal'}${driverSuffix ? ` · ${driverSuffix}` : ''}`;
    } else if (pairProfile.archetype === 'CRYPTO_BETA') {
      setupLabel = `${tf.label} Spot Crypto ${direction === 'BUY' ? 'Surge' : 'Liquidation'}${driverSuffix ? ` · ${driverSuffix}` : ''}`;
    } else if (pairProfile.archetype === 'SYNTHETIC_SPIKE') {
      setupLabel = `${tf.label} Synthetic ${direction === 'BUY' ? 'Spike Demand' : 'Drop Supply'}${driverSuffix ? ` · ${driverSuffix}` : ''}`;
    } else {
      setupLabel = `${tf.label} ${direction === 'BUY' ? 'Bullish Structure' : 'Bearish Structure'}${driverSuffix ? ` · ${driverSuffix}` : ''}`;
    }
  }

  return {
    direction,
    action,
    confidenceScore,
    compositeScore: Number(composite.toFixed(3)),
    setupLabel,
    isTradeable,
    waitReason,
    htfAligned,
    htfSummary,
    htfTimeframes,
    adxValue,
    isChoppy,
    confluenceCount,
    signalGrade,
    signalTier,
    session,
    macroAligned: macroEval.aligned,
    macroNote: strengthEval.note ? `${macroEval.note} · ${strengthEval.note}` : macroEval.note,
    currencyEdgeNote: strengthEval.note,
    pairProfileLabel: pairProfile.strategyLabel,
    newsBlocked,
    candleTrigger: single.candleTrigger,
    scorecardNote: scorecardEdge?.note,
    computedIndicators: {
      rsi: typeof eff.rsi === 'number' ? eff.rsi : undefined,
      macd: typeof eff.macd === 'number' ? eff.macd : undefined,
      macdSignal: typeof eff.macdSignal === 'number' ? eff.macdSignal : undefined,
      adx: adxValue,
      atr: typeof eff.atr === 'number' ? eff.atr : undefined,
      ema20: typeof eff.ema20 === 'number' ? eff.ema20 : undefined,
      ema50: typeof eff.ema50 === 'number' ? eff.ema50 : undefined,
      isFromRealCandles: Boolean(single.candleStats),
    },
  };
}

export interface ComputedSignalLevels {
  symbol: string;
  timeframe: string;
  timeframeLabel: string;
  category: TimeframeCategory;
  direction: SignalDirection;
  action: SignalAction;
  confidenceScore: number;
  compositeScore: number;
  setupLabel: string;
  isTradeable: boolean;
  waitReason?: string;
  signalGrade: SignalGrade;
  signalTier: SignalTier;
  confluenceCount: number;
  htfAligned: boolean;
  htfSummary: string;
  executionMode: ExecutionMode;
  entryNote: string;
  entryPrice: number;
  entryZone: string;
  sl: number;
  tp1: number;
  tp2: number;
  breakEvenTrigger: number;
  breakEvenNote: string;
  tp1Note: string;
  tp2Note: string;
  slNote: string;
  slDistance: number;
  tp1Distance: number;
  tp2Distance: number;
  tp1RiskReward: number;
  riskRewardRatio: number;
  riskReward: string;
  decimals: number;
  unitLabel: 'pips' | 'pts' | '%';
  slUnitValue: number;
  tp1UnitValue: number;
  tp2UnitValue: number;
  sessionName: string;
  sessionQuality: 'PRIME' | 'ACTIVE' | 'OFF_PEAK';
  sessionNote: string;
  macroAligned: boolean;
  macroNote: string;
  currencyEdgeNote?: string;
  pairProfileLabel: string;
  newsBlocked: boolean;
  candleTrigger?: string;
  scorecardNote?: string;
  spreadGuardNote?: string;
  feedStatus?: 'LIVE' | 'FALLBACK' | 'OHLCV';
  feedWarning?: string;
  computedIndicators?: {
    rsi?: number;
    macd?: number;
    macdSignal?: number;
    adx?: number;
    atr?: number;
    ema20?: number;
    ema50?: number;
    isFromRealCandles: boolean;
  };
}

export function getSymbolPrecision(symbol: string, spotPrice: number, market?: string): number {
  const s = symbol.toUpperCase();
  if (s.includes('R_75') || s.includes('1HZ75V') || s.includes('BTC') || s.includes('US30') || s.includes('WALL_ST')) {
    return 2;
  }
  if (s.includes('XAU') || s.includes('XPT') || s.includes('XPD') || s.includes('BOOM') || s.includes('CRASH') || s.includes('R_100') || s.includes('1HZ100V') || s.includes('ETH') || s.includes('SOL') || s.includes('US500') || s.includes('GER')) {
    return 2;
  }
  if (s.includes('NAS') || s.includes('US_TECH') || s.includes('USTEC') || s.includes('STP')) {
    return 1;
  }
  if (s.includes('JPY') || s.includes('XAG')) {
    return 3;
  }
  if (s.includes('KES') || s.includes('ZAR') || s.includes('MXN') || s.includes('TRY')) {
    return spotPrice >= 100 ? 2 : 3;
  }
  if (s.includes('UGX') || s.includes('TZS')) {
    return 1;
  }
  if (market === 'US' || market === 'NSE') {
    return 2;
  }
  return spotPrice < 10 ? 5 : 2;
}

interface SignalStabilityRecord {
  direction: SignalDirection;
  action: SignalAction;
  signalGrade: SignalGrade;
  signalTier: SignalTier;
  isTradeable: boolean;
  waitReason?: string;
  confidenceScore: number;
  setupLabel: string;
  compositeScore: number;
  entryPrice?: number;
  slDistance?: number;
  tp1Distance?: number;
  tp2Distance?: number;
  lockedAt: number;
  lastConfirmedAt: number;
  weakStreak: number;
  flipStreak: number;
  flipDirection?: SignalDirection;
  isHydrated: boolean;
}

const signalStabilityStore = new Map<string, SignalStabilityRecord>();

export function clearSignalStabilityCache(stabilityKey?: string): void {
  if (stabilityKey) {
    signalStabilityStore.delete(stabilityKey);
  } else {
    signalStabilityStore.clear();
  }
}

function getMinSignalHoldMs(tf: TimeframeProfile): number {
  if (tf.normalized === '1s' || tf.normalized === 'M1' || tf.normalized === 'M3') return 45_000;
  if (tf.normalized === 'M5') return 75_000;
  if (tf.normalized === 'M15' || tf.normalized === 'M30' || tf.normalized === '45m') return 120_000;
  return 180_000;
}

/**
 * Computes institutional SL, Pullback/Market Entry, Auto-Breakeven Trigger,
 * High-Probability TP1, and Pivot/BB/OB/Liquidity-Snapped TP2 strictly capped <= 1:5.0 R:R.
 * Includes built-in Schmitt-trigger hysteresis so confirmed signals never flicker into NO SIGNAL on minor tick noise.
 */
export function computeTimeframeSignalLevels(params: {
  symbol: string;
  spotPrice: number;
  timeframe: string;
  quote?: Partial<LiveTvQuote>;
  candles?: SignalCandleInput[];
  candlesAreSynthetic?: boolean;
  market?: 'FOREX' | 'METALS' | 'INDICES' | 'NSE' | 'US' | 'CRYPTO' | 'SYNTHETICS';
  preferredDirection?: SignalDirection;
  customSlDistance?: number;
  customTargetRR?: number;
  macroContext?: MacroCorrelationContext;
  newsHazard?: NewsHazardInput;
  htfCandles?: Record<string, SignalCandleInput[]>;
  orderBlocks?: OrderBlockZoneInput[];
  liquidityPools?: LiquidityPoolInput[];
  scorecardEdge?: ScorecardEdgeInput;
  bid?: number;
  ask?: number;
  pipSpreadStr?: string;
  stabilityKey?: string;
  disableStability?: boolean;
  nowMs?: number;
}): ComputedSignalLevels {
  const {
    symbol,
    spotPrice,
    timeframe,
    quote,
    candles,
    candlesAreSynthetic,
    market,
    preferredDirection,
    customSlDistance,
    customTargetRR,
    macroContext,
    newsHazard,
    htfCandles,
    orderBlocks,
    liquidityPools,
    scorecardEdge,
    bid,
    ask,
    pipSpreadStr,
    stabilityKey,
    disableStability,
    nowMs = Date.now(),
  } = params;
  const s = symbol.toUpperCase();
  const tf = getTimeframeProfile(timeframe);
  const decimals = getSymbolPrecision(s, spotPrice, market);
  const hasRealOhlcvCandles = Boolean(Array.isArray(candles) && candles.length >= 26 && !candlesAreSynthetic);
  const hasLiveQuote = Boolean(quote && typeof quote.price === 'number' && quote.price > 0 && quote.isFallback !== true);
  const currentIsHydrated = hasLiveQuote || hasRealOhlcvCandles;
  const effectiveStabilityKey = disableStability || preferredDirection
    ? undefined
    : stabilityKey || `${s}:${tf.normalized}:${hasRealOhlcvCandles ? 'ohlcv' : 'scan'}`;

  const rawEvalRes = evaluateDirectionalConfluence(
    quote,
    spotPrice,
    timeframe,
    preferredDirection,
    candles,
    s,
    market,
    macroContext,
    newsHazard,
    htfCandles,
    scorecardEdge,
    candlesAreSynthetic
  );

  // Schmitt-Trigger Signal Hysteresis Lock: hold directional bias & valid setups smoothly across minor tick fluctuations
  // Never let an unhydrated placeholder lock block incoming live TradingView / OHLCV data!
  let evalRes = rawEvalRes;
  let activeLockRecord: SignalStabilityRecord | undefined;
  if (effectiveStabilityKey) {
    const prevLock = signalStabilityStore.get(effectiveStabilityKey);
    const minHoldMs = getMinSignalHoldMs(tf);

    if (!prevLock || (!prevLock.isHydrated && currentIsHydrated) || (!prevLock.isHydrated && !currentIsHydrated)) {
      const created: SignalStabilityRecord = {
        direction: rawEvalRes.direction,
        action: rawEvalRes.action,
        signalGrade: rawEvalRes.signalGrade,
        signalTier: rawEvalRes.signalTier,
        isTradeable: rawEvalRes.isTradeable,
        waitReason: rawEvalRes.waitReason,
        confidenceScore: rawEvalRes.confidenceScore,
        setupLabel: rawEvalRes.setupLabel,
        compositeScore: rawEvalRes.compositeScore,
        lockedAt: nowMs,
        lastConfirmedAt: nowMs,
        weakStreak: 0,
        flipStreak: 0,
        isHydrated: currentIsHydrated,
      };
      signalStabilityStore.set(effectiveStabilityKey, created);
      activeLockRecord = created;
    } else if (rawEvalRes.direction === prevLock.direction) {
      const smoothedConf = Math.round(prevLock.confidenceScore * 0.45 + rawEvalRes.confidenceScore * 0.55);
      const holdElapsed = nowMs - prevLock.lastConfirmedAt;
      // If previously confirmed (A+/A/B) and momentarily dipped, hold confirmed tier unless sustained breakdown
      if (prevLock.isTradeable && !rawEvalRes.isTradeable) {
        const nextWeak = prevLock.weakStreak + 1;
        const severeBreakdown =
          (nextWeak >= 4 &&
            holdElapsed >= minHoldMs &&
            (rawEvalRes.confidenceScore < 60 ||
              Math.abs(rawEvalRes.compositeScore) < 0.05 ||
              (rawEvalRes.htfTimeframes.length > 0 && !rawEvalRes.htfAligned && rawEvalRes.confluenceCount <= 1))) ||
          (nextWeak >= 8 && rawEvalRes.confidenceScore < 64);

        if (severeBreakdown || rawEvalRes.newsBlocked) {
          const downgraded: SignalStabilityRecord = {
            ...prevLock,
            action: rawEvalRes.action,
            signalGrade: rawEvalRes.signalGrade,
            signalTier: rawEvalRes.signalTier,
            isTradeable: rawEvalRes.isTradeable,
            waitReason: rawEvalRes.waitReason,
            confidenceScore: smoothedConf,
            setupLabel: rawEvalRes.setupLabel,
            compositeScore: rawEvalRes.compositeScore,
            weakStreak: 0,
            flipStreak: 0,
            lastConfirmedAt: nowMs,
          };
          signalStabilityStore.set(effectiveStabilityKey, downgraded);
          activeLockRecord = downgraded;
          evalRes = { ...rawEvalRes, confidenceScore: smoothedConf };
        } else {
          const heldConf = Math.max(
            71,
            Math.min(prevLock.confidenceScore, Math.round(prevLock.confidenceScore * 0.72 + rawEvalRes.confidenceScore * 0.28))
          );
          const held: SignalStabilityRecord = {
            ...prevLock,
            confidenceScore: heldConf,
            weakStreak: nextWeak,
          };
          signalStabilityStore.set(effectiveStabilityKey, held);
          activeLockRecord = held;
          evalRes = {
            ...rawEvalRes,
            direction: prevLock.direction,
            action: prevLock.action,
            signalGrade: prevLock.signalGrade,
            signalTier: prevLock.signalTier,
            setupLabel: prevLock.setupLabel,
            isTradeable: true,
            waitReason: undefined,
            confidenceScore: heldConf,
          };
        }
      } else {
        const updated: SignalStabilityRecord = {
          ...prevLock,
          action: rawEvalRes.action,
          signalGrade: rawEvalRes.signalGrade,
          signalTier: rawEvalRes.signalTier,
          isTradeable: rawEvalRes.isTradeable,
          waitReason: rawEvalRes.waitReason,
          confidenceScore: smoothedConf,
          setupLabel: rawEvalRes.setupLabel,
          compositeScore: rawEvalRes.compositeScore,
          lastConfirmedAt: nowMs,
          weakStreak: 0,
          flipStreak: 0,
          flipDirection: undefined,
        };
        signalStabilityStore.set(effectiveStabilityKey, updated);
        activeLockRecord = updated;
        evalRes = { ...rawEvalRes, confidenceScore: smoothedConf };
      }
    } else {
      // Opposite direction: require sustained momentum flip so signals never whip-saw on 1-tick noise
      const isStrongOpposite =
        (rawEvalRes.isTradeable && rawEvalRes.confidenceScore >= 73 && Math.abs(rawEvalRes.compositeScore) >= 0.18) ||
        (!prevLock.isTradeable && Math.abs(rawEvalRes.compositeScore) >= 0.14 && rawEvalRes.confidenceScore >= 60);
      const nextFlipStreak =
        isStrongOpposite && prevLock.flipDirection === rawEvalRes.direction
          ? prevLock.flipStreak + 1
          : isStrongOpposite
          ? 1
          : 0;
      const holdElapsed = nowMs - prevLock.lastConfirmedAt;
      const requiredMinHold = prevLock.isTradeable ? Math.min(15_000, minHoldMs * 0.25) : 6_000;
      if (isStrongOpposite && nextFlipStreak >= 2 && holdElapsed >= requiredMinHold) {
        const flipped: SignalStabilityRecord = {
          direction: rawEvalRes.direction,
          action: rawEvalRes.action,
          signalGrade: rawEvalRes.signalGrade,
          signalTier: rawEvalRes.signalTier,
          isTradeable: rawEvalRes.isTradeable,
          waitReason: rawEvalRes.waitReason,
          confidenceScore: rawEvalRes.confidenceScore,
          setupLabel: rawEvalRes.setupLabel,
          compositeScore: rawEvalRes.compositeScore,
          lockedAt: nowMs,
          lastConfirmedAt: nowMs,
          weakStreak: 0,
          flipStreak: 0,
          isHydrated: currentIsHydrated,
        };
        signalStabilityStore.set(effectiveStabilityKey, flipped);
        activeLockRecord = flipped;
      } else {
        const nextWeak = prevLock.weakStreak + 1;
        const heldConf = prevLock.isTradeable
          ? Math.max(71, Math.min(prevLock.confidenceScore, prevLock.confidenceScore - 1))
          : Math.max(52, Math.min(prevLock.confidenceScore, Math.round(prevLock.confidenceScore * 0.8 + rawEvalRes.confidenceScore * 0.2)));
        const held: SignalStabilityRecord = {
          ...prevLock,
          confidenceScore: heldConf,
          weakStreak: nextWeak,
          flipStreak: nextFlipStreak,
          flipDirection: isStrongOpposite ? rawEvalRes.direction : prevLock.flipDirection,
        };
        signalStabilityStore.set(effectiveStabilityKey, held);
        activeLockRecord = held;
        evalRes = {
          ...rawEvalRes,
          direction: prevLock.direction,
          action: prevLock.action,
          signalGrade: prevLock.signalGrade,
          signalTier: prevLock.signalTier,
          setupLabel: prevLock.setupLabel,
          isTradeable: prevLock.isTradeable,
          waitReason: prevLock.waitReason,
          confidenceScore: heldConf,
        };
      }
    }
  }
  const baseEff = resolveQuoteForTimeframe(quote, timeframe);
  const candleStats = computeCandleTechnicalSummary(candles);
  const eff = candleStats
    ? {
        ...baseEff,
        ema20: typeof baseEff.ema20 === 'number' && baseEff.ema20 > 0 ? baseEff.ema20 : candleStats.ema20,
        ema50: typeof baseEff.ema50 === 'number' && baseEff.ema50 > 0 ? baseEff.ema50 : candleStats.ema50,
        rsi: typeof baseEff.rsi === 'number' ? baseEff.rsi : candleStats.rsi,
        macd: typeof baseEff.macd === 'number' ? baseEff.macd : candleStats.macd,
        macdSignal: typeof baseEff.macdSignal === 'number' ? baseEff.macdSignal : candleStats.macdSignal,
        adx: typeof baseEff.adx === 'number' && baseEff.adx > 0 ? baseEff.adx : candleStats.adx,
        atr: typeof baseEff.atr === 'number' && baseEff.atr > 0 ? baseEff.atr : candleStats.atr,
        bbUpper: typeof baseEff.bbUpper === 'number' && baseEff.bbUpper > 0 ? baseEff.bbUpper : candleStats.bbUpper,
        bbLower: typeof baseEff.bbLower === 'number' && baseEff.bbLower > 0 ? baseEff.bbLower : candleStats.bbLower,
      }
    : baseEff;
  const direction = preferredDirection || evalRes.direction;
  const action: SignalAction = preferredDirection
    ? evalRes.confidenceScore >= 84
      ? preferredDirection === 'BUY'
        ? 'STRONG BUY'
        : 'STRONG SELL'
      : preferredDirection
    : evalRes.action;

  let base1HStop = spotPrice * 0.0045;
  let unitLabel: 'pips' | 'pts' | '%' = 'pts';
  let pipFactor = 1;

  const isGold = s.includes('XAU') || s.includes('GOLD');
  const isSilver = s.includes('XAG') || s.includes('SILVER');
  const isJpy = s.includes('JPY');
  const isKes = s.includes('KES');
  const isIndex = s.includes('NAS') || s.includes('US30') || s.includes('US500') || s.includes('GER') || s.includes('UK100') || s.includes('JPN225') || s.includes('US_TECH') || s.includes('WALL_ST') || s.includes('SPX') || s.includes('DJI') || s.includes('DXY') || market === 'INDICES';
  const isSynthetic = s.includes('R_') || s.includes('1HZ') || s.includes('BOOM') || s.includes('CRASH') || s.includes('STP') || s.includes('JD') || market === 'SYNTHETICS';
  const isCrypto = s.includes('BTC') || s.includes('ETH') || s.includes('SOL') || s.includes('XRP') || s.includes('DOGE') || s.includes('ADA') || s.includes('BNB') || market === 'CRYPTO';
  const isEquity = market === 'NSE' || market === 'US';

  if (isGold) {
    const rawDailyAtr = quote?.atr && quote.atr > 0 ? quote.atr : 72.0;
    base1HStop = Math.max(9.5, Math.min(18.5, rawDailyAtr * 0.17));
    unitLabel = 'pts';
    pipFactor = 1;
  } else if (isSilver) {
    const rawDailyAtr = quote?.atr && quote.atr > 0 ? quote.atr : 1.65;
    base1HStop = Math.max(0.24, Math.min(0.85, rawDailyAtr * 0.32));
    unitLabel = 'pts';
    pipFactor = 1;
  } else if (isEquity) {
    base1HStop = spotPrice * 0.013;
    unitLabel = '%';
    pipFactor = 100 / Math.max(spotPrice, 0.01);
  } else if (isCrypto) {
    const rawDailyAtr = quote?.atr && quote.atr > 0 ? quote.atr : spotPrice * 0.042;
    base1HStop = Math.max(spotPrice * 0.0045, Math.min(spotPrice * 0.015, rawDailyAtr * 0.24));
    unitLabel = 'pts';
    pipFactor = 1;
  } else if (isSynthetic) {
    base1HStop = s.includes('BOOM') || s.includes('CRASH') ? spotPrice * 0.0028 : spotPrice * 0.0065;
    unitLabel = 'pts';
    pipFactor = 1;
  } else if (isIndex) {
    const rawDailyAtr = quote?.atr && quote.atr > 0 ? quote.atr : spotPrice * 0.018;
    base1HStop = Math.max(spotPrice * 0.0016, Math.min(spotPrice * 0.0055, rawDailyAtr * 0.24));
    unitLabel = s === 'DXY' ? 'pips' : 'pts';
    pipFactor = s === 'DXY' ? 100 : 1;
  } else if (isJpy) {
    const rawDailyAtr = quote?.atr && quote.atr > 0 ? quote.atr : 1.05;
    base1HStop = Math.max(0.20, Math.min(0.60, rawDailyAtr * 0.40));
    unitLabel = 'pips';
    pipFactor = 100;
  } else if (isKes) {
    const rawDailyAtr = quote?.atr && quote.atr > 0 ? quote.atr : 0.35;
    base1HStop = Math.max(0.18, Math.min(0.45, rawDailyAtr * 0.55));
    unitLabel = 'pips';
    pipFactor = 100;
  } else if (s.includes('ZAR') || s.includes('MXN') || s.includes('TRY')) {
    base1HStop = spotPrice * 0.0048;
    unitLabel = 'pips';
    pipFactor = 10000;
  } else if (s.includes('UGX') || s.includes('TZS')) {
    base1HStop = spotPrice * 0.004;
    unitLabel = 'pts';
    pipFactor = 1;
  } else {
    const rawDailyAtr = quote?.atr && quote.atr > 0 ? quote.atr : 0.0072;
    base1HStop = Math.max(0.0016, Math.min(0.0038, rawDailyAtr * 0.38));
    unitLabel = 'pips';
    pipFactor = 10000;
  }

  // Blend per-timeframe live ATR (when present) with scaled baseline so SL adapts to live volatility without shrinking below spread noise
  const scaledBaselineSl = base1HStop * tf.volatilityScale;
  const hasPerTfAtr = typeof eff.atr === 'number' && eff.atr > 0 && eff.atr !== quote?.atr;
  const perTfAtrStop = hasPerTfAtr ? eff.atr! * 1.45 : scaledBaselineSl;
  const blendedBaseSl = hasPerTfAtr
    ? Math.max(scaledBaselineSl * 0.65, Math.min(scaledBaselineSl * 1.35, perTfAtrStop * 0.55 + scaledBaselineSl * 0.45))
    : scaledBaselineSl;

  const minStopTick = Math.max(spotPrice * 0.0005, Math.pow(10, -decimals) * 8);
  let slDistanceRaw = customSlDistance && customSlDistance > 0
    ? customSlDistance
    : Math.max(minStopTick, blendedBaseSl);

  // Upgrade #2: Pullback Entry Guard — avoid chasing overextended RSI / Bollinger Band / EMA20 extensions
  let executionMode: ExecutionMode = !evalRes.isTradeable ? 'WAIT_FOR_CONFIRMATION' : 'MARKET_NOW';
  let effectiveEntry = spotPrice;
  let entryNote = evalRes.isTradeable
    ? `Market execution at live spot (${spotPrice.toFixed(decimals)})`
    : `Early ${direction} Bias @ ${spotPrice.toFixed(decimals)} — ${evalRes.waitReason || 'Use smaller size or wait pullback'}`;

  if (evalRes.isTradeable && !preferredDirection) {
    const emaAnchor = typeof eff.ema20 === 'number' && eff.ema20 > 0 ? eff.ema20 : undefined;
    const isBuyOverextended =
      direction === 'BUY' &&
      ((typeof eff.rsi === 'number' && eff.rsi >= 69) ||
        (typeof eff.bbUpper === 'number' && spotPrice >= eff.bbUpper * 0.9992) ||
        (emaAnchor !== undefined && spotPrice - emaAnchor > slDistanceRaw * 1.15));

    const isSellOverextended =
      direction === 'SELL' &&
      ((typeof eff.rsi === 'number' && eff.rsi <= 31) ||
        (typeof eff.bbLower === 'number' && spotPrice <= eff.bbLower * 1.0008) ||
        (emaAnchor !== undefined && emaAnchor - spotPrice > slDistanceRaw * 1.15));

    if (isBuyOverextended) {
      const targetAnchor = emaAnchor && emaAnchor < spotPrice ? emaAnchor : spotPrice - slDistanceRaw * 0.45;
      const pullbackDist = Math.min(slDistanceRaw * 0.60, (spotPrice - targetAnchor) * 0.55);
      if (pullbackDist > minStopTick * 0.35) {
        effectiveEntry = spotPrice - pullbackDist;
        executionMode = 'PULLBACK_LIMIT';
        entryNote = `Extended RSI/BB — Buy Limit pullback toward 20 EMA (${effectiveEntry.toFixed(decimals)})`;
      }
    } else if (isSellOverextended) {
      const targetAnchor = emaAnchor && emaAnchor > spotPrice ? emaAnchor : spotPrice + slDistanceRaw * 0.45;
      const pullbackDist = Math.min(slDistanceRaw * 0.60, (targetAnchor - spotPrice) * 0.55);
      if (pullbackDist > minStopTick * 0.35) {
        effectiveEntry = spotPrice + pullbackDist;
        executionMode = 'PULLBACK_LIMIT';
        entryNote = `Oversold RSI/BB — Sell Limit retest toward 20 EMA (${effectiveEntry.toFixed(decimals)})`;
      }
    }
  }

  // Upgrade #5a: Swing-Structure SL (20-bar OHLCV Swing High/Low) + EMA20/EMA50 Structural Buffer
  let slNote = `${tf.label} ATR Structural Invalidation`;
  if (!customSlDistance) {
    const atrPad = (hasPerTfAtr ? eff.atr! : slDistanceRaw * 0.65) * 0.25;
    let snappedSwing = false;

    if (candleStats) {
      if (direction === 'BUY' && candleStats.swingLow > 0 && candleStats.swingLow < effectiveEntry) {
        const swingDist = (effectiveEntry - candleStats.swingLow) + atrPad;
        if (swingDist >= slDistanceRaw * 0.72 && swingDist <= slDistanceRaw * 1.45) {
          slDistanceRaw = swingDist;
          slNote = `Protected below 20-bar Swing Low (${candleStats.swingLow.toFixed(decimals)}) + ATR buffer`;
          snappedSwing = true;
        }
      } else if (direction === 'SELL' && candleStats.swingHigh > effectiveEntry) {
        const swingDist = (candleStats.swingHigh - effectiveEntry) + atrPad;
        if (swingDist >= slDistanceRaw * 0.72 && swingDist <= slDistanceRaw * 1.45) {
          slDistanceRaw = swingDist;
          slNote = `Protected above 20-bar Swing High (${candleStats.swingHigh.toFixed(decimals)}) + ATR buffer`;
          snappedSwing = true;
        }
      }
    }

    if (!snappedSwing) {
      const candidateEmas = [eff.ema20, eff.ema50].filter((v): v is number => typeof v === 'number' && v > 0);
      for (const emaVal of candidateEmas) {
        if (direction === 'BUY' && emaVal < effectiveEntry) {
          const distBehindEma = (effectiveEntry - emaVal) + atrPad;
          if (distBehindEma >= slDistanceRaw * 0.78 && distBehindEma <= slDistanceRaw * 1.32) {
            slDistanceRaw = distBehindEma;
            slNote = `Protected below ${emaVal === eff.ema50 ? '50' : '20'} EMA + ATR buffer`;
            break;
          }
        } else if (direction === 'SELL' && emaVal > effectiveEntry) {
          const distBehindEma = (emaVal - effectiveEntry) + atrPad;
          if (distBehindEma >= slDistanceRaw * 0.78 && distBehindEma <= slDistanceRaw * 1.32) {
            slDistanceRaw = distBehindEma;
            slNote = `Protected above ${emaVal === eff.ema50 ? '50' : '20'} EMA + ATR buffer`;
            break;
          }
        }
      }
    }
  }

  // Upgrade #3: High-Probability TP1 (1:1.15 - 1:1.40) + Auto-Breakeven + Realistic ATR TP2
  const adxAdj = typeof evalRes.adxValue === 'number' ? (evalRes.adxValue >= 26 ? 0.25 : evalRes.adxValue < 19 ? -0.20 : 0) : 0;
  const confAdj = (evalRes.confidenceScore - 82) * 0.02;
  const rawTp2RR = customTargetRR ? customTargetRR : tf.baseTp2RR + adxAdj + confAdj;
  const clampedTp2RR = clampRiskRewardRatio(rawTp2RR, 1.4);
  const clampedTp1RR = clampRiskRewardRatio(Math.min(tf.baseTp1RR, clampedTp2RR * 0.62), 1.1);

  const slDistance = Number(slDistanceRaw.toFixed(decimals));
  let tp1Distance = Number((slDistance * clampedTp1RR).toFixed(decimals));
  let tp2Distance = Number((slDistance * clampedTp2RR).toFixed(decimals));
  let tp1Note = `High-probability bank target + move SL to Breakeven`;
  let tp2Note = `ATR trend extension (capped <= 1:${MAX_RISK_REWARD.toFixed(1)})`;

  // Upgrade #5b: Order Block, FVG, Liquidity Pool (BSL/SSL) & Pivot/BB Snapping (front-run S/R by 4% so TP actually fills)
  const obTargets: { price: number; source: string }[] = [];
  if (Array.isArray(orderBlocks)) {
    for (const ob of orderBlocks) {
      if (ob.status === 'SWEPT') continue;
      if (direction === 'BUY' && ob.type === 'BEARISH') {
        const lvl = ob.priceLow > effectiveEntry ? ob.priceLow : ob.midpoint;
        obTargets.push({ price: lvl, source: ob.kind === 'FVG' ? 'Bearish FVG Imbalance' : 'Supply Order Block' });
      } else if (direction === 'SELL' && ob.type === 'BULLISH') {
        const lvl = ob.priceHigh < effectiveEntry ? ob.priceHigh : ob.midpoint;
        obTargets.push({ price: lvl, source: ob.kind === 'FVG' ? 'Bullish FVG Imbalance' : 'Demand Order Block' });
      }
    }
  }
  if (Array.isArray(liquidityPools)) {
    for (const pool of liquidityPools) {
      if (pool.price > 0) {
        obTargets.push({
          price: pool.price,
          source: pool.type.includes('BSL') ? 'BSL Liquidity Pool' : pool.type.includes('SSL') ? 'SSL Liquidity Pool' : 'Liquidity Pool',
        });
      }
    }
  }

  const baseTargets: { price: number; source: string }[] = [
    ...obTargets,
    ...(typeof quote?.pivotMiddle === 'number' && quote.pivotMiddle > 0 ? [{ price: quote.pivotMiddle, source: 'Pivot Middle' }] : []),
    ...(typeof quote?.pivotR1 === 'number' && quote.pivotR1 > 0 ? [{ price: quote.pivotR1, source: 'Pivot R1' }] : []),
    ...(typeof quote?.pivotS1 === 'number' && quote.pivotS1 > 0 ? [{ price: quote.pivotS1, source: 'Pivot S1' }] : []),
    ...(typeof quote?.pivotR2 === 'number' && quote.pivotR2 > 0 ? [{ price: quote.pivotR2, source: 'Pivot R2' }] : []),
    ...(typeof quote?.pivotS2 === 'number' && quote.pivotS2 > 0 ? [{ price: quote.pivotS2, source: 'Pivot S2' }] : []),
    ...(typeof eff.bbUpper === 'number' && eff.bbUpper > 0 ? [{ price: eff.bbUpper, source: 'Bollinger Upper' }] : []),
    ...(typeof eff.bbLower === 'number' && eff.bbLower > 0 ? [{ price: eff.bbLower, source: 'Bollinger Lower' }] : []),
    ...(typeof quote?.high === 'number' && quote.high > 0 ? [{ price: quote.high, source: 'Session High' }] : []),
    ...(typeof quote?.low === 'number' && quote.low > 0 ? [{ price: quote.low, source: 'Session Low' }] : []),
  ];

  const inDirectionTargets = baseTargets
    .map((t) => ({ dist: direction === 'BUY' ? t.price - effectiveEntry : effectiveEntry - t.price, source: t.source }))
    .filter((t) => t.dist > slDistance * 0.95)
    .sort((a, b) => a.dist - b.dist);

  const tp1Snap = inDirectionTargets.find((t) => t.dist >= tp1Distance * 0.88 && t.dist <= tp1Distance * 1.16);
  if (tp1Snap) {
    tp1Distance = Number((tp1Snap.dist * 0.96).toFixed(decimals));
    tp1Note = `Front-runs ${tp1Snap.source} for higher TP1 fill`;
  }

  const tp2Snap = inDirectionTargets.find(
    (t) => t.dist > tp1Distance * 1.25 && t.dist >= tp2Distance * 0.85 && t.dist <= Math.min(tp2Distance * 1.15, slDistance * MAX_RISK_REWARD)
  );
  if (tp2Snap) {
    tp2Distance = Number((tp2Snap.dist * 0.96).toFixed(decimals));
    tp2Note = `Anchored inside ${tp2Snap.source} liquidity zone`;
  }

  // Strictly enforce TP2 <= MAX_RISK_REWARD * slDistance and TP2 > TP1
  if (slDistance > 0 && tp2Distance > slDistance * MAX_RISK_REWARD) {
    tp2Distance = Number((slDistance * MAX_RISK_REWARD).toFixed(decimals));
  }
  if (tp2Distance <= tp1Distance * 1.15) {
    tp2Distance = Number(Math.min(slDistance * MAX_RISK_REWARD, tp1Distance * 1.55).toFixed(decimals));
  }

  // Spread-to-Target Scalp Guard: prefer live quote bid/ask spread, falling back to static asset spread estimate
  const effectiveBid = typeof bid === 'number' && bid > 0 ? bid : quote?.bid;
  const effectiveAsk = typeof ask === 'number' && ask > 0 ? ask : quote?.ask;
  const spreadInfo = parseEffectiveSpreadInfo(s, spotPrice, effectiveBid, effectiveAsk, pipSpreadStr);
  const effectiveSpread = spreadInfo.spreadPrice;
  const spreadSourceLabel = spreadInfo.isLiveBidAsk ? 'Live Spread' : 'Est Spread';
  const spreadToTp1Pct = tp1Distance > 0 && effectiveSpread > 0 ? (effectiveSpread / tp1Distance) * 100 : 0;
  const maxAllowedSpreadPct = tf.category === 'Ultra-Scalp' || tf.category === 'Scalp' ? 25 : 35;
  let finalIsTradeable = evalRes.isTradeable;
  let finalAction: SignalAction = preferredDirection
    ? evalRes.confidenceScore >= 84
      ? preferredDirection === 'BUY'
        ? 'STRONG BUY'
        : 'STRONG SELL'
      : preferredDirection
    : evalRes.action;
  let finalGrade = evalRes.signalGrade;
  let finalTier = evalRes.signalTier;
  let finalWaitReason = evalRes.waitReason;
  let finalSetupLabel = evalRes.setupLabel;
  let spreadGuardNote: string | undefined;
  const isFallbackFeed = Boolean(!hasLiveQuote && !hasRealOhlcvCandles);
  const feedStatus: 'LIVE' | 'FALLBACK' | 'OHLCV' = isFallbackFeed
    ? 'FALLBACK'
    : hasRealOhlcvCandles
    ? 'OHLCV'
    : 'LIVE';
  let feedWarning: string | undefined;

  const isAlreadyLocked = Boolean(activeLockRecord && activeLockRecord.entryPrice !== undefined);
  const spreadBlockLimit = isAlreadyLocked ? maxAllowedSpreadPct + 10 : maxAllowedSpreadPct;

  if (effectiveSpread > 0) {
    const pctRounded = Math.round(spreadToTp1Pct);
    if (!preferredDirection && finalIsTradeable && spreadToTp1Pct > spreadBlockLimit) {
      finalIsTradeable = false;
      finalAction = direction;
      finalGrade = 'C';
      finalTier = 'EARLY_BIAS';
      executionMode = 'WAIT_FOR_CONFIRMATION';
      finalWaitReason = `${spreadSourceLabel} Caution: spread (${effectiveSpread.toFixed(decimals)}) consumes ${pctRounded}% of ${tf.label} TP1 (> ${maxAllowedSpreadPct}% cap) — consider 1H+ or tighter spread.`;
      finalSetupLabel = `${tf.label} Early ${direction} Bias (Wide ${spreadSourceLabel} ${pctRounded}% of TP1)`;
      spreadGuardNote = `${spreadSourceLabel} Caution (${pctRounded}% of TP1)`;
    } else {
      spreadGuardNote = `${spreadSourceLabel} ${pctRounded}% of TP1 (OK)`;
    }
  }

  if (isFallbackFeed) {
    const missingQuotePrice = !quote || typeof quote.price !== 'number' || quote.price <= 0;
    feedWarning = missingQuotePrice
      ? 'Awaiting live TradingView tick stream — showing fallback directional lean only.'
      : 'Fallback/cached quote — live TradingView tick stream required for confirmed execution.';
    if (!preferredDirection) {
      finalIsTradeable = false;
      finalAction = direction;
      finalGrade = 'C';
      finalTier = 'EARLY_BIAS';
      executionMode = 'WAIT_FOR_CONFIRMATION';
      finalWaitReason = missingQuotePrice
        ? 'Syncing live TradingView stream — wait for real-time quote confirmation.'
        : 'Cached/Fallback quote detected — wait for live TradingView stream before entering.';
      finalSetupLabel = `${tf.label} Early ${direction} Bias (Fallback Feed)`;
    }
  }

  // Anchor entry & SL/TP distances while signal remains locked and price stays within 0.45 SL of initial entry
  let stabilizedSlDist = slDistance;
  let stabilizedTp1Dist = tp1Distance;
  let stabilizedTp2Dist = tp2Distance;
  let entryRounded = Number(effectiveEntry.toFixed(decimals));

  if (activeLockRecord && effectiveStabilityKey) {
    if (
      typeof activeLockRecord.entryPrice === 'number' &&
      typeof activeLockRecord.slDistance === 'number' &&
      typeof activeLockRecord.tp1Distance === 'number' &&
      typeof activeLockRecord.tp2Distance === 'number' &&
      Math.abs(spotPrice - activeLockRecord.entryPrice) <= activeLockRecord.slDistance * 0.45
    ) {
      entryRounded = activeLockRecord.entryPrice;
      stabilizedSlDist = activeLockRecord.slDistance;
      stabilizedTp1Dist = activeLockRecord.tp1Distance;
      stabilizedTp2Dist = activeLockRecord.tp2Distance;
    } else {
      activeLockRecord.entryPrice = entryRounded;
      activeLockRecord.slDistance = stabilizedSlDist;
      activeLockRecord.tp1Distance = stabilizedTp1Dist;
      activeLockRecord.tp2Distance = stabilizedTp2Dist;
      signalStabilityStore.set(effectiveStabilityKey, activeLockRecord);
    }
  }

  const sl = Number((direction === 'BUY' ? entryRounded - stabilizedSlDist : entryRounded + stabilizedSlDist).toFixed(decimals));
  const tp1 = Number((direction === 'BUY' ? entryRounded + stabilizedTp1Dist : entryRounded - stabilizedTp1Dist).toFixed(decimals));
  const tp2 = Number((direction === 'BUY' ? entryRounded + stabilizedTp2Dist : entryRounded - stabilizedTp2Dist).toFixed(decimals));

  // Auto-Breakeven Trigger at +85% of SL distance (or TP1)
  const beDistance = Number((stabilizedSlDist * 0.9).toFixed(decimals));
  const breakEvenTrigger = Number((direction === 'BUY' ? entryRounded + beDistance : entryRounded - beDistance).toFixed(decimals));
  const breakEvenNote = `Shift SL to ${entryRounded.toFixed(decimals)} (Entry) once price hits ${breakEvenTrigger.toFixed(decimals)} / TP1`;

  const actualRR = stabilizedSlDist > 0 ? clampRiskRewardRatio(stabilizedTp2Dist / stabilizedSlDist, 1.1) : clampedTp2RR;
  const actualTp1RR = stabilizedSlDist > 0 ? clampRiskRewardRatio(stabilizedTp1Dist / stabilizedSlDist, 1.0) : clampedTp1RR;

  const entrySpan = Number((stabilizedSlDist * 0.18).toFixed(decimals));
  const entryLow = (entryRounded - entrySpan * 0.45).toFixed(decimals);
  const entryHigh = (entryRounded + entrySpan * 0.55).toFixed(decimals);

  return {
    symbol: s,
    timeframe: tf.normalized,
    timeframeLabel: tf.label,
    category: tf.category,
    direction,
    action: finalAction,
    confidenceScore: evalRes.confidenceScore,
    compositeScore: evalRes.compositeScore,
    setupLabel: finalSetupLabel,
    isTradeable: finalIsTradeable,
    waitReason: finalWaitReason,
    signalGrade: finalGrade,
    signalTier: finalTier,
    confluenceCount: evalRes.confluenceCount,
    htfAligned: evalRes.htfAligned,
    htfSummary: evalRes.htfSummary,
    executionMode,
    entryNote,
    entryPrice: entryRounded,
    entryZone: `${entryLow} - ${entryHigh}`,
    sl,
    tp1,
    tp2,
    breakEvenTrigger,
    breakEvenNote,
    tp1Note,
    tp2Note,
    slNote,
    slDistance: stabilizedSlDist,
    tp1Distance: stabilizedTp1Dist,
    tp2Distance: stabilizedTp2Dist,
    tp1RiskReward: actualTp1RR,
    riskRewardRatio: actualRR,
    riskReward: formatRiskReward(actualRR),
    decimals,
    unitLabel,
    slUnitValue: unitLabel === 'pips' ? Math.round(stabilizedSlDist * pipFactor) : Number((stabilizedSlDist * pipFactor).toFixed(decimals === 5 ? 4 : 2)),
    tp1UnitValue: unitLabel === 'pips' ? Math.round(stabilizedTp1Dist * pipFactor) : Number((stabilizedTp1Dist * pipFactor).toFixed(decimals === 5 ? 4 : 2)),
    tp2UnitValue: unitLabel === 'pips' ? Math.round(stabilizedTp2Dist * pipFactor) : Number((stabilizedTp2Dist * pipFactor).toFixed(decimals === 5 ? 4 : 2)),
    sessionName: evalRes.session.sessionName,
    sessionQuality: evalRes.session.quality,
    sessionNote: evalRes.session.note,
    macroAligned: evalRes.macroAligned,
    macroNote: evalRes.macroNote,
    currencyEdgeNote: evalRes.currencyEdgeNote,
    pairProfileLabel: evalRes.pairProfileLabel,
    newsBlocked: evalRes.newsBlocked,
    candleTrigger: evalRes.candleTrigger,
    scorecardNote: evalRes.scorecardNote,
    spreadGuardNote,
    feedStatus,
    feedWarning,
    computedIndicators: evalRes.computedIndicators,
  };
}

export interface BestPairSignalResult {
  bestTimeframe: string;
  bestSignal: ComputedSignalLevels;
  pairProfile: PairStrategyProfile;
  rankScore: number;
  summaryReason: string;
  timeframeComparison: Array<{
    timeframe: string;
    action: SignalAction;
    grade: SignalGrade;
    confidenceScore: number;
    isTradeable: boolean;
    rankScore: number;
  }>;
}

/**
 * Scans across candidate timeframes for a single instrument and selects the timeframe
 * where ADX trend quality, HTF alignment, currency strength divergence, and spread efficiency
 * produce the highest-probability signal tailored specifically to THAT pair.
 */
export function findBestPairSignal(params: {
  symbol: string;
  spotPrice: number;
  quote?: Partial<LiveTvQuote>;
  market?: 'FOREX' | 'METALS' | 'INDICES' | 'NSE' | 'US' | 'CRYPTO' | 'SYNTHETICS';
  macroContext?: MacroCorrelationContext;
  newsHazard?: NewsHazardInput;
  htfCandles?: Record<string, SignalCandleInput[]>;
  htfOrderFlow?: Record<string, { orderBlocks?: OrderBlockZoneInput[]; liquidityPools?: LiquidityPoolInput[] }>;
  resolveOrderFlowZones?: (
    timeframe: string,
    candles: SignalCandleInput[]
  ) => { orderBlocks?: OrderBlockZoneInput[]; liquidityPools?: LiquidityPoolInput[] } | null | undefined;
  scorecardEdge?: ScorecardEdgeInput;
  bid?: number;
  ask?: number;
  pipSpreadStr?: string;
  candidateTimeframes?: string[];
  nowMs?: number;
}): BestPairSignalResult {
  const {
    symbol,
    spotPrice,
    quote,
    market,
    macroContext,
    newsHazard,
    htfCandles,
    htfOrderFlow,
    resolveOrderFlowZones,
    scorecardEdge,
    bid,
    ask,
    pipSpreadStr,
    candidateTimeframes,
    nowMs,
  } = params;

  const pairProfile = getPairStrategyProfile(symbol, market);
  const framesToTest = candidateTimeframes && candidateTimeframes.length > 0
    ? candidateTimeframes
    : pairProfile.preferredTimeframes;
  const effectiveBid = typeof bid === 'number' && bid > 0 ? bid : quote?.bid;
  const effectiveAsk = typeof ask === 'number' && ask > 0 ? ask : quote?.ask;

  const evaluations = framesToTest.map((tf, idx) => {
    const tfCandles = lookupHtfCandles(htfCandles, tf);
    const directFlow = htfOrderFlow?.[tf] || (tfCandles && tfCandles.length >= 12 ? resolveOrderFlowZones?.(tf, tfCandles) : null);
    const sig = computeTimeframeSignalLevels({
      symbol,
      spotPrice,
      timeframe: tf,
      quote,
      candles: tfCandles,
      market,
      macroContext,
      newsHazard,
      htfCandles,
      orderBlocks: directFlow?.orderBlocks,
      liquidityPools: directFlow?.liquidityPools,
      scorecardEdge,
      bid: effectiveBid,
      ask: effectiveAsk,
      pipSpreadStr,
      disableStability: true,
      nowMs,
    });
    const adx = sig.computedIndicators?.adx ?? 20;
    const rankScore =
      sig.confidenceScore +
      (sig.isTradeable ? 18 : 0) +
      (sig.signalGrade === 'A+' ? 8 : sig.signalGrade === 'A' ? 5 : sig.signalGrade === 'B' ? 2 : 0) +
      sig.confluenceCount * 3 +
      (sig.feedStatus === 'OHLCV' ? 3 : 0) +
      (adx >= pairProfile.minTrendAdx + 4 ? 4 : adx < pairProfile.minTrendAdx ? -4 : 0) +
      (framesToTest.length - idx); // Tie-break gently toward the pair's primary sweet-spot TF

    return { tf, sig, rankScore };
  });

  evaluations.sort((a, b) => b.rankScore - a.rankScore);
  const winner = evaluations[0];

  return {
    bestTimeframe: winner.sig.timeframeLabel,
    bestSignal: winner.sig,
    pairProfile,
    rankScore: winner.rankScore,
    summaryReason: winner.sig.isTradeable
      ? `${winner.sig.timeframeLabel} yields highest ${symbol.toUpperCase()} edge (${winner.sig.signalGrade} · ${winner.sig.confidenceScore}% · ${winner.sig.htfSummary})`
      : `${winner.sig.timeframeLabel} is cleanest available lean for ${symbol.toUpperCase()} (${winner.sig.confidenceScore}% · ${winner.sig.waitReason || 'Developing'})`,
    timeframeComparison: evaluations.map((e) => ({
      timeframe: e.sig.timeframeLabel,
      action: e.sig.action,
      grade: e.sig.signalGrade,
      confidenceScore: e.sig.confidenceScore,
      isTradeable: e.sig.isTradeable,
      rankScore: e.rankScore,
    })),
  };
}

/**
 * Sanitizes any R:R string or price levels returned by an AI model so Risk/Reward
 * NEVER exceeds 1:5.0 and stays mathematically consistent.
 */
export function sanitizeRiskRewardString(rrStr?: string, slPrice?: number, tpPrice?: number, entryPrice?: number): string {
  if (typeof slPrice === 'number' && typeof tpPrice === 'number' && typeof entryPrice === 'number') {
    const slD = Math.abs(entryPrice - slPrice);
    const tpD = Math.abs(tpPrice - entryPrice);
    if (slD > 0 && tpD > 0) {
      return formatRiskReward(tpD / slD);
    }
  }
  if (rrStr) {
    const match = rrStr.match(/1\s*:\s*([0-9]+(?:\.[0-9]+)?)/);
    if (match) {
      return formatRiskReward(parseFloat(match[1]));
    }
  }
  return '1:2.3';
}

export interface SignalBacktestTrade {
  barIndex: number;
  direction: SignalDirection;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  outcome: 'TP2_FULL' | 'TP1_BE' | 'SL_LOSS';
  rMultiple: number;
  timeLabel?: string;
}

export interface SignalBacktestReport {
  symbol: string;
  timeframe: string;
  barsEvaluated: number;
  totalTrades: number;
  tp1Hits: number;
  tp2Hits: number;
  beSaves: number;
  fullLosses: number;
  tp1HitRate: number;
  tp2HitRate: number;
  profitFactor: number;
  netR: number;
  maxDrawdownR: number;
  recentTrades: SignalBacktestTrade[];
}

/**
 * Replays our upgraded Signal Engine strategy (EMA20/50 trend + RSI + ADX Anti-Chop +
 * Candle Confirmation + High-Probability TP1 partial close + Auto-Breakeven SL + TP2 runner)
 * across historical OHLCV bars.
 */
export function runSignalEngineBacktest(
  symbol: string,
  timeframe: string,
  candles: SignalCandleInput[]
): SignalBacktestReport {
  const tf = getTimeframeProfile(timeframe);
  const closes = candles.map((c) => c.close);

  // Precompute EMA20 & EMA50
  const ema20: number[] = [];
  const ema50: number[] = [];
  const k20 = 2 / 21;
  const k50 = 2 / 51;
  for (let i = 0; i < closes.length; i++) {
    ema20.push(i === 0 ? closes[0] : closes[i] * k20 + ema20[i - 1] * (1 - k20));
    ema50.push(i === 0 ? closes[0] : closes[i] * k50 + ema50[i - 1] * (1 - k50));
  }

  // Precompute RSI(14)
  const rsi: number[] = new Array(closes.length).fill(50);
  if (closes.length > 15) {
    let g = 0;
    let l = 0;
    for (let i = 1; i <= 14; i++) {
      const d = closes[i] - closes[i - 1];
      if (d >= 0) g += d;
      else l += Math.abs(d);
    }
    let ag = g / 14;
    let al = l / 14;
    rsi[14] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    for (let i = 15; i < closes.length; i++) {
      const d = closes[i] - closes[i - 1];
      ag = (ag * 13 + (d > 0 ? d : 0)) / 14;
      al = (al * 13 + (d < 0 ? Math.abs(d) : 0)) / 14;
      rsi[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    }
  }

  const trades: SignalBacktestTrade[] = [];
  let tp1Hits = 0;
  let tp2Hits = 0;
  let beSaves = 0;
  let fullLosses = 0;
  let grossGainR = 0;
  let grossLossR = 0;
  let equityR = 0;
  let peakR = 0;
  let maxDrawdownR = 0;

  let i = Math.min(25, Math.max(5, Math.floor(closes.length * 0.15)));
  while (i < candles.length - 3) {
    const cur = candles[i];
    const prev = candles[i - 1];
    let atrSum = 0;
    let atrCnt = 0;
    for (let k = Math.max(1, i - 13); k <= i; k++) {
      atrSum += Math.max(
        candles[k].high - candles[k].low,
        Math.abs(candles[k].high - candles[k - 1].close),
        Math.abs(candles[k].low - candles[k - 1].close)
      );
      atrCnt++;
    }
    const atr = Math.max(cur.close * 0.0005, atrSum / Math.max(1, atrCnt));

    // Directional Efficiency Ratio / ADX proxy over last 14 bars to skip dead chop
    const lookStart = Math.max(0, i - 14);
    const netMove = Math.abs(cur.close - candles[lookStart].close);
    let pathMove = 0;
    for (let k = lookStart + 1; k <= i; k++) {
      pathMove += Math.abs(candles[k].close - candles[k - 1].close);
    }
    const efficiency = pathMove > 0 ? netMove / pathMove : 0;

    const e20 = ema20[i];
    const e50 = ema50[i];
    const r = rsi[i];
    const isBullCandle = cur.close > cur.open && (cur.close >= prev.open || (Math.min(cur.open, cur.close) - cur.low) > Math.abs(cur.close - cur.open) * 1.4);
    const isBearCandle = cur.close < cur.open && (cur.close <= prev.open || (cur.high - Math.max(cur.open, cur.close)) > Math.abs(cur.close - cur.open) * 1.4);

    let dir: SignalDirection | null = null;
    if (efficiency >= 0.16) {
      if (e20 >= e50 && cur.close >= e20 && r >= 51 && r <= 72 && isBullCandle) {
        dir = 'BUY';
      } else if (e20 <= e50 && cur.close <= e20 && r <= 49 && r >= 28 && isBearCandle) {
        dir = 'SELL';
      }
    }

    if (!dir) {
      i++;
      continue;
    }

    const entry = cur.close;
    const slDist = Math.max(atr * 1.4, cur.close * 0.0008);
    const tp1Dist = slDist * tf.baseTp1RR;
    const tp2Dist = slDist * tf.baseTp2RR;

    const sl = dir === 'BUY' ? entry - slDist : entry + slDist;
    const tp1 = dir === 'BUY' ? entry + tp1Dist : entry - tp1Dist;
    const tp2 = dir === 'BUY' ? entry + tp2Dist : entry - tp2Dist;

    let hitTp1 = false;
    let activeSl = sl;
    let outcome: SignalBacktestTrade['outcome'] = 'TP1_BE';
    let rMult = 0;
    let exitBar = i + 1;

    for (let j = i + 1; j < Math.min(candles.length, i + 45); j++) {
      const bar = candles[j];
      exitBar = j;
      if (dir === 'BUY') {
        if (!hitTp1 && bar.low <= activeSl) {
          outcome = 'SL_LOSS';
          rMult = -1.0;
          break;
        }
        if (!hitTp1 && bar.high >= tp1) {
          hitTp1 = true;
          activeSl = entry; // Auto-Breakeven!
        }
        if (hitTp1 && bar.high >= tp2) {
          outcome = 'TP2_FULL';
          rMult = Number((0.6 * tf.baseTp1RR + 0.4 * tf.baseTp2RR).toFixed(2));
          break;
        }
        if (hitTp1 && bar.low <= activeSl) {
          outcome = 'TP1_BE';
          rMult = Number((0.6 * tf.baseTp1RR).toFixed(2));
          break;
        }
      } else {
        if (!hitTp1 && bar.high >= activeSl) {
          outcome = 'SL_LOSS';
          rMult = -1.0;
          break;
        }
        if (!hitTp1 && bar.low <= tp1) {
          hitTp1 = true;
          activeSl = entry;
        }
        if (hitTp1 && bar.low <= tp2) {
          outcome = 'TP2_FULL';
          rMult = Number((0.6 * tf.baseTp1RR + 0.4 * tf.baseTp2RR).toFixed(2));
          break;
        }
        if (hitTp1 && bar.high >= activeSl) {
          outcome = 'TP1_BE';
          rMult = Number((0.6 * tf.baseTp1RR).toFixed(2));
          break;
        }
      }
      if (j === Math.min(candles.length - 1, i + 44)) {
        rMult = hitTp1
          ? Number((0.6 * tf.baseTp1RR).toFixed(2))
          : Number((((dir === 'BUY' ? bar.close - entry : entry - bar.close) / slDist)).toFixed(2));
        outcome = hitTp1 ? 'TP1_BE' : rMult >= 0 ? 'TP1_BE' : 'SL_LOSS';
      }
    }

    if (outcome === 'TP2_FULL') {
      tp1Hits++;
      tp2Hits++;
    } else if (outcome === 'TP1_BE') {
      tp1Hits++;
      if (rMult >= 0) beSaves++;
      else fullLosses++;
    } else {
      fullLosses++;
    }

    if (rMult >= 0) grossGainR += rMult;
    else grossLossR += Math.abs(rMult);

    equityR += rMult;
    if (equityR > peakR) peakR = equityR;
    const dd = peakR - equityR;
    if (dd > maxDrawdownR) maxDrawdownR = dd;

    trades.push({
      barIndex: i,
      direction: dir,
      entry,
      sl,
      tp1,
      tp2,
      outcome,
      rMultiple: rMult,
      timeLabel: cur.timeLabel,
    });

    i = exitBar + 1;
  }

  const totalTrades = trades.length;
  return {
    symbol,
    timeframe: tf.label,
    barsEvaluated: candles.length,
    totalTrades,
    tp1Hits,
    tp2Hits,
    beSaves,
    fullLosses,
    tp1HitRate: totalTrades > 0 ? Math.round((tp1Hits / totalTrades) * 100) : 0,
    tp2HitRate: totalTrades > 0 ? Math.round((tp2Hits / totalTrades) * 100) : 0,
    profitFactor: grossLossR > 0 ? Number((grossGainR / grossLossR).toFixed(2)) : grossGainR > 0 ? 3.5 : 1.0,
    netR: Number(equityR.toFixed(1)),
    maxDrawdownR: Number(maxDrawdownR.toFixed(1)),
    recentTrades: trades.slice(-8).reverse(),
  };
}
