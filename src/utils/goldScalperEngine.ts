/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Gold Scalper Quantitative Execution, Indicator, Trailing Stop & Backtest Engine
 * Designed specifically for XAU/USD (OANDA:XAUUSD / MT5 3-decimal Spot Gold).
 */

export interface GoldOhlcBar {
  time?: number;
  timeLabel?: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface GoldStrategyParams {
  goldSymbol: string;
  fastEMA: number;
  slowEMA: number;
  rsiPeriod: number;
  buyRSI: number;
  sellRSI: number;
  atrPeriod: number;
  stopLossATR: number;
  takeProfitATR: number;
  basketProfitPercent: number;
  requireAllTradesProfitable: boolean;
  useTrailingStop: boolean;
  trailingATR: number;
  useBreakEven: boolean;
  breakEvenTriggerR: number;
  riskPercent: number;
  portfolioRiskCapPercent: number;
  maxDailyLossPercent: number;
  maxTotalPositions: number;
  maxPositionsPerSymbol: number;
  maxEntriesPerSignal: number;
  maxSpreadPoints: number;
  cooldownSeconds: number;
  sessionMode: 'ALL_24_5' | 'LONDON_NY_KILLZONE';
  entryMode: 'TREND_OR_CROSSOVER' | 'CROSSOVER_ONLY';
  useNewsGuard: boolean;
  cycleLockUntilFlat: boolean;
  basketCloseMode: 'PERCENT' | 'INSTANT_ALL_GREEN_USD';
  instantAllGreenMinDollars: number;
  minAdxTrend: number;
  requireHtfTrend: boolean;
  maxConsecutiveLosses: number;
  circuitBreakerMinutes: number;
  commissionPerLotDollars: number;
  slippagePoints: number;
  lotSizingMode: 'PROFIT_STEP_001' | 'RISK_PERCENT';
  baseLotSize: number;
  profitStepDollars: number;
  maxLotSize: number;
  basketProfitPerLotDollars: number;
  useBasketTrailing: boolean;
  basketTrailKeepPercent: number;
  maxEmaExtensionATR: number;
  maxCycleHoldMinutes: number;
  closeOnHtfFlip: boolean;
  magicNumber: number;
}

export const DEFAULT_GOLD_STRATEGY_PARAMS: GoldStrategyParams = {
  goldSymbol: 'XAUUSD',
  fastEMA: 8,
  slowEMA: 21,
  rsiPeriod: 14,
  buyRSI: 54.0,
  sellRSI: 46.0,
  atrPeriod: 14,
  stopLossATR: 1.5,
  takeProfitATR: 2.0,
  basketProfitPercent: 0.2,
  requireAllTradesProfitable: true,
  useTrailingStop: true,
  trailingATR: 0.7,
  useBreakEven: true,
  breakEvenTriggerR: 0.6,
  riskPercent: 0.5,
  portfolioRiskCapPercent: 5.0,
  maxDailyLossPercent: 4.0,
  maxTotalPositions: 10,
  maxPositionsPerSymbol: 5,
  maxEntriesPerSignal: 4,
  maxSpreadPoints: 45,
  cooldownSeconds: 10,
  sessionMode: 'ALL_24_5',
  entryMode: 'TREND_OR_CROSSOVER',
  useNewsGuard: true,
  cycleLockUntilFlat: true,
  basketCloseMode: 'INSTANT_ALL_GREEN_USD',
  instantAllGreenMinDollars: 2.0,
  minAdxTrend: 18,
  requireHtfTrend: true,
  maxConsecutiveLosses: 3,
  circuitBreakerMinutes: 15,
  commissionPerLotDollars: 6.0,
  slippagePoints: 12,
  lotSizingMode: 'PROFIT_STEP_001',
  baseLotSize: 0.01,
  profitStepDollars: 25.0,
  maxLotSize: 1.0,
  basketProfitPerLotDollars: 25.0,
  useBasketTrailing: true,
  basketTrailKeepPercent: 75,
  maxEmaExtensionATR: 1.4,
  maxCycleHoldMinutes: 20,
  closeOnHtfFlip: true,
  magicNumber: 445566,
};

export interface GoldPosition {
  ticket: number;
  symbol: string;
  type: 'BUY' | 'SELL';
  volume: number;
  openPrice: number;
  currentPrice: number;
  sl: number;
  tp: number;
  trailingSl: number;
  profit: number;
  openTime: string;
  openedAtMs?: number;
  openBarIndex?: number;
  breakEvenMoved?: boolean;
}

export type GoldExitReason =
  | 'TP_HIT'
  | 'SL_HIT'
  | 'TRAILING_SL'
  | 'BREAK_EVEN'
  | 'BASKET_CLOSE'
  | 'MANUAL_CLOSE';

export interface ClosedGoldTrade {
  id: string;
  ticket: number;
  symbol: string;
  type: 'BUY' | 'SELL';
  volume: number;
  openPrice: number;
  closePrice: number;
  sl: number;
  tp: number;
  profit: number;
  exitReason: GoldExitReason;
  openTime: string;
  closeTime: string;
}

export interface GoldIndicatorSnapshot {
  fastEmaNow: number;
  fastEmaPrev: number;
  slowEmaNow: number;
  slowEmaPrev: number;
  rsiNow: number;
  rsiPrev: number;
  atrNow: number;
  adxNow: number;
  currentPrice?: number;
  crossover: 'BULLISH' | 'BEARISH' | 'NONE';
  alignment: 'BULLISH' | 'BEARISH';
  barsCount: number;
  source: 'OHLCV' | 'ESTIMATED';
}

export type GoldSignalBlockReason =
  | 'MARKET_CLOSED'
  | 'DAILY_LOSS_CAP'
  | 'CIRCUIT_BREAKER'
  | 'NEWS_BLACKOUT'
  | 'SESSION_FILTER'
  | 'CYCLE_LOCKED'
  | 'SPREAD_TOO_HIGH'
  | 'COOLDOWN'
  | 'MAX_POSITIONS'
  | 'RISK_CAP_REACHED'
  | 'CHOP_FILTER'
  | 'EMA_EXTENDED'
  | 'HTF_TREND_CONFLICT'
  | 'NO_CROSSOVER'
  | 'RSI_FILTER'
  | null;

export interface GoldSignalEvaluation {
  signal: 'BUY' | 'SELL' | 'NONE';
  blockedBy: GoldSignalBlockReason;
  reason: string;
}

export interface GoldBacktestResult {
  startingBalance: number;
  endingBalance: number;
  netProfit: number;
  netReturnPercent: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  profitFactor: number;
  maxDrawdownPercent: number;
  expectancyDollars: number;
  totalCommissionDollars: number;
  totalSlippageDollars: number;
  trades: ClosedGoldTrade[];
  equityCurve: Array<{ index: number; equity: number }>;
}

const GOLD_MAX_RR = 5.0;
const GOLD_OZ_PER_LOT = 100;

export function roundGoldPrice(price: number, decimals = 3): number {
  if (!Number.isFinite(price)) return 0;
  return Number(price.toFixed(decimals));
}

export function computeEmaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const p = Math.max(1, Math.round(period));
  const k = 2 / (p + 1);
  const out: number[] = new Array(values.length);
  let ema = values[0];
  out[0] = ema;
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function computeRsiSeries(closes: number[], period = 14): number[] {
  if (closes.length === 0) return [];
  const p = Math.max(2, Math.round(period));
  const out: number[] = new Array(closes.length).fill(50);
  if (closes.length <= p) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= p; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / p;
  let avgLoss = lossSum / p;
  out[p] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = p + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (p - 1) + gain) / p;
    avgLoss = (avgLoss * (p - 1) + loss) / p;
    if (avgLoss === 0 && avgGain === 0) out[i] = 50;
    else if (avgLoss === 0) out[i] = 100;
    else out[i] = 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function computeAtrSeries(bars: GoldOhlcBar[], period = 14): number[] {
  if (bars.length === 0) return [];
  const p = Math.max(2, Math.round(period));
  const trs: number[] = bars.map((bar, i) => {
    const hl = Math.max(0.01, bar.high - bar.low);
    if (i === 0) return hl;
    const prevClose = bars[i - 1].close;
    return Math.max(hl, Math.abs(bar.high - prevClose), Math.abs(bar.low - prevClose));
  });

  const out: number[] = new Array(bars.length).fill(trs[0]);
  if (bars.length <= p) {
    let sum = 0;
    for (let i = 0; i < trs.length; i++) {
      sum += trs[i];
      out[i] = sum / (i + 1);
    }
    return out;
  }

  let atr = trs.slice(0, p).reduce((a, b) => a + b, 0) / p;
  for (let i = 0; i < p; i++) out[i] = atr;
  for (let i = p; i < trs.length; i++) {
    atr = (atr * (p - 1) + trs[i]) / p;
    out[i] = atr;
  }
  return out;
}

export function computeAdxSeries(bars: GoldOhlcBar[], period = 14): number[] {
  const p = Math.max(2, Math.round(period));
  if (bars.length === 0) return [];
  const out: number[] = new Array(bars.length).fill(20);
  if (bars.length < p * 2 + 1) return out;

  const tr: number[] = new Array(bars.length).fill(0);
  const plusDm: number[] = new Array(bars.length).fill(0);
  const minusDm: number[] = new Array(bars.length).fill(0);

  for (let i = 1; i < bars.length; i++) {
    const upMove = bars[i].high - bars[i - 1].high;
    const downMove = bars[i - 1].low - bars[i].low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    tr[i] = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close)
    );
  }

  let smoothTr = 0;
  let smoothPlus = 0;
  let smoothMinus = 0;
  for (let i = 1; i <= p; i++) {
    smoothTr += tr[i];
    smoothPlus += plusDm[i];
    smoothMinus += minusDm[i];
  }

  const dx: number[] = new Array(bars.length).fill(20);
  for (let i = p; i < bars.length; i++) {
    if (i > p) {
      smoothTr = smoothTr - smoothTr / p + tr[i];
      smoothPlus = smoothPlus - smoothPlus / p + plusDm[i];
      smoothMinus = smoothMinus - smoothMinus / p + minusDm[i];
    }
    const diPlus = smoothTr > 0 ? (smoothPlus / smoothTr) * 100 : 0;
    const diMinus = smoothTr > 0 ? (smoothMinus / smoothTr) * 100 : 0;
    const diSum = diPlus + diMinus;
    dx[i] = diSum > 0 ? (Math.abs(diPlus - diMinus) / diSum) * 100 : 0;
  }

  let adxSum = 0;
  for (let i = p; i < p * 2; i++) {
    adxSum += dx[i];
  }
  let adx = adxSum / p;
  out[p * 2 - 1] = adx;
  for (let i = p * 2; i < bars.length; i++) {
    adx = (adx * (p - 1) + dx[i]) / p;
    out[i] = adx;
  }
  return out;
}

export function computeHtfTrendAlignment(
  htfBars: GoldOhlcBar[],
  fastPeriod = 9,
  slowPeriod = 21
): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
  if (htfBars.length < Math.max(slowPeriod + 2, 12)) return 'NEUTRAL';
  const closes = htfBars.map((b) => b.close);
  const fast = computeEmaSeries(closes, fastPeriod);
  const slow = computeEmaSeries(closes, slowPeriod);
  const last = closes.length - 1;
  const diff = fast[last] - slow[last];
  if (Math.abs(diff) < 0.05) return 'NEUTRAL';
  return diff > 0 ? 'BULLISH' : 'BEARISH';
}

export function computeGoldIndicators(
  bars: GoldOhlcBar[],
  params: Pick<GoldStrategyParams, 'fastEMA' | 'slowEMA' | 'rsiPeriod' | 'atrPeriod'>,
  fallbackSpot = 3620
): GoldIndicatorSnapshot {
  if (bars.length < Math.max(params.slowEMA + 2, 10)) {
    const spot = roundGoldPrice(fallbackSpot, 3);
    return {
      fastEmaNow: spot,
      fastEmaPrev: spot,
      slowEmaNow: spot,
      slowEmaPrev: spot,
      rsiNow: 50,
      rsiPrev: 50,
      atrNow: 3.5,
      adxNow: 20,
      currentPrice: spot,
      crossover: 'NONE',
      alignment: 'BULLISH',
      barsCount: bars.length,
      source: 'ESTIMATED',
    };
  }

  const closes = bars.map((b) => b.close);
  const fastSeries = computeEmaSeries(closes, params.fastEMA);
  const slowSeries = computeEmaSeries(closes, params.slowEMA);
  const rsiSeries = computeRsiSeries(closes, params.rsiPeriod);
  const atrSeries = computeAtrSeries(bars, params.atrPeriod);
  const adxSeries = computeAdxSeries(bars, 14);

  const lastIdx = closes.length - 1;
  const prevIdx = Math.max(0, lastIdx - 1);

  const fastEmaNow = roundGoldPrice(fastSeries[lastIdx], 3);
  const fastEmaPrev = roundGoldPrice(fastSeries[prevIdx], 3);
  const slowEmaNow = roundGoldPrice(slowSeries[lastIdx], 3);
  const slowEmaPrev = roundGoldPrice(slowSeries[prevIdx], 3);
  const rsiNow = Number(rsiSeries[lastIdx].toFixed(1));
  const rsiPrev = Number(rsiSeries[prevIdx].toFixed(1));
  const atrNow = Number(Math.max(0.4, atrSeries[lastIdx]).toFixed(3));
  const adxNow = Number((adxSeries[lastIdx] ?? 20).toFixed(1));

  let crossover: 'BULLISH' | 'BEARISH' | 'NONE' = 'NONE';
  if (fastEmaPrev <= slowEmaPrev && fastEmaNow > slowEmaNow) {
    crossover = 'BULLISH';
  } else if (fastEmaPrev >= slowEmaPrev && fastEmaNow < slowEmaNow) {
    crossover = 'BEARISH';
  }

  return {
    fastEmaNow,
    fastEmaPrev,
    slowEmaNow,
    slowEmaPrev,
    rsiNow,
    rsiPrev,
    atrNow,
    adxNow,
    currentPrice: roundGoldPrice(closes[lastIdx], 3),
    crossover,
    alignment: fastEmaNow >= slowEmaNow ? 'BULLISH' : 'BEARISH',
    barsCount: bars.length,
    source: 'OHLCV',
  };
}

export function isGoldKillzoneUtc(utcHour: number): boolean {
  // London open (07:00 UTC) through New York afternoon liquidity (20:59 UTC)
  return utcHour >= 7 && utcHour <= 20;
}

export function getUtcBarRemainingSeconds(timeframe: string, nowMs = Date.now()): number {
  const sec = Math.floor(nowMs / 1000);
  const tfSecondsMap: Record<string, number> = {
    '1': 60,
    '1m': 60,
    M1: 60,
    '5': 300,
    '5m': 300,
    M5: 300,
    '15': 900,
    '15m': 900,
    M15: 900,
    '30': 1800,
    '30m': 1800,
    M30: 1800,
    '60': 3600,
    '1H': 3600,
    H1: 3600,
    '240': 14400,
    '4H': 14400,
    H4: 14400,
    D: 86400,
    '1D': 86400,
    D1: 86400,
  };
  const period = tfSecondsMap[timeframe] || 60;
  const elapsed = sec % period;
  return Math.max(1, period - elapsed);
}

export function evaluateGoldEntrySignal(input: {
  indicators: GoldIndicatorSnapshot;
  params: GoldStrategyParams;
  isMarketOpen: boolean;
  spreadPoints: number;
  secondsSinceLastEntry: number;
  openPositionsCount: number;
  openRiskDollars: number;
  accountEquity: number;
  dailyNetPnl: number;
  utcHour: number;
  isNewsBlocked?: boolean;
  newsTitle?: string;
  htfAlignment?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  consecutiveLosses?: number;
  circuitBreakerRemainingSec?: number;
}): GoldSignalEvaluation {
  const {
    indicators,
    params,
    isMarketOpen,
    spreadPoints,
    secondsSinceLastEntry,
    openPositionsCount,
    openRiskDollars,
    accountEquity,
    dailyNetPnl,
    utcHour,
    isNewsBlocked,
    newsTitle,
    htfAlignment,
    consecutiveLosses = 0,
    circuitBreakerRemainingSec = 0,
  } = input;

  if (!isMarketOpen) {
    return { signal: 'NONE', blockedBy: 'MARKET_CLOSED', reason: 'XAU/USD market closed (weekend break).' };
  }

  const maxDailyLossDollars = (Math.max(1, accountEquity) * params.maxDailyLossPercent) / 100;
  if (dailyNetPnl <= -maxDailyLossDollars) {
    return {
      signal: 'NONE',
      blockedBy: 'DAILY_LOSS_CAP',
      reason: `Daily Prop Guard locked: net P/L ($${dailyNetPnl.toFixed(2)}) hit -${params.maxDailyLossPercent.toFixed(1)}% limit.`,
    };
  }

  if (
    params.maxConsecutiveLosses > 0 &&
    consecutiveLosses >= params.maxConsecutiveLosses &&
    circuitBreakerRemainingSec > 0
  ) {
    return {
      signal: 'NONE',
      blockedBy: 'CIRCUIT_BREAKER',
      reason: `Circuit Breaker active after ${consecutiveLosses} losses (${Math.ceil(
        circuitBreakerRemainingSec / 60
      )}m pause remaining).`,
    };
  }

  if (params.useNewsGuard && isNewsBlocked) {
    return {
      signal: 'NONE',
      blockedBy: 'NEWS_BLACKOUT',
      reason: `USD News Blackout active${newsTitle ? ` (${newsTitle})` : ''}. Entries paused.`,
    };
  }

  if (params.sessionMode === 'LONDON_NY_KILLZONE' && !isGoldKillzoneUtc(utcHour)) {
    return {
      signal: 'NONE',
      blockedBy: 'SESSION_FILTER',
      reason: `Outside London/NY Killzone (07:00-20:59 UTC). Current UTC hour: ${String(utcHour).padStart(2, '0')}:00.`,
    };
  }

  if (params.cycleLockUntilFlat && openPositionsCount > 0) {
    return {
      signal: 'NONE',
      blockedBy: 'CYCLE_LOCKED',
      reason: `Cycle Lock active: managing ${openPositionsCount} open trade(s). Halting new batches until all close in profit.`,
    };
  }

  if (spreadPoints > params.maxSpreadPoints) {
    return {
      signal: 'NONE',
      blockedBy: 'SPREAD_TOO_HIGH',
      reason: `Spread ${spreadPoints} pts exceeds ${params.maxSpreadPoints} pts cap.`,
    };
  }

  if (secondsSinceLastEntry < params.cooldownSeconds) {
    return {
      signal: 'NONE',
      blockedBy: 'COOLDOWN',
      reason: `Cooldown active (${Math.ceil(params.cooldownSeconds - secondsSinceLastEntry)}s remaining).`,
    };
  }

  if (openPositionsCount >= params.maxPositionsPerSymbol || openPositionsCount >= params.maxTotalPositions) {
    return {
      signal: 'NONE',
      blockedBy: 'MAX_POSITIONS',
      reason: `Max open gold positions reached (${openPositionsCount}).`,
    };
  }

  const portfolioCapDollars = (Math.max(1, accountEquity) * params.portfolioRiskCapPercent) / 100;
  if (openRiskDollars >= portfolioCapDollars) {
    return {
      signal: 'NONE',
      blockedBy: 'RISK_CAP_REACHED',
      reason: `Portfolio open risk ($${openRiskDollars.toFixed(2)}) reached ${params.portfolioRiskCapPercent.toFixed(1)}% cap.`,
    };
  }

  if (params.minAdxTrend > 0 && indicators.source === 'OHLCV' && indicators.adxNow < params.minAdxTrend) {
    return {
      signal: 'NONE',
      blockedBy: 'CHOP_FILTER',
      reason: `Sideways chop detected (ADX ${indicators.adxNow.toFixed(1)} < ${params.minAdxTrend} min). Waiting for trend impulse.`,
    };
  }

  const allowTrend = params.entryMode !== 'CROSSOVER_ONLY';
  const bullishTrigger =
    indicators.crossover === 'BULLISH' || (allowTrend && indicators.alignment === 'BULLISH');
  const bearishTrigger =
    indicators.crossover === 'BEARISH' || (allowTrend && indicators.alignment === 'BEARISH');

  // Anti-Chase Pullback Guard: avoid opening trend-continuation batches far from Fast EMA
  if (
    params.maxEmaExtensionATR > 0 &&
    indicators.crossover === 'NONE' &&
    typeof indicators.currentPrice === 'number' &&
    indicators.atrNow > 0 &&
    (bullishTrigger || bearishTrigger)
  ) {
    const extensionAtr = Math.abs(indicators.currentPrice - indicators.fastEmaNow) / indicators.atrNow;
    if (extensionAtr > params.maxEmaExtensionATR) {
      return {
        signal: 'NONE',
        blockedBy: 'EMA_EXTENDED',
        reason: `Anti-Chase Pullback Guard: Price is ${extensionAtr.toFixed(2)}x ATR from EMA ${params.fastEMA} (max ${params.maxEmaExtensionATR.toFixed(1)}x). Waiting for pullback.`,
      };
    }
  }

  if (bullishTrigger) {
    if (params.requireHtfTrend && htfAlignment === 'BEARISH') {
      return {
        signal: 'NONE',
        blockedBy: 'HTF_TREND_CONFLICT',
        reason: `M1 Bullish entry blocked: Higher-timeframe (M5) trend is BEARISH.`,
      };
    }
    if (indicators.rsiNow >= params.buyRSI) {
      const modeTag = indicators.crossover === 'BULLISH' ? 'crossover' : 'trend continuation';
      return {
        signal: 'BUY',
        blockedBy: null,
        reason: `Bullish EMA ${params.fastEMA}/${params.slowEMA} ${modeTag} confirmed (RSI ${indicators.rsiNow.toFixed(
          1
        )}, ADX ${indicators.adxNow.toFixed(1)}).`,
      };
    }
    return {
      signal: 'NONE',
      blockedBy: 'RSI_FILTER',
      reason: `Bullish EMA bias active, waiting for RSI >= ${params.buyRSI} (current ${indicators.rsiNow.toFixed(1)}).`,
    };
  }

  if (bearishTrigger) {
    if (params.requireHtfTrend && htfAlignment === 'BULLISH') {
      return {
        signal: 'NONE',
        blockedBy: 'HTF_TREND_CONFLICT',
        reason: `M1 Bearish entry blocked: Higher-timeframe (M5) trend is BULLISH.`,
      };
    }
    if (indicators.rsiNow <= params.sellRSI) {
      const modeTag = indicators.crossover === 'BEARISH' ? 'crossover' : 'trend continuation';
      return {
        signal: 'SELL',
        blockedBy: null,
        reason: `Bearish EMA ${params.fastEMA}/${params.slowEMA} ${modeTag} confirmed (RSI ${indicators.rsiNow.toFixed(
          1
        )}, ADX ${indicators.adxNow.toFixed(1)}).`,
      };
    }
    return {
      signal: 'NONE',
      blockedBy: 'RSI_FILTER',
      reason: `Bearish EMA bias active, waiting for RSI <= ${params.sellRSI} (current ${indicators.rsiNow.toFixed(1)}).`,
    };
  }

  return {
    signal: 'NONE',
    blockedBy: 'NO_CROSSOVER',
    reason: `Monitoring ${indicators.alignment} EMA alignment (RSI ${indicators.rsiNow.toFixed(1)} · ADX ${indicators.adxNow.toFixed(1)}).`,
  };
}

export function evaluateBasketClose(
  positions: GoldPosition[],
  equity: number,
  params: Pick<
    GoldStrategyParams,
    | 'basketCloseMode'
    | 'basketProfitPercent'
    | 'instantAllGreenMinDollars'
    | 'requireAllTradesProfitable'
    | 'commissionPerLotDollars'
    | 'basketProfitPerLotDollars'
    | 'useBasketTrailing'
    | 'basketTrailKeepPercent'
    | 'maxCycleHoldMinutes'
    | 'closeOnHtfFlip'
  >,
  state?: {
    peakNetProfit?: number;
    cycleAgeMinutes?: number;
    htfAlignment?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  }
): {
  shouldClose: boolean;
  basketProfit: number;
  grossBasketProfit: number;
  estimatedCommission: number;
  targetDollars: number;
  allGreen: boolean;
  peakNetProfit: number;
  trailFloorDollars: number | null;
  trailArmed: boolean;
  reason: string;
} {
  if (positions.length === 0) {
    return {
      shouldClose: false,
      basketProfit: 0,
      grossBasketProfit: 0,
      estimatedCommission: 0,
      targetDollars: 0,
      allGreen: false,
      peakNetProfit: 0,
      trailFloorDollars: null,
      trailArmed: false,
      reason: '',
    };
  }

  const totalLots = positions.reduce((s, p) => s + p.volume, 0);
  const commRate = Math.max(0, params.commissionPerLotDollars ?? 0);
  const estimatedCommission = Number((totalLots * commRate).toFixed(2));
  const grossBasketProfit = Number(positions.reduce((s, p) => s + p.profit, 0).toFixed(2));
  const basketProfit = Number((grossBasketProfit - estimatedCommission).toFixed(2));
  const allGreen = positions.every((p) => p.profit - p.volume * commRate > 0);

  const isInstantUsd = params.basketCloseMode === 'INSTANT_ALL_GREEN_USD';
  const scaledFloor = totalLots * Math.max(0, params.basketProfitPerLotDollars ?? 0);
  const targetDollars = isInstantUsd
    ? Number(Math.max(0.5, params.instantAllGreenMinDollars, scaledFloor).toFixed(2))
    : Number(((Math.max(1, equity) * params.basketProfitPercent) / 100).toFixed(2));

  const cycleAge = Math.max(0, state?.cycleAgeMinutes ?? 0);
  const basketDir = positions[0].type;
  const htfReversed =
    Boolean(params.closeOnHtfFlip) &&
    ((basketDir === 'BUY' && state?.htfAlignment === 'BEARISH') ||
      (basketDir === 'SELL' && state?.htfAlignment === 'BULLISH'));

  // 1. M5 HTF Trend-Flip Escape: bank green or scratch-exit early before full reversal hits SL
  if (htfReversed && (basketProfit > 0 || (cycleAge >= 3 && basketProfit >= -Math.max(1.0, totalLots * 15)))) {
    return {
      shouldClose: true,
      basketProfit,
      grossBasketProfit,
      estimatedCommission,
      targetDollars,
      allGreen,
      peakNetProfit: Math.max(state?.peakNetProfit ?? 0, basketProfit),
      trailFloorDollars: null,
      trailArmed: false,
      reason: `M5 Trend-Flip Escape (${basketProfit >= 0 ? `+$${basketProfit.toFixed(2)}` : `-$${Math.abs(basketProfit).toFixed(2)}`} net after fees)`,
    };
  }

  // 2. Stagnant-Cycle Time Exit: free Cycle Lock if trades stall in dead chop
  if ((params.maxCycleHoldMinutes ?? 0) > 0 && cycleAge >= params.maxCycleHoldMinutes) {
    return {
      shouldClose: true,
      basketProfit,
      grossBasketProfit,
      estimatedCommission,
      targetDollars,
      allGreen,
      peakNetProfit: Math.max(state?.peakNetProfit ?? 0, basketProfit),
      trailFloorDollars: null,
      trailArmed: false,
      reason: `Stagnant Cycle Timeout (${Math.floor(cycleAge)}m) -> Net ${basketProfit >= 0 ? `+$${basketProfit.toFixed(2)}` : `-$${Math.abs(basketProfit).toFixed(2)}`}`,
    };
  }

  const requireGreen = isInstantUsd ? true : params.requireAllTradesProfitable;
  const prevPeak = state?.peakNetProfit;
  const trackingTrail = Boolean(params.useBasketTrailing) && prevPeak !== undefined;

  // 3. Basket High-Water Profit Trailing (when peak tracking state is provided)
  if (trackingTrail) {
    const wasArmed = prevPeak >= targetDollars;
    const hitTriggerNow = basketProfit >= targetDollars && (!requireGreen || allGreen);
    const armedNow = wasArmed || hitTriggerNow;
    const peakNetProfit = armedNow ? Number(Math.max(prevPeak, basketProfit).toFixed(2)) : 0;

    if (armedNow) {
      const keepRatio = Math.min(0.95, Math.max(0.4, (params.basketTrailKeepPercent ?? 75) / 100));
      const trailFloorDollars = Number(Math.max(targetDollars * 0.75, peakNetProfit * keepRatio).toFixed(2));
      if (basketProfit <= trailFloorDollars) {
        return {
          shouldClose: true,
          basketProfit,
          grossBasketProfit,
          estimatedCommission,
          targetDollars,
          allGreen,
          peakNetProfit,
          trailFloorDollars,
          trailArmed: true,
          reason: `Basket Profit Trail Locked +$${basketProfit.toFixed(2)} net (Peak +$${peakNetProfit.toFixed(2)} · Floor $${trailFloorDollars.toFixed(2)})`,
        };
      }
      return {
        shouldClose: false,
        basketProfit,
        grossBasketProfit,
        estimatedCommission,
        targetDollars,
        allGreen,
        peakNetProfit,
        trailFloorDollars,
        trailArmed: true,
        reason: '',
      };
    }

    return {
      shouldClose: false,
      basketProfit,
      grossBasketProfit,
      estimatedCommission,
      targetDollars,
      allGreen,
      peakNetProfit: 0,
      trailFloorDollars: null,
      trailArmed: false,
      reason: '',
    };
  }

  // 4. Instant Net All-Green / Percent Close (when trailing is off or stateless check)
  const profitHit = basketProfit >= targetDollars;
  const shouldClose = profitHit && (!requireGreen || allGreen);

  return {
    shouldClose,
    basketProfit,
    grossBasketProfit,
    estimatedCommission,
    targetDollars,
    allGreen,
    peakNetProfit: shouldClose ? basketProfit : 0,
    trailFloorDollars: null,
    trailArmed: false,
    reason: shouldClose
      ? isInstantUsd
        ? `All ${positions.length} trades net green (+$${basketProfit.toFixed(2)} >= $${targetDollars.toFixed(2)} Target)`
        : `${params.basketProfitPercent.toFixed(1)}% Basket Goal Reached (+$${basketProfit.toFixed(2)} net across ${positions.length} trades)`
      : '',
  };
}

export function calculateOpenGoldRiskDollars(positions: GoldPosition[]): number {
  let total = 0;
  for (const pos of positions) {
    const effectiveSl =
      pos.type === 'BUY'
        ? Math.max(pos.sl, pos.trailingSl || pos.sl)
        : Math.min(pos.sl, pos.trailingSl || pos.sl);
    const riskDist = pos.type === 'BUY' ? pos.openPrice - effectiveSl : effectiveSl - pos.openPrice;
    if (riskDist > 0) {
      total += riskDist * pos.volume * GOLD_OZ_PER_LOT;
    }
  }
  return Number(total.toFixed(2));
}

export function calculateGoldLotSize(input: {
  equity: number;
  riskPercent: number;
  portfolioRiskCapPercent: number;
  openRiskDollars: number;
  stopDistDollars: number;
  minLot?: number;
  maxLot?: number;
  lotSizingMode?: 'PROFIT_STEP_001' | 'RISK_PERCENT';
  baseLotSize?: number;
  profitStepDollars?: number;
  realizedProfitDollars?: number;
}): { lot: number; tradeRiskDollars: number; remainingCapDollars: number; nextStepProfitRemaining?: number } {
  const minLot = input.minLot ?? 0.01;
  const maxLot = input.maxLot ?? 5.0;
  const equity = Math.max(0, input.equity);
  const stopDist = Math.max(0.5, input.stopDistDollars);

  const capDollars = (equity * input.portfolioRiskCapPercent) / 100;
  const remainingCapDollars = Math.max(0, capDollars - input.openRiskDollars);
  if (remainingCapDollars <= 0) {
    return { lot: 0, tradeRiskDollars: 0, remainingCapDollars: 0 };
  }

  const lossPerLot = stopDist * GOLD_OZ_PER_LOT;

  if (input.lotSizingMode === 'PROFIT_STEP_001') {
    const baseLot = Math.max(0.01, Number((input.baseLotSize ?? 0.01).toFixed(2)));
    const stepSize = Math.max(1, input.profitStepDollars ?? 25);
    const netProfit = Math.max(0, input.realizedProfitDollars ?? 0);
    const completedSteps = Math.floor(netProfit / stepSize);
    const compoundedLot = Number(Math.min(maxLot, baseLot + completedSteps * 0.01).toFixed(2));
    const maxAffordableByCap = lossPerLot > 0 ? Math.floor((remainingCapDollars / lossPerLot) / 0.01) * 0.01 : minLot;
    const lot = Number(Math.max(0, Math.min(compoundedLot, maxAffordableByCap)).toFixed(2));
    const actualRisk = Number((lot * lossPerLot).toFixed(2));
    const nextStepAt = (completedSteps + 1) * stepSize;
    const nextStepProfitRemaining = Number(Math.max(0, nextStepAt - netProfit).toFixed(2));

    if (lot < minLot) {
      return {
        lot: 0,
        tradeRiskDollars: 0,
        remainingCapDollars: Number(remainingCapDollars.toFixed(2)),
        nextStepProfitRemaining,
      };
    }

    return {
      lot,
      tradeRiskDollars: actualRisk,
      remainingCapDollars: Number(remainingCapDollars.toFixed(2)),
      nextStepProfitRemaining,
    };
  }

  const requestedRisk = (equity * input.riskPercent) / 100;
  const tradeRiskDollars = Math.min(requestedRisk, remainingCapDollars);
  const rawLot = lossPerLot > 0 ? tradeRiskDollars / lossPerLot : minLot;
  const floored = Math.floor(rawLot / 0.01) * 0.01;
  const lot = Number(Math.max(minLot, Math.min(maxLot, floored)).toFixed(2));
  const actualRisk = Number((lot * lossPerLot).toFixed(2));

  if (actualRisk > remainingCapDollars * 1.15 && remainingCapDollars < minLot * lossPerLot) {
    return { lot: 0, tradeRiskDollars: 0, remainingCapDollars: Number(remainingCapDollars.toFixed(2)) };
  }

  return {
    lot,
    tradeRiskDollars: actualRisk,
    remainingCapDollars: Number(remainingCapDollars.toFixed(2)),
  };
}

export function buildGoldOrderLevels(input: {
  type: 'BUY' | 'SELL';
  bid: number;
  ask: number;
  atr: number;
  stopLossATR: number;
  takeProfitATR: number;
  decimals?: number;
}): { entryPrice: number; sl: number; tp: number; stopDist: number; tpDist: number } {
  const decimals = input.decimals ?? 3;
  const entryPrice = roundGoldPrice(input.type === 'BUY' ? input.ask : input.bid, decimals);
  const stopDist = Number(Math.max(1.5, input.atr * input.stopLossATR).toFixed(decimals));
  const rawTpDist = Number((input.atr * input.takeProfitATR).toFixed(decimals));
  const tpDist = Number(Math.min(rawTpDist, stopDist * GOLD_MAX_RR).toFixed(decimals));
  const sl = roundGoldPrice(input.type === 'BUY' ? entryPrice - stopDist : entryPrice + stopDist, decimals);
  const tp = roundGoldPrice(input.type === 'BUY' ? entryPrice + tpDist : entryPrice - tpDist, decimals);
  return { entryPrice, sl, tp, stopDist, tpDist };
}

export function evaluateGoldPositionTick(
  pos: GoldPosition,
  bid: number,
  ask: number,
  atr: number,
  params: Pick<GoldStrategyParams, 'useTrailingStop' | 'trailingATR' | 'useBreakEven' | 'breakEvenTriggerR'> & {
    commissionPerLotDollars?: number;
  },
  decimals = 3
): {
  updatedPosition: GoldPosition;
  closed?: {
    profit: number;
    closePrice: number;
    exitReason: GoldExitReason;
  };
} {
  const current = roundGoldPrice(pos.type === 'BUY' ? bid : ask, decimals);
  const diff = pos.type === 'BUY' ? current - pos.openPrice : pos.openPrice - current;
  const profit = Number((diff * pos.volume * GOLD_OZ_PER_LOT).toFixed(2));

  const currentTrail = typeof pos.trailingSl === 'number' && pos.trailingSl > 0 ? pos.trailingSl : pos.sl;
  const effectiveSl =
    pos.type === 'BUY' ? Math.max(pos.sl, currentTrail) : Math.min(pos.sl, currentTrail);

  // 1. Check Stop Loss / Trailing Stop / Break-Even Stop hit
  const stopHit = pos.type === 'BUY' ? current <= effectiveSl : current >= effectiveSl;
  if (stopHit) {
    const closeDiff = pos.type === 'BUY' ? effectiveSl - pos.openPrice : pos.openPrice - effectiveSl;
    const realizedProfit = Number((closeDiff * pos.volume * GOLD_OZ_PER_LOT).toFixed(2));
    const movedPastInitial =
      pos.type === 'BUY' ? effectiveSl > pos.sl + 0.001 : effectiveSl < pos.sl - 0.001;
    let exitReason: GoldExitReason = 'SL_HIT';
    if (movedPastInitial) {
      exitReason = pos.breakEvenMoved && Math.abs(effectiveSl - pos.openPrice) <= 0.35 ? 'BREAK_EVEN' : 'TRAILING_SL';
    }
    return {
      updatedPosition: { ...pos, currentPrice: effectiveSl, profit: realizedProfit },
      closed: { profit: realizedProfit, closePrice: effectiveSl, exitReason },
    };
  }

  // 2. Check Take Profit hit
  const tpHit = pos.type === 'BUY' ? current >= pos.tp : current <= pos.tp;
  if (tpHit) {
    const tpDiff = pos.type === 'BUY' ? pos.tp - pos.openPrice : pos.openPrice - pos.tp;
    const realizedProfit = Number((tpDiff * pos.volume * GOLD_OZ_PER_LOT).toFixed(2));
    return {
      updatedPosition: { ...pos, currentPrice: pos.tp, profit: realizedProfit },
      closed: { profit: realizedProfit, closePrice: pos.tp, exitReason: 'TP_HIT' },
    };
  }

  // 3. Apply Break-Even & Trailing Stop Ratchet
  let newSl = pos.sl;
  let newTrailing = currentTrail;
  let breakEvenMoved = Boolean(pos.breakEvenMoved);

  const initialRiskDist = Math.abs(pos.openPrice - pos.sl);
  if (params.useBreakEven && !breakEvenMoved && initialRiskDist > 0 && diff >= initialRiskDist * params.breakEvenTriggerR) {
    const commCover = Math.max(0, (params.commissionPerLotDollars ?? 6) / GOLD_OZ_PER_LOT);
    const buffer = Number(Math.max(0.15, commCover + 0.09).toFixed(3));
    if (pos.type === 'BUY') {
      const bePrice = roundGoldPrice(pos.openPrice + buffer, decimals);
      if (bePrice > newSl && bePrice < current) {
        newSl = bePrice;
        newTrailing = Math.max(newTrailing, bePrice);
        breakEvenMoved = true;
      }
    } else {
      const bePrice = roundGoldPrice(pos.openPrice - buffer, decimals);
      if (bePrice < newSl && bePrice > current) {
        newSl = bePrice;
        newTrailing = Math.min(newTrailing, bePrice);
        breakEvenMoved = true;
      }
    }
  }

  if (params.useTrailingStop && atr > 0 && diff > 0) {
    const trailDist = Math.max(0.5, atr * params.trailingATR);
    if (pos.type === 'BUY') {
      const candidate = roundGoldPrice(current - trailDist, decimals);
      if (candidate > newTrailing && candidate > newSl && candidate < current) {
        newTrailing = candidate;
      }
    } else {
      const candidate = roundGoldPrice(current + trailDist, decimals);
      if (candidate < newTrailing && candidate < newSl && candidate > current) {
        newTrailing = candidate;
      }
    }
  }

  return {
    updatedPosition: {
      ...pos,
      currentPrice: current,
      sl: newSl,
      trailingSl: newTrailing,
      profit,
      breakEvenMoved,
    },
  };
}

export function runGoldHistoricalBacktest(
  bars: GoldOhlcBar[],
  params: GoldStrategyParams,
  startingBalance = 10000
): GoldBacktestResult {
  const warmup = Math.max(params.slowEMA, params.rsiPeriod, params.atrPeriod) + 2;
  if (bars.length <= warmup) {
    return {
      startingBalance,
      endingBalance: startingBalance,
      netProfit: 0,
      netReturnPercent: 0,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      profitFactor: 0,
      maxDrawdownPercent: 0,
      expectancyDollars: 0,
      totalCommissionDollars: 0,
      totalSlippageDollars: 0,
      trades: [],
      equityCurve: [{ index: 0, equity: startingBalance }],
    };
  }

  const closes = bars.map((b) => b.close);
  const fastSeries = computeEmaSeries(closes, params.fastEMA);
  const slowSeries = computeEmaSeries(closes, params.slowEMA);
  const htfFastSeries = computeEmaSeries(closes, params.fastEMA * 5);
  const htfSlowSeries = computeEmaSeries(closes, params.slowEMA * 5);
  const rsiSeries = computeRsiSeries(closes, params.rsiPeriod);
  const atrSeries = computeAtrSeries(bars, params.atrPeriod);
  const adxSeries = computeAdxSeries(bars, 14);

  let balance = startingBalance;
  let peakEquity = startingBalance;
  let maxDrawdownPercent = 0;
  let totalCommissionDollars = 0;
  let totalSlippageDollars = 0;
  let openPositions: GoldPosition[] = [];
  let peakBasketNetProfit = 0;
  const closedTrades: ClosedGoldTrade[] = [];
  const equityCurve: Array<{ index: number; equity: number }> = [{ index: 0, equity: startingBalance }];
  let ticketCounter = 500000;
  const spreadDollars = Math.min(0.6, Math.max(0.12, params.maxSpreadPoints * 0.005));
  const commRate = Math.max(0, params.commissionPerLotDollars || 0);
  const slipDollarsPerOz = Math.max(0, (params.slippagePoints ?? 12) * 0.01);

  const settleTrade = (
    pos: GoldPosition,
    grossProfit: number,
    closePrice: number,
    exitReason: GoldExitReason,
    closeTime: string
  ) => {
    const commission = Number((pos.volume * commRate).toFixed(2));
    // Entry + exit realistic fill slippage cost (capped cleanly for limit TP fills)
    const slipMult = exitReason === 'TP_HIT' ? 0.5 : 1.0;
    const slippageCost = Number((pos.volume * GOLD_OZ_PER_LOT * slipDollarsPerOz * slipMult).toFixed(2));
    totalCommissionDollars = Number((totalCommissionDollars + commission).toFixed(2));
    totalSlippageDollars = Number((totalSlippageDollars + slippageCost).toFixed(2));
    const netTradeProfit = Number((grossProfit - commission - slippageCost).toFixed(2));
    balance = Number((balance + netTradeProfit).toFixed(2));
    closedTrades.push({
      id: `bt-${pos.ticket}`,
      ticket: pos.ticket,
      symbol: params.goldSymbol,
      type: pos.type,
      volume: pos.volume,
      openPrice: pos.openPrice,
      closePrice,
      sl: pos.sl,
      tp: pos.tp,
      profit: netTradeProfit,
      exitReason,
      openTime: pos.openTime,
      closeTime,
    });
  };

  for (let i = warmup; i < bars.length; i++) {
    const bar = bars[i];
    const atr = Math.max(0.6, atrSeries[i - 1]);
    const htfDiff = htfFastSeries[i - 1] - htfSlowSeries[i - 1];
    const htfAlignment: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
      Math.abs(htfDiff) < 0.05 ? 'NEUTRAL' : htfDiff > 0 ? 'BULLISH' : 'BEARISH';

    // 1. Evaluate open positions against intrabar High/Low & Close
    const stillOpen: GoldPosition[] = [];
    for (const pos of openPositions) {
      const worstBid = pos.type === 'BUY' ? bar.low - spreadDollars / 2 : bar.high + spreadDollars / 2;
      const bestBid = pos.type === 'BUY' ? bar.high - spreadDollars / 2 : bar.low + spreadDollars / 2;
      const worstAsk = worstBid + spreadDollars;
      const bestAsk = bestBid + spreadDollars;

      const adverseTick = evaluateGoldPositionTick(pos, worstBid, worstAsk, atr, params, 3);
      if (adverseTick.closed) {
        settleTrade(
          pos,
          adverseTick.closed.profit,
          adverseTick.closed.closePrice,
          adverseTick.closed.exitReason,
          bar.timeLabel || `Bar #${i}`
        );
        continue;
      }

      const favTick = evaluateGoldPositionTick(adverseTick.updatedPosition, bestBid, bestAsk, atr, params, 3);
      if (favTick.closed) {
        settleTrade(
          pos,
          favTick.closed.profit,
          favTick.closed.closePrice,
          favTick.closed.exitReason,
          bar.timeLabel || `Bar #${i}`
        );
        continue;
      }

      const closeTick = evaluateGoldPositionTick(
        favTick.updatedPosition,
        bar.close - spreadDollars / 2,
        bar.close + spreadDollars / 2,
        atr,
        params,
        3
      );
      stillOpen.push(closeTick.updatedPosition);
    }
    openPositions = stillOpen;
    if (openPositions.length === 0) peakBasketNetProfit = 0;

    // 2. Check Cycle Basket Target (Commission-Aware, High-Water Trail, Time Exit & Trend-Flip Escape)
    if (openPositions.length > 0) {
      const floating = openPositions.reduce((s, p) => s + p.profit, 0);
      const earliestBar = openPositions.reduce((m, p) => Math.min(m, p.openBarIndex ?? i), i);
      const basketEval = evaluateBasketClose(openPositions, balance + floating, params, {
        peakNetProfit: peakBasketNetProfit,
        cycleAgeMinutes: Math.max(0, i - earliestBar),
        htfAlignment,
      });
      peakBasketNetProfit = basketEval.peakNetProfit;
      if (basketEval.shouldClose) {
        for (const p of openPositions) {
          settleTrade(p, p.profit, p.currentPrice, 'BASKET_CLOSE', bar.timeLabel || `Bar #${i}`);
        }
        openPositions = [];
        peakBasketNetProfit = 0;
      }
    }

    // 3. Check New Crossover / Trend Entry on Closed Previous Bar
    const cycleBlocked = params.cycleLockUntilFlat && openPositions.length > 0;
    const adxNow = adxSeries[i - 1] ?? 20;
    const chopBlocked = params.minAdxTrend > 0 && adxNow < params.minAdxTrend;

    if (!cycleBlocked && !chopBlocked) {
      const prevFast = fastSeries[i - 2];
      const prevSlow = slowSeries[i - 2];
      const currFast = fastSeries[i - 1];
      const currSlow = slowSeries[i - 1];
      const rsi = rsiSeries[i - 1];
      const prevClose = closes[i - 1];

      const allowTrend = params.entryMode !== 'CROSSOVER_ONLY';
      const bullCross = prevFast <= prevSlow && currFast > currSlow;
      const bearCross = prevFast >= prevSlow && currFast < currSlow;
      const isCross = bullCross || bearCross;
      const extended =
        (params.maxEmaExtensionATR ?? 0) > 0 &&
        !isCross &&
        Math.abs(prevClose - currFast) / atr > params.maxEmaExtensionATR;

      if (!extended) {
        let buySignal = (bullCross || (allowTrend && currFast > currSlow)) && rsi >= params.buyRSI;
        let sellSignal = (bearCross || (allowTrend && currFast < currSlow)) && rsi <= params.sellRSI;

        if (params.requireHtfTrend && htfAlignment !== 'NEUTRAL') {
          if (buySignal && htfAlignment === 'BEARISH') buySignal = false;
          if (sellSignal && htfAlignment === 'BULLISH') sellSignal = false;
        }

        if (buySignal || sellSignal) {
          const type: 'BUY' | 'SELL' = buySignal ? 'BUY' : 'SELL';
          const bid = bar.open - spreadDollars / 2;
          const ask = bar.open + spreadDollars / 2;
          const levels = buildGoldOrderLevels({
            type,
            bid,
            ask,
            atr,
            stopLossATR: params.stopLossATR,
            takeProfitATR: params.takeProfitATR,
            decimals: 3,
          });

          const entriesToOpen = Math.max(
            1,
            Math.min(params.maxEntriesPerSignal, params.maxPositionsPerSymbol - openPositions.length)
          );
          for (let e = 0; e < entriesToOpen; e++) {
            const openRisk = calculateOpenGoldRiskDollars(openPositions);
            const sizing = calculateGoldLotSize({
              equity: balance,
              riskPercent: params.riskPercent,
              portfolioRiskCapPercent: params.portfolioRiskCapPercent,
              openRiskDollars: openRisk,
              stopDistDollars: levels.stopDist,
              lotSizingMode: params.lotSizingMode,
              baseLotSize: params.baseLotSize,
              profitStepDollars: params.profitStepDollars,
              realizedProfitDollars: balance - startingBalance,
              maxLot: params.maxLotSize,
            });
            if (sizing.lot <= 0) break;

            ticketCounter += 1;
            openPositions.push({
              ticket: ticketCounter,
              symbol: params.goldSymbol,
              type,
              volume: sizing.lot,
              openPrice: levels.entryPrice,
              currentPrice: levels.entryPrice,
              sl: levels.sl,
              tp: levels.tp,
              trailingSl: levels.sl,
              profit: 0,
              openTime: bar.timeLabel || `Bar #${i}`,
              openBarIndex: i,
            });
          }
        }
      }
    }

    const floatingNow = openPositions.reduce((s, p) => s + p.profit, 0);
    const equityNow = Number((balance + floatingNow).toFixed(2));
    if (equityNow > peakEquity) peakEquity = equityNow;
    const ddPct = peakEquity > 0 ? ((peakEquity - equityNow) / peakEquity) * 100 : 0;
    if (ddPct > maxDrawdownPercent) maxDrawdownPercent = ddPct;
    equityCurve.push({ index: i - warmup + 1, equity: equityNow });
  }

  // Close remaining open trades at final bar close for accurate final tally
  const lastBar = bars[bars.length - 1];
  for (const p of openPositions) {
    const closeP = roundGoldPrice(
      p.type === 'BUY' ? lastBar.close - spreadDollars / 2 : lastBar.close + spreadDollars / 2,
      3
    );
    const diff = p.type === 'BUY' ? closeP - p.openPrice : p.openPrice - closeP;
    const grossProfit = Number((diff * p.volume * GOLD_OZ_PER_LOT).toFixed(2));
    settleTrade(p, grossProfit, closeP, 'MANUAL_CLOSE', lastBar.timeLabel || 'End');
  }

  const winsList = closedTrades.filter((t) => t.profit > 0);
  const lossList = closedTrades.filter((t) => t.profit < 0);
  const grossProfit = winsList.reduce((s, t) => s + t.profit, 0);
  const grossLoss = Math.abs(lossList.reduce((s, t) => s + t.profit, 0));
  const netProfit = Number((balance - startingBalance).toFixed(2));
  const totalTrades = closedTrades.length;

  return {
    startingBalance,
    endingBalance: balance,
    netProfit,
    netReturnPercent: Number(((netProfit / startingBalance) * 100).toFixed(2)),
    totalTrades,
    wins: winsList.length,
    losses: lossList.length,
    winRate: totalTrades > 0 ? Number(((winsList.length / totalTrades) * 100).toFixed(1)) : 0,
    profitFactor: grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 9.99 : 0,
    maxDrawdownPercent: Number(maxDrawdownPercent.toFixed(2)),
    expectancyDollars: totalTrades > 0 ? Number((netProfit / totalTrades).toFixed(2)) : 0,
    totalCommissionDollars,
    totalSlippageDollars,
    trades: closedTrades.slice(-40).reverse(),
    equityCurve,
  };
}

export interface GoldOptimizationResult {
  bestParams: GoldStrategyParams;
  bestResult: GoldBacktestResult;
  baselineResult: GoldBacktestResult;
  testedCount: number;
  score: number;
  walkForwardSummary: {
    enabled: boolean;
    inSampleBars: number;
    outOfSampleBars: number;
    inSampleNetProfit: number;
    outOfSampleNetProfit: number;
    outOfSampleProfitFactor: number;
    outOfSampleWinRate: number;
  };
}

export function optimizeGoldStrategyParams(
  bars: GoldOhlcBar[],
  baseParams: GoldStrategyParams,
  startingBalance = 10000
): GoldOptimizationResult {
  const baselineResult = runGoldHistoricalBacktest(bars, baseParams, startingBalance);
  const canWalkForward = bars.length >= 60;
  const splitIdx = canWalkForward ? Math.floor(bars.length * 0.7) : bars.length;
  const inSampleBars = canWalkForward ? bars.slice(0, splitIdx) : bars;
  const outOfSampleBars = canWalkForward ? bars.slice(Math.max(0, splitIdx - 22)) : [];

  const scoreRun = (res: GoldBacktestResult): number => {
    const tradeBonus = res.totalTrades >= 4 ? 10 : res.totalTrades * 2;
    return res.netProfit * Math.min(3.5, Math.max(0.5, res.profitFactor)) - res.maxDrawdownPercent * 4 + tradeBonus;
  };

  const evaluateCandidate = (candidate: GoldStrategyParams): {
    fullRes: GoldBacktestResult;
    inRes: GoldBacktestResult;
    oosRes: GoldBacktestResult | null;
    combinedScore: number;
  } => {
    const fullRes = runGoldHistoricalBacktest(bars, candidate, startingBalance);
    if (!canWalkForward) {
      return { fullRes, inRes: fullRes, oosRes: null, combinedScore: scoreRun(fullRes) };
    }
    const inRes = runGoldHistoricalBacktest(inSampleBars, candidate, startingBalance);
    const oosRes = runGoldHistoricalBacktest(outOfSampleBars, candidate, startingBalance);
    // Weight Out-of-Sample robustness heavily so we do not overfit historical bars
    const combinedScore = scoreRun(inRes) * 0.45 + scoreRun(oosRes) * 0.55;
    return { fullRes, inRes, oosRes, combinedScore };
  };

  let bestEval = evaluateCandidate(baseParams);
  let bestParams = baseParams;
  let bestScore = bestEval.combinedScore;
  let testedCount = 1;

  const emaPairs: Array<[number, number]> = [
    [5, 13],
    [8, 21],
    [10, 26],
  ];
  const adxThresholds = [14, 18, 24];
  const beTriggers = [0.5, 0.7];
  const trailMults = [0.6, 0.8];
  const extCaps = [1.0, 1.5];

  for (const [fastEMA, slowEMA] of emaPairs) {
    for (const minAdxTrend of adxThresholds) {
      for (const breakEvenTriggerR of beTriggers) {
        for (const trailingATR of trailMults) {
          for (const maxEmaExtensionATR of extCaps) {
            const candidate: GoldStrategyParams = {
              ...baseParams,
              fastEMA,
              slowEMA,
              minAdxTrend,
              breakEvenTriggerR,
              trailingATR,
              maxEmaExtensionATR,
            };
            const evalRes = evaluateCandidate(candidate);
            testedCount += 1;
            if (evalRes.combinedScore > bestScore && evalRes.fullRes.totalTrades >= 3) {
              bestScore = evalRes.combinedScore;
              bestParams = candidate;
              bestEval = evalRes;
            }
          }
        }
      }
    }
  }

  return {
    bestParams,
    bestResult: bestEval.fullRes,
    baselineResult,
    testedCount,
    score: Number(bestScore.toFixed(2)),
    walkForwardSummary: {
      enabled: canWalkForward,
      inSampleBars: inSampleBars.length,
      outOfSampleBars: outOfSampleBars.length,
      inSampleNetProfit: bestEval.inRes.netProfit,
      outOfSampleNetProfit: bestEval.oosRes ? bestEval.oosRes.netProfit : bestEval.inRes.netProfit,
      outOfSampleProfitFactor: bestEval.oosRes ? bestEval.oosRes.profitFactor : bestEval.inRes.profitFactor,
      outOfSampleWinRate: bestEval.oosRes ? bestEval.oosRes.winRate : bestEval.inRes.winRate,
    },
  };
}
