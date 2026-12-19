/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * COMEX Gold Futures (GC) Options, Black-76 Greeks, Basis Conversion, GEX & Signal Engine
 *
 * Upgrades:
 *  - Exact Black-76 futures options pricing model (drift=0 in futures price F, discounted by e^-rT)
 *  - Linearly interpolated exact ±0.25Δ IV Skew (Risk Reversal RR25)
 *  - Dual-tab Barchart table merger (Options OI/Vol + Volatility & Greeks)
 *  - Net Signed GEX ($M per 1% move, 100 oz multiplier), Zero-Gamma Flip, Call/Put Walls,
 *    Max Pain, Expected Move (ATM Straddle or IV√T), Put/Call OI & Volume ratios
 *  - Historical snapshot outcome grader (Reversal, Breakout & Speaker's Vega rule)
 *  - Accurate Pine Script v5 & Python 3 exporters populated with real chain data
 */

export type GoldOptionType = 'CALL' | 'PUT';
export type GoldExpiryMode = 'WEEKLY' | 'MONTHLY';
export type GoldOptionsVerdict = 'REVERSAL' | 'BREAKOUT' | 'NO_TRADE';
export type GoldOptionsBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type GoldOptionsDataSource = 'BARCHART_PASTE' | 'GLD_SCALED_PROXY';
export type GoldBasisQuality = 'SIMULTANEOUS_LIVE' | 'CLIENT_SYNC' | 'STALE_CACHE' | 'FALLBACK' | 'UNAVAILABLE';

export const COMEX_GC_CONTRACT_MULTIPLIER = 100; // 100 troy oz per GC option contract

export interface GoldOptionRow {
  strike: number; // GC-equivalent strike price ($/oz)
  type: GoldOptionType;
  iv: number; // Implied volatility in PERCENT (e.g. 18.5 means 18.5%)
  openInterest: number;
  volume?: number;
  delta: number;
  gamma: number;
  vega: number; // Per 1% IV move
  theta: number; // Per day
  lastPrice?: number;
  bid?: number;
  ask?: number;
  rawSymbol?: string;
}

export interface GoldGvzPoint {
  date: string; // YYYY-MM-DD
  value: number;
}

export interface GoldOptionsDailySnapshot {
  date: string; // YYYY-MM-DD
  savedAt: string; // ISO timestamp
  gcPrice: number;
  xauSpotPrice: number;
  basis: number;
  contractSymbol?: string;
  dteDays?: number;
  gvz: number | null;
  gvzPercentile1Y: number | null;
  atmIv: number | null;
  atmGamma: number | null;
  atmVega: number | null;
  skew25Delta: number | null;
  netGexTotalM?: number | null;
  zeroGammaFlipSpot?: number | null;
  maxPainSpot?: number | null;
  expectedMoveDollars?: number | null;
  topLevelsSpot: number[];
  verdict: GoldOptionsVerdict;
  bias?: GoldOptionsBias;
  vegaRegime?: 'LOW' | 'NORMAL' | 'HIGH' | 'NO_BASELINE';
  source: GoldOptionsDataSource;
}

export interface GoldOptionsGradedOutcome {
  date: string;
  nextDate: string;
  verdict: GoldOptionsVerdict;
  bias: GoldOptionsBias;
  startSpot: number;
  endSpot: number;
  spotChange: number;
  nearestLevelSpot: number | null;
  outcome: 'WIN' | 'LOSS' | 'NEUTRAL' | 'SKIPPED';
  note: string;
  vegaRuleResult: 'WIN' | 'LOSS' | 'SKIPPED';
}

export interface GoldOptionsScorecard {
  gradedCount: number;
  wins: number;
  losses: number;
  winRatePct: number | null;
  reversalWins: number;
  reversalTotal: number;
  breakoutWins: number;
  breakoutTotal: number;
  vegaRuleWins: number;
  vegaRuleTotal: number;
  byDate: Record<string, GoldOptionsGradedOutcome>;
}

export interface GoldGammaLevel {
  rank: number;
  gcStrike: number;
  spotStrike: number; // gcStrike - basis
  distanceFromSpot: number;
  callOi: number;
  putOi: number;
  callVol: number;
  putVol: number;
  totalOi: number;
  callGex: number; // callGamma * callOi (unsigned)
  putGex: number; // putGamma * putOi (unsigned)
  totalGammaOi: number; // sum(gamma * OI)
  netGexM: number; // Est. (callGex - putGex) * 100 * F * 0.01 / 1e6 ($M per 1% move)
  dominantSide: 'CALL_HEAVY' | 'PUT_HEAVY' | 'BALANCED';
}

export interface GoldOptionsStructure {
  netGexTotalM: number;
  grossGexTotalM: number;
  dealerRegime: 'LONG_GAMMA_PIN' | 'SHORT_GAMMA_TREND' | 'NEUTRAL';
  zeroGammaFlipGc: number | null;
  zeroGammaFlipSpot: number | null;
  callWallGc: number | null;
  callWallSpot: number | null;
  putWallGc: number | null;
  putWallSpot: number | null;
  maxPainGc: number | null;
  maxPainSpot: number | null;
  putCallOiRatio: number | null;
  putCallVolRatio: number | null;
  totalCallOi: number;
  totalPutOi: number;
  totalCallVol: number;
  totalPutVol: number;
  expectedMoveDollars: number | null;
  expectedMovePct: number | null;
  expectedMoveSource: 'ATM_STRADDLE' | 'IV_SQRT_T' | 'GVZ_SQRT_T' | 'NONE';
  expectedMove1dDollars: number | null;
  emUpperSpot: number | null;
  emLowerSpot: number | null;
  em1dUpperSpot: number | null;
  em1dLowerSpot: number | null;
}

export interface GoldOptionsAnalysis {
  pricingModel: 'BLACK_76_FUTURES';
  source: GoldOptionsDataSource;
  expiryMode: GoldExpiryMode;
  expiryLabel: string;
  dteDays: number;
  strikeWindowDollars: number;
  gcPrice: number;
  xauSpotPrice: number;
  basis: number; // gcPrice - xauSpotPrice
  strikesScanned: number;
  strikesInWindow: number;
  topLevels: GoldGammaLevel[];
  windowLevels: GoldGammaLevel[];
  atmStrikeGc: number | null;
  atmStrikeSpot: number | null;
  structure: GoldOptionsStructure;
  checks: {
    gamma: {
      atmGamma: number | null;
      recentMin: number | null;
      recentMax: number | null;
      regime: 'LOW' | 'NORMAL' | 'HIGH' | 'NO_BASELINE';
      summary: string;
    };
    iv: {
      benchmark: 'GVZ' | 'ATM_IV';
      current: number | null;
      percentile1Y: number | null;
      regime: 'LOW' | 'NORMAL' | 'HIGH' | 'UNKNOWN';
      yearLow: number | null;
      yearHigh: number | null;
      summary: string;
    };
    vega: {
      atmVega: number | null;
      recentMin: number | null;
      recentMax: number | null;
      regime: 'LOW' | 'NORMAL' | 'HIGH' | 'NO_BASELINE';
      summary: string;
    };
    skew: {
      call25Iv: number | null;
      call25Delta: number | null;
      call25StrikeGc: number | null;
      call25Interpolated: boolean;
      put25Iv: number | null;
      put25Delta: number | null;
      put25StrikeGc: number | null;
      put25Interpolated: boolean;
      skewValue: number | null; // call25Iv - put25Iv
      yesterdaySkew: number | null;
      changeVsYesterday: number | null;
      bias: GoldOptionsBias;
      summary: string;
    };
    delta: {
      bestCall: GoldOptionRow | null;
      bestPut: GoldOptionRow | null;
      summary: string;
    };
    theta: {
      atmCallTheta: number | null;
      atmPutTheta: number | null;
      isSaneNegative: boolean;
      summary: string;
    };
  };
  verdict: GoldOptionsVerdict;
  bias: GoldOptionsBias;
  confidence: number; // 0..100
  nearestLevel: GoldGammaLevel | null;
  triggerDistanceSpot: number | null;
  reasons: string[];
  caveats: string[];
  rawRowsForExport: GoldOptionRow[];
}

export interface BarchartParseResult {
  rows: GoldOptionRow[];
  detectedFormat: string;
  skippedLines: number;
  warnings: string[];
}

// Standard normal PDF and CDF (Abramowitz & Stegun approximation)
function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

function normCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * absX);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const erf = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * erf);
}

/**
 * Exact Black-76 Greeks for COMEX Gold (GC) Futures Options.
 * Futures price `futuresPrice` already incorporates cost of carry, so drift inside d1 is 0
 * and option value/Greeks are discounted by e^(-rT).
 */
export function computeBlack76Greeks(input: {
  futuresPrice: number;
  strike: number;
  timeYears: number;
  ivDecimal: number;
  rate?: number;
  type: GoldOptionType;
}): { delta: number; gamma: number; vega: number; theta: number } {
  const F = input.futuresPrice;
  const K = input.strike;
  const T = Math.max(1 / 365 / 24, input.timeYears); // minimum 1 hour
  const sigma = Math.min(3.0, Math.max(0.01, input.ivDecimal));
  const r = input.rate ?? 0.04;

  if (!(F > 0) || !(K > 0)) {
    return { delta: 0, gamma: 0, vega: 0, theta: 0 };
  }

  const sqrtT = Math.sqrt(T);
  const disc = Math.exp(-r * T);
  const d1 = (Math.log(F / K) + 0.5 * sigma * sigma * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const pdf = normPdf(d1);

  const delta = input.type === 'CALL' ? disc * normCdf(d1) : -disc * normCdf(-d1);
  const gamma = (disc * pdf) / (F * sigma * sqrtT);
  // Vega per 1% volatility move
  const vega = (disc * F * pdf * sqrtT) / 100;
  // Daily theta decay for Black-76 futures option
  const termDecay = -(disc * F * pdf * sigma) / (2 * sqrtT);
  const thetaAnnual =
    input.type === 'CALL'
      ? termDecay + r * disc * F * normCdf(d1) - r * disc * K * normCdf(d2)
      : termDecay - r * disc * F * normCdf(-d1) + r * disc * K * normCdf(-d2);
  const theta = thetaAnnual / 365;

  return {
    delta: Number(delta.toFixed(4)),
    gamma: Number(gamma.toFixed(6)),
    vega: Number(vega.toFixed(4)),
    theta: Number(theta.toFixed(4)),
  };
}

/**
 * Standard Black-Scholes Greeks retained for explicit spot/ETF comparisons.
 */
export function computeBlackScholesGreeks(input: {
  spot: number;
  strike: number;
  timeYears: number;
  ivDecimal: number;
  rate?: number;
  type: GoldOptionType;
}): { delta: number; gamma: number; vega: number; theta: number } {
  const S = input.spot;
  const K = input.strike;
  const T = Math.max(1 / 365 / 24, input.timeYears);
  const sigma = Math.min(3.0, Math.max(0.01, input.ivDecimal));
  const r = input.rate ?? 0.04;

  if (!(S > 0) || !(K > 0)) {
    return { delta: 0, gamma: 0, vega: 0, theta: 0 };
  }

  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const pdf = normPdf(d1);

  const delta = input.type === 'CALL' ? normCdf(d1) : normCdf(d1) - 1;
  const gamma = pdf / (S * sigma * sqrtT);
  const vega = (S * pdf * sqrtT) / 100;
  const term1 = -(S * pdf * sigma) / (2 * sqrtT);
  const thetaAnnual =
    input.type === 'CALL'
      ? term1 - r * K * Math.exp(-r * T) * normCdf(d2)
      : term1 + r * K * Math.exp(-r * T) * normCdf(-d2);
  const theta = thetaAnnual / 365;

  return {
    delta: Number(delta.toFixed(4)),
    gamma: Number(gamma.toFixed(6)),
    vega: Number(vega.toFixed(4)),
    theta: Number(theta.toFixed(4)),
  };
}

function cleanNumeric(raw: string | undefined): number | null {
  if (!raw) return null;
  const normalized = raw
    .trim()
    .replace(/\u2212/g, '-') // unicode minus
    .replace(/[$,%\s]/g, '')
    .replace(/,/g, '')
    .replace(/[CP]$/i, '');
  if (!normalized || normalized === '-' || normalized.toLowerCase() === 'n/a' || normalized === '--') {
    return null;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function normalizeIvPercent(rawIv: number): number {
  if (!Number.isFinite(rawIv) || rawIv <= 0) return 0;
  if (rawIv > 0 && rawIv < 1.5) return Number((rawIv * 100).toFixed(2));
  return Number(rawIv.toFixed(2));
}

function splitTableLine(line: string): string[] {
  if (line.includes('\t')) {
    return line.split('\t').map((c) => c.trim());
  }
  if (line.includes(',') && !/\d,\d{3}(?!\d)/.test(line)) {
    return line.split(',').map((c) => c.trim());
  }
  if (line.includes(';')) {
    return line.split(';').map((c) => c.trim());
  }
  if (line.includes(',')) {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    if (out.length >= 4) return out;
  }
  return line
    .trim()
    .split(/\s{2,}|\s+/)
    .map((c) => c.trim());
}

/**
 * Parses pasted Barchart GC Options or Volatility & Greeks tables (CSV/TSV/copy-paste).
 * Backfills missing Greeks using exact Black-76 futures options math.
 */
export function parseBarchartGoldTable(
  rawText: string,
  fallbackContext?: { gcPrice?: number; daysToExpiry?: number; rate?: number }
): BarchartParseResult {
  const warnings: string[] = [];
  const rows: GoldOptionRow[] = [];
  let skippedLines = 0;

  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return {
      rows: [],
      detectedFormat: 'Empty',
      skippedLines: 0,
      warnings: ['Paste a Barchart GC Options or Volatility & Greeks table first.'],
    };
  }

  let colMap: {
    strike: number;
    type: number;
    iv: number;
    oi: number;
    vol: number;
    delta: number;
    gamma: number;
    vega: number;
    theta: number;
    last: number;
    bid: number;
    ask: number;
  } | null = null;
  let activeSectionType: GoldOptionType | null = null;
  let detectedFormat = 'Auto-detected columns';

  const headerMatch = (cells: string[]) => {
    const lower = cells.map((c) => c.toLowerCase());
    const strikeIdx = lower.findIndex((c) => c === 'strike' || c.includes('strike'));
    const hasGreekOrOi = lower.some(
      (c) =>
        c.includes('iv') ||
        c.includes('volat') ||
        c.includes('open int') ||
        c === 'oi' ||
        c.includes('delta') ||
        c.includes('gamma') ||
        c.includes('theta') ||
        c.includes('vega')
    );
    if (strikeIdx < 0 || !hasGreekOrOi) return null;
    return {
      strike: strikeIdx,
      type: lower.findIndex((c) => c === 'type' || c.includes('call/put') || c === 'c/p' || c === 'side'),
      iv: lower.findIndex((c) => c === 'iv' || c.includes('implied') || c.includes('volat')),
      oi: lower.findIndex((c) => c === 'oi' || c.includes('open int') || c.includes('openint')),
      vol: lower.findIndex((c) => c === 'vol' || c === 'volume'),
      delta: lower.findIndex((c) => c.includes('delta')),
      gamma: lower.findIndex((c) => c.includes('gamma')),
      vega: lower.findIndex((c) => c.includes('vega')),
      theta: lower.findIndex((c) => c.includes('theta')),
      last: lower.findIndex((c) => c === 'last' || c.includes('price') || c === 'mid'),
      bid: lower.findIndex((c) => c === 'bid'),
      ask: lower.findIndex((c) => c === 'ask'),
    };
  };

  for (const line of lines) {
    const lowerLine = line.toLowerCase();
    if (/^calls?(\s|$|:)/i.test(line) && line.length < 25) {
      activeSectionType = 'CALL';
      continue;
    }
    if (/^puts?(\s|$|:)/i.test(line) && line.length < 25) {
      activeSectionType = 'PUT';
      continue;
    }

    const cells = splitTableLine(line);
    const maybeHeader = headerMatch(cells);
    if (maybeHeader) {
      colMap = maybeHeader;
      detectedFormat =
        maybeHeader.gamma >= 0 && maybeHeader.delta >= 0
          ? 'Barchart Volatility & Greeks Table'
          : 'Barchart Options Chain Table';
      continue;
    }

    if (lowerLine.includes('strike') || lowerLine.includes('expiration') || lowerLine.includes('total open interest')) {
      skippedLines += 1;
      continue;
    }

    let strike: number | null = null;
    let type: GoldOptionType | null = activeSectionType;
    let iv = 0;
    let oi = 0;
    let vol: number | undefined;
    let delta: number | null = null;
    let gamma: number | null = null;
    let vega: number | null = null;
    let theta: number | null = null;
    let lastPrice: number | undefined;
    let bid: number | undefined;
    let ask: number | undefined;

    if (colMap && colMap.strike < cells.length) {
      const strikeRaw = cells[colMap.strike] || '';
      if (/C$/i.test(strikeRaw.trim())) type = 'CALL';
      else if (/P$/i.test(strikeRaw.trim())) type = 'PUT';
      strike = cleanNumeric(strikeRaw);

      if (colMap.type >= 0 && cells[colMap.type]) {
        const t = cells[colMap.type].toUpperCase();
        if (t.startsWith('C')) type = 'CALL';
        else if (t.startsWith('P')) type = 'PUT';
      }

      if (colMap.iv >= 0) iv = normalizeIvPercent(cleanNumeric(cells[colMap.iv]) ?? 0);
      if (colMap.oi >= 0) oi = Math.max(0, Math.round(cleanNumeric(cells[colMap.oi]) ?? 0));
      if (colMap.vol >= 0) vol = Math.max(0, Math.round(cleanNumeric(cells[colMap.vol]) ?? 0));
      if (colMap.delta >= 0) delta = cleanNumeric(cells[colMap.delta]);
      if (colMap.gamma >= 0) gamma = cleanNumeric(cells[colMap.gamma]);
      if (colMap.vega >= 0) vega = cleanNumeric(cells[colMap.vega]);
      if (colMap.theta >= 0) theta = cleanNumeric(cells[colMap.theta]);
      if (colMap.last >= 0) lastPrice = cleanNumeric(cells[colMap.last]) ?? undefined;
      if (colMap.bid >= 0) bid = cleanNumeric(cells[colMap.bid]) ?? undefined;
      if (colMap.ask >= 0) ask = cleanNumeric(cells[colMap.ask]) ?? undefined;
    } else if (cells.length >= 6) {
      const first = cells[0] || '';
      if (/C$/i.test(first)) type = 'CALL';
      else if (/P$/i.test(first)) type = 'PUT';
      strike = cleanNumeric(first);
      let idx = 1;
      if (cells[idx] && /^(C|P|CALL|PUT)$/i.test(cells[idx])) {
        type = cells[idx].toUpperCase().startsWith('C') ? 'CALL' : 'PUT';
        idx += 1;
      }
      if (cells[idx]) iv = normalizeIvPercent(cleanNumeric(cells[idx++]) ?? 0);
      if (cells[idx]) delta = cleanNumeric(cells[idx++]);
      if (cells[idx]) gamma = cleanNumeric(cells[idx++]);
      if (cells[idx]) theta = cleanNumeric(cells[idx++]);
      if (cells[idx]) vega = cleanNumeric(cells[idx++]);
      if (cells[idx]) oi = Math.max(0, Math.round(cleanNumeric(cells[idx++]) ?? 0));
      detectedFormat = 'Headerless Barchart Row Layout';
    }

    if (strike === null || strike < 500 || strike > 20000) {
      skippedLines += 1;
      continue;
    }

    if (!type) {
      if (delta !== null && delta !== 0) {
        type = delta >= 0 ? 'CALL' : 'PUT';
      } else {
        skippedLines += 1;
        continue;
      }
    }

    // Backfill missing Greeks via exact Black-76 futures options model
    const needBs = delta === null || gamma === null || vega === null || theta === null;
    if (needBs && fallbackContext?.gcPrice && fallbackContext.gcPrice > 0 && iv > 0) {
      const timeYears = Math.max(1, fallbackContext.daysToExpiry ?? 7) / 365;
      const b76 = computeBlack76Greeks({
        futuresPrice: fallbackContext.gcPrice,
        strike,
        timeYears,
        ivDecimal: iv / 100,
        rate: fallbackContext.rate,
        type,
      });
      if (delta === null) delta = b76.delta;
      if (gamma === null) gamma = b76.gamma;
      if (vega === null) vega = b76.vega;
      if (theta === null) theta = b76.theta;
    }

    rows.push({
      strike: Number(strike.toFixed(2)),
      type,
      iv,
      openInterest: oi,
      volume: vol,
      delta: delta ?? 0,
      gamma: gamma ?? 0,
      vega: vega ?? 0,
      theta: theta ?? 0,
      lastPrice,
      bid,
      ask,
    });
  }

  if (rows.length === 0) {
    warnings.push(
      'No valid gold option rows found. Expected GC strikes between $500 and $20,000 with columns like Strike, Type, IV, Delta, Gamma, Theta, Vega, Open Int.'
    );
  } else {
    const hasGamma = rows.some((r) => r.gamma > 0);
    const hasOi = rows.some((r) => r.openInterest > 0);
    if (!hasGamma) warnings.push('Gamma column missing or zero — provide GC price, DTE & IV to compute via Black-76.');
    if (!hasOi) warnings.push('Open Interest missing — paste your Barchart Options tab too or use Merge mode.');
  }

  return { rows, detectedFormat, skippedLines, warnings };
}

/**
 * Merges rows from Barchart's Options tab (OI, Volume, Bid/Ask/Last, IV)
 * and Volatility & Greeks tab (IV, Delta, Gamma, Theta, Vega) by (strike, type).
 */
export function mergeBarchartGoldTables(
  optionsRows: GoldOptionRow[],
  greeksRows: GoldOptionRow[],
  fallbackContext?: { gcPrice?: number; daysToExpiry?: number; rate?: number }
): GoldOptionRow[] {
  const map = new Map<string, GoldOptionRow>();
  const keyOf = (r: GoldOptionRow) => `${r.strike.toFixed(2)}_${r.type}`;

  for (const r of optionsRows) {
    map.set(keyOf(r), { ...r });
  }
  for (const g of greeksRows) {
    const k = keyOf(g);
    const existing = map.get(k);
    if (!existing) {
      map.set(k, { ...g });
      continue;
    }
    map.set(k, {
      strike: existing.strike,
      type: existing.type,
      iv: g.iv > 0 ? g.iv : existing.iv,
      openInterest: existing.openInterest > 0 ? existing.openInterest : g.openInterest,
      volume: (existing.volume ?? 0) > 0 ? existing.volume : g.volume,
      delta: g.delta !== 0 ? g.delta : existing.delta,
      gamma: g.gamma > 0 ? g.gamma : existing.gamma,
      vega: g.vega > 0 ? g.vega : existing.vega,
      theta: g.theta !== 0 ? g.theta : existing.theta,
      lastPrice: existing.lastPrice ?? g.lastPrice,
      bid: existing.bid ?? g.bid,
      ask: existing.ask ?? g.ask,
      rawSymbol: existing.rawSymbol ?? g.rawSymbol,
    });
  }

  const merged = Array.from(map.values()).sort((a, b) => a.strike - b.strike || a.type.localeCompare(b.type));

  // Backfill any still-missing Greeks via Black-76 if IV & GC price exist
  if (fallbackContext?.gcPrice && fallbackContext.gcPrice > 0) {
    const timeYears = Math.max(1, fallbackContext.daysToExpiry ?? 7) / 365;
    for (const r of merged) {
      if ((r.gamma === 0 || r.delta === 0) && r.iv > 0) {
        const b76 = computeBlack76Greeks({
          futuresPrice: fallbackContext.gcPrice,
          strike: r.strike,
          timeYears,
          ivDecimal: r.iv / 100,
          rate: fallbackContext.rate,
          type: r.type,
        });
        if (r.delta === 0) r.delta = b76.delta;
        if (r.gamma === 0) r.gamma = b76.gamma;
        if (r.vega === 0) r.vega = b76.vega;
        if (r.theta === 0) r.theta = b76.theta;
      }
    }
  }
  return merged;
}

export function computePercentileRank(current: number, series: number[]): number {
  const valid = series.filter((v) => Number.isFinite(v) && v > 0);
  if (valid.length === 0) return 50;
  const belowOrEq = valid.filter((v) => v <= current).length;
  return Number(((belowOrEq / valid.length) * 100).toFixed(1));
}

/**
 * Linearly interpolates IV right at the target delta (e.g. +0.25 Call / -0.25 Put).
 * Falls back cleanly to nearest strike if targetDelta lies outside the scanned chain.
 */
function interpolateIvAtDelta(
  rows: GoldOptionRow[],
  type: GoldOptionType,
  targetDelta: number
): { iv: number; delta: number; strikeGc: number; interpolated: boolean } | null {
  const candidates = rows
    .filter((r) => r.type === type && r.iv > 0 && Number.isFinite(r.delta))
    .sort((a, b) => a.delta - b.delta);
  if (candidates.length === 0) return null;

  // Check if bracketed strictly between two adjacent delta observations
  for (let i = 0; i < candidates.length - 1; i++) {
    const lo = candidates[i];
    const hi = candidates[i + 1];
    if (lo.delta <= targetDelta && targetDelta <= hi.delta) {
      const span = hi.delta - lo.delta;
      if (span <= 0.0001) {
        return { iv: lo.iv, delta: lo.delta, strikeGc: lo.strike, interpolated: false };
      }
      const w = (targetDelta - lo.delta) / span;
      return {
        iv: Number((lo.iv + (hi.iv - lo.iv) * w).toFixed(2)),
        delta: targetDelta,
        strikeGc: Number((lo.strike + (hi.strike - lo.strike) * w).toFixed(2)),
        interpolated: true,
      };
    }
  }

  // Fallback to nearest strike
  const nearest = candidates.reduce((best, cur) =>
    Math.abs(cur.delta - targetDelta) < Math.abs(best.delta - targetDelta) ? cur : best
  );
  return { iv: nearest.iv, delta: nearest.delta, strikeGc: nearest.strike, interpolated: false };
}

/**
 * Computes Max Pain strike in GC terms — the strike minimizing aggregate option intrinsic payout.
 */
function computeMaxPainGc(levels: GoldGammaLevel[]): number | null {
  if (levels.length === 0) return null;
  let bestStrike = levels[0].gcStrike;
  let minPayout = Infinity;
  for (const candidate of levels) {
    let payout = 0;
    for (const l of levels) {
      if (candidate.gcStrike > l.gcStrike) {
        payout += (candidate.gcStrike - l.gcStrike) * l.callOi;
      }
      if (candidate.gcStrike < l.gcStrike) {
        payout += (l.gcStrike - candidate.gcStrike) * l.putOi;
      }
    }
    if (payout < minPayout) {
      minPayout = payout;
      bestStrike = candidate.gcStrike;
    }
  }
  return bestStrike;
}

/**
 * Grades saved daily snapshots against the subsequent saved day's Spot XAU/USD move.
 * Verifies whether REVERSAL, BREAKOUT, and Speaker's Vega Rule actually held.
 */
export function gradeGoldOptionsSnapshots(
  snapshots: GoldOptionsDailySnapshot[]
): GoldOptionsScorecard {
  const asc = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
  const byDate: Record<string, GoldOptionsGradedOutcome> = {};

  let gradedCount = 0;
  let wins = 0;
  let losses = 0;
  let reversalWins = 0;
  let reversalTotal = 0;
  let breakoutWins = 0;
  let breakoutTotal = 0;
  let vegaRuleWins = 0;
  let vegaRuleTotal = 0;

  for (let i = 0; i < asc.length - 1; i++) {
    const cur = asc[i];
    const next = asc[i + 1];
    const spotChange = Number((next.xauSpotPrice - cur.xauSpotPrice).toFixed(2));
    const absMove = Math.abs(spotChange);
    const bias: GoldOptionsBias =
      cur.bias ??
      (typeof cur.skew25Delta === 'number'
        ? cur.skew25Delta >= 0.4
          ? 'BULLISH'
          : cur.skew25Delta <= -0.4
          ? 'BEARISH'
          : 'NEUTRAL'
        : 'NEUTRAL');

    const nearestLevelSpot =
      cur.topLevelsSpot.length > 0
        ? cur.topLevelsSpot.reduce((best, lvl) =>
            Math.abs(lvl - cur.xauSpotPrice) < Math.abs(best - cur.xauSpotPrice) ? lvl : best
          )
        : null;

    let outcome: GoldOptionsGradedOutcome['outcome'] = 'SKIPPED';
    let note = 'No-trade day — skipped from win rate.';

    if (cur.verdict === 'BREAKOUT') {
      breakoutTotal += 1;
      gradedCount += 1;
      const needed = bias === 'BULLISH' ? 6 : bias === 'BEARISH' ? -6 : 0;
      if (needed > 0 && spotChange >= needed) {
        outcome = 'WIN';
        wins += 1;
        breakoutWins += 1;
        note = `Broke UP +$${spotChange.toFixed(1)} with bullish skew.`;
      } else if (needed < 0 && spotChange <= needed) {
        outcome = 'WIN';
        wins += 1;
        breakoutWins += 1;
        note = `Broke DOWN ${spotChange.toFixed(1)} with bearish skew.`;
      } else if (needed === 0) {
        outcome = 'NEUTRAL';
        note = `Neutral bias breakout (${spotChange >= 0 ? '+' : ''}${spotChange.toFixed(1)}).`;
      } else {
        outcome = 'LOSS';
        losses += 1;
        note = `Failed ${bias.toLowerCase()} breakout (${spotChange >= 0 ? '+' : ''}${spotChange.toFixed(1)}).`;
      }
    } else if (cur.verdict === 'REVERSAL') {
      reversalTotal += 1;
      gradedCount += 1;
      // If spot stayed contained (<$25 move) or reversed in faded bias direction => WIN
      const fadedOk =
        (bias === 'BEARISH' && spotChange <= 5) ||
        (bias === 'BULLISH' && spotChange >= -5) ||
        (bias === 'NEUTRAL' && absMove <= 18);
      if (fadedOk) {
        outcome = 'WIN';
        wins += 1;
        reversalWins += 1;
        note = `Level held / reverted (${spotChange >= 0 ? '+' : ''}${spotChange.toFixed(1)}).`;
      } else {
        outcome = 'LOSS';
        losses += 1;
        note = `Ran through level (${spotChange >= 0 ? '+' : ''}${spotChange.toFixed(1)}).`;
      }
    }

    // Speaker's Vega rule test: HIGH Vega => larger swing (>= $18), LOW Vega => quieter (< $18)
    let vegaRuleResult: GoldOptionsGradedOutcome['vegaRuleResult'] = 'SKIPPED';
    if (cur.vegaRegime === 'HIGH' || cur.vegaRegime === 'LOW') {
      vegaRuleTotal += 1;
      const hit =
        (cur.vegaRegime === 'HIGH' && absMove >= 18) ||
        (cur.vegaRegime === 'LOW' && absMove < 18);
      vegaRuleResult = hit ? 'WIN' : 'LOSS';
      if (hit) vegaRuleWins += 1;
    }

    byDate[cur.date] = {
      date: cur.date,
      nextDate: next.date,
      verdict: cur.verdict,
      bias,
      startSpot: cur.xauSpotPrice,
      endSpot: next.xauSpotPrice,
      spotChange,
      nearestLevelSpot,
      outcome,
      note,
      vegaRuleResult,
    };
  }

  const decided = wins + losses;
  return {
    gradedCount,
    wins,
    losses,
    winRatePct: decided > 0 ? Number(((wins / decided) * 100).toFixed(1)) : null,
    reversalWins,
    reversalTotal,
    breakoutWins,
    breakoutTotal,
    vegaRuleWins,
    vegaRuleTotal,
    byDate,
  };
}

/**
 * Full COMEX Gold Options analysis + Black-76 + Net GEX + Gamma Flip + Max Pain + Expected Move.
 */
export function analyzeGoldOptionsChain(input: {
  source: GoldOptionsDataSource;
  gcPrice: number;
  xauSpotPrice: number;
  rows: GoldOptionRow[];
  gvzCurrent: number | null;
  gvzYearHistory: GoldGvzPoint[];
  expiryMode: GoldExpiryMode;
  expiryLabel: string;
  dteDays?: number;
  strikeWindowDollars?: number;
  previousSnapshots?: GoldOptionsDailySnapshot[];
  isNewsWindow?: boolean;
  newsTitle?: string;
  minAbsDelta?: number;
  maxAbsDelta?: number;
}): GoldOptionsAnalysis {
  const windowDollars = Math.max(10, Math.min(250, input.strikeWindowDollars ?? 50));
  const dteDays = Math.max(1, Math.min(365, Math.round(input.dteDays ?? (input.expiryMode === 'MONTHLY' ? 30 : 7))));
  const gcPrice = Number(input.gcPrice.toFixed(2));
  const xauSpotPrice = Number(input.xauSpotPrice.toFixed(2));
  const basis = Number((gcPrice - xauSpotPrice).toFixed(2));
  const history = input.previousSnapshots || [];
  const yesterday = history.length > 0 ? history[0] : null;

  const minAbsD = input.minAbsDelta ?? 0;
  const maxAbsD = input.maxAbsDelta ?? 1;

  const inWindowRows = input.rows.filter(
    (r) =>
      Math.abs(r.strike - gcPrice) <= windowDollars &&
      (minAbsD === 0 && maxAbsD === 1
        ? true
        : Math.abs(r.delta) >= minAbsD && Math.abs(r.delta) <= maxAbsD)
  );
  // Fallback to strike window without delta filter if delta filter pruned too aggressively
  const strikeOnlyRows = input.rows.filter((r) => Math.abs(r.strike - gcPrice) <= windowDollars);
  const activeRows =
    inWindowRows.length >= 4
      ? inWindowRows
      : strikeOnlyRows.length >= 4
      ? strikeOnlyRows
      : input.rows;

  // Aggregate Gamma x OI & Net Signed GEX ($M per 1% move) per strike
  const strikeMap = new Map<
    number,
    {
      callOi: number;
      putOi: number;
      callVol: number;
      putVol: number;
      callGex: number;
      putGex: number;
    }
  >();

  let totalCallOi = 0;
  let totalPutOi = 0;
  let totalCallVol = 0;
  let totalPutVol = 0;

  for (const r of activeRows) {
    const entry = strikeMap.get(r.strike) || {
      callOi: 0,
      putOi: 0,
      callVol: 0,
      putVol: 0,
      callGex: 0,
      putGex: 0,
    };
    const gex = Math.max(0, r.gamma) * Math.max(0, r.openInterest);
    if (r.type === 'CALL') {
      entry.callOi += r.openInterest;
      entry.callVol += r.volume ?? 0;
      entry.callGex += gex;
      totalCallOi += r.openInterest;
      totalCallVol += r.volume ?? 0;
    } else {
      entry.putOi += r.openInterest;
      entry.putVol += r.volume ?? 0;
      entry.putGex += gex;
      totalPutOi += r.openInterest;
      totalPutVol += r.volume ?? 0;
    }
    strikeMap.set(r.strike, entry);
  }

  // Dollar GEX per 1% futures move ($M): (CallGamma*CallOI - PutGamma*PutOI) * 100 oz * F * (0.01 * F) / 1e6
  const gexDollarFactor = (COMEX_GC_CONTRACT_MULTIPLIER * gcPrice * gcPrice * 0.01) / 1_000_000;

  const allLevels: GoldGammaLevel[] = Array.from(strikeMap.entries())
    .map(([gcStrike, d]) => {
      const spotStrike = Number((gcStrike - basis).toFixed(2));
      const totalOi = d.callOi + d.putOi;
      const totalGammaOi = Number((d.callGex + d.putGex).toFixed(4));
      const netGexM = Number(((d.callGex - d.putGex) * gexDollarFactor).toFixed(3));
      let dominantSide: GoldGammaLevel['dominantSide'] = 'BALANCED';
      if (d.callOi > d.putOi * 1.25) dominantSide = 'CALL_HEAVY';
      else if (d.putOi > d.callOi * 1.25) dominantSide = 'PUT_HEAVY';
      return {
        rank: 0,
        gcStrike,
        spotStrike,
        distanceFromSpot: Number((spotStrike - xauSpotPrice).toFixed(2)),
        callOi: d.callOi,
        putOi: d.putOi,
        callVol: d.callVol,
        putVol: d.putVol,
        totalOi,
        callGex: Number(d.callGex.toFixed(4)),
        putGex: Number(d.putGex.toFixed(4)),
        totalGammaOi,
        netGexM,
        dominantSide,
      };
    })
    .sort((a, b) => a.gcStrike - b.gcStrike);

  const topLevels = [...allLevels]
    .sort((a, b) => b.totalGammaOi - a.totalGammaOi || b.totalOi - a.totalOi)
    .slice(0, 3)
    .map((lvl, idx) => ({ ...lvl, rank: idx + 1 }));

  // Net GEX totals, Call Wall, Put Wall & Zero-Gamma Flip
  const netGexTotalM = Number(allLevels.reduce((s, l) => s + l.netGexM, 0).toFixed(2));
  const grossGexTotalM = Number(allLevels.reduce((s, l) => s + l.totalGammaOi * gexDollarFactor, 0).toFixed(2));
  const dealerRegime: GoldOptionsStructure['dealerRegime'] =
    netGexTotalM > 1.5 ? 'LONG_GAMMA_PIN' : netGexTotalM < -1.5 ? 'SHORT_GAMMA_TREND' : 'NEUTRAL';

  const callWallLevel = allLevels.length > 0
    ? allLevels.reduce((best, cur) => (cur.callGex > best.callGex ? cur : best))
    : null;
  const putWallLevel = allLevels.length > 0
    ? allLevels.reduce((best, cur) => (cur.putGex > best.putGex ? cur : best))
    : null;

  // Cumulative Net GEX crossing zero => Zero-Gamma Flip level
  let zeroGammaFlipGc: number | null = null;
  let runningGex = 0;
  for (let i = 0; i < allLevels.length; i++) {
    const prevRunning = runningGex;
    runningGex += allLevels[i].netGexM;
    if (i > 0 && ((prevRunning < 0 && runningGex >= 0) || (prevRunning > 0 && runningGex <= 0))) {
      const prevK = allLevels[i - 1].gcStrike;
      const curK = allLevels[i].gcStrike;
      const denom = Math.abs(runningGex - prevRunning);
      const frac = denom > 0 ? Math.abs(prevRunning) / denom : 0.5;
      zeroGammaFlipGc = Number((prevK + (curK - prevK) * frac).toFixed(2));
      break;
    }
  }
  const zeroGammaFlipSpot = zeroGammaFlipGc !== null ? Number((zeroGammaFlipGc - basis).toFixed(2)) : null;

  const maxPainGc = computeMaxPainGc(allLevels);
  const maxPainSpot = maxPainGc !== null ? Number((maxPainGc - basis).toFixed(2)) : null;

  // ATM strike nearest GC price
  let atmStrikeGc: number | null = null;
  if (allLevels.length > 0) {
    atmStrikeGc = allLevels.reduce((best, cur) =>
      Math.abs(cur.gcStrike - gcPrice) < Math.abs(best.gcStrike - gcPrice) ? cur : best
    ).gcStrike;
  }
  const atmStrikeSpot = atmStrikeGc !== null ? Number((atmStrikeGc - basis).toFixed(2)) : null;

  const atmCall = atmStrikeGc !== null ? activeRows.find((r) => r.strike === atmStrikeGc && r.type === 'CALL') || null : null;
  const atmPut = atmStrikeGc !== null ? activeRows.find((r) => r.strike === atmStrikeGc && r.type === 'PUT') || null : null;

  const atmGammaVals = [atmCall?.gamma, atmPut?.gamma].filter((v): v is number => typeof v === 'number' && v > 0);
  const atmGamma = atmGammaVals.length > 0 ? Number((atmGammaVals.reduce((a, b) => a + b, 0) / atmGammaVals.length).toFixed(6)) : null;

  const atmVegaVals = [atmCall?.vega, atmPut?.vega].filter((v): v is number => typeof v === 'number' && v > 0);
  const atmVega = atmVegaVals.length > 0 ? Number((atmVegaVals.reduce((a, b) => a + b, 0) / atmVegaVals.length).toFixed(4)) : null;

  const atmIvVals = [atmCall?.iv, atmPut?.iv].filter((v): v is number => typeof v === 'number' && v > 0);
  const atmIv = atmIvVals.length > 0 ? Number((atmIvVals.reduce((a, b) => a + b, 0) / atmIvVals.length).toFixed(2)) : null;

  // Expected Move (ATM Straddle when real Barchart call/put prices exist, else IV√T)
  const midOf = (r: GoldOptionRow | null): number | null => {
    if (!r) return null;
    if (r.bid !== undefined && r.ask !== undefined && r.bid > 0 && r.ask >= r.bid) {
      return (r.bid + r.ask) / 2;
    }
    if (r.lastPrice !== undefined && r.lastPrice > 0) return r.lastPrice;
    return null;
  };
  let expectedMoveDollars: number | null = null;
  let expectedMoveSource: GoldOptionsStructure['expectedMoveSource'] = 'NONE';
  const callMid = midOf(atmCall);
  const putMid = midOf(atmPut);
  // Only trust direct straddle sum when prices are GC-scale (not GLD 1/10th proxy quotes)
  if (input.source === 'BARCHART_PASTE' && callMid !== null && putMid !== null) {
    expectedMoveDollars = Number(((callMid + putMid) * 0.85).toFixed(2));
    expectedMoveSource = 'ATM_STRADDLE';
  } else if (atmIv !== null && atmIv > 0) {
    expectedMoveDollars = Number((gcPrice * (atmIv / 100) * Math.sqrt(dteDays / 365)).toFixed(2));
    expectedMoveSource = 'IV_SQRT_T';
  } else if (input.gvzCurrent !== null && input.gvzCurrent > 0) {
    expectedMoveDollars = Number((gcPrice * (input.gvzCurrent / 100) * Math.sqrt(dteDays / 365)).toFixed(2));
    expectedMoveSource = 'GVZ_SQRT_T';
  }

  const dailyVolPct = input.gvzCurrent ?? atmIv;
  const expectedMove1dDollars =
    dailyVolPct !== null && dailyVolPct > 0
      ? Number((gcPrice * (dailyVolPct / 100) / Math.sqrt(252)).toFixed(2))
      : null;

  const structure: GoldOptionsStructure = {
    netGexTotalM,
    grossGexTotalM,
    dealerRegime,
    zeroGammaFlipGc,
    zeroGammaFlipSpot,
    callWallGc: callWallLevel?.gcStrike ?? null,
    callWallSpot: callWallLevel?.spotStrike ?? null,
    putWallGc: putWallLevel?.gcStrike ?? null,
    putWallSpot: putWallLevel?.spotStrike ?? null,
    maxPainGc,
    maxPainSpot,
    putCallOiRatio: totalCallOi > 0 ? Number((totalPutOi / totalCallOi).toFixed(2)) : null,
    putCallVolRatio: totalCallVol > 0 ? Number((totalPutVol / totalCallVol).toFixed(2)) : null,
    totalCallOi,
    totalPutOi,
    totalCallVol,
    totalPutVol,
    expectedMoveDollars,
    expectedMovePct: expectedMoveDollars !== null ? Number(((expectedMoveDollars / xauSpotPrice) * 100).toFixed(2)) : null,
    expectedMoveSource,
    expectedMove1dDollars,
    emUpperSpot: expectedMoveDollars !== null ? Number((xauSpotPrice + expectedMoveDollars).toFixed(2)) : null,
    emLowerSpot: expectedMoveDollars !== null ? Number((xauSpotPrice - expectedMoveDollars).toFixed(2)) : null,
    em1dUpperSpot: expectedMove1dDollars !== null ? Number((xauSpotPrice + expectedMove1dDollars).toFixed(2)) : null,
    em1dLowerSpot: expectedMove1dDollars !== null ? Number((xauSpotPrice - expectedMove1dDollars).toFixed(2)) : null,
  };

  // Check 1: Gamma vs recent saved range
  const prevGammas = history.map((s) => s.atmGamma).filter((v): v is number => typeof v === 'number' && v > 0);
  let gammaRegime: GoldOptionsAnalysis['checks']['gamma']['regime'] = 'NO_BASELINE';
  if (atmGamma !== null && prevGammas.length >= 2) {
    const minG = Math.min(...prevGammas);
    const maxG = Math.max(...prevGammas);
    const span = maxG - minG;
    if (span > 0) {
      if (atmGamma >= minG + span * 0.7) gammaRegime = 'HIGH';
      else if (atmGamma <= minG + span * 0.3) gammaRegime = 'LOW';
      else gammaRegime = 'NORMAL';
    } else {
      gammaRegime = 'NORMAL';
    }
  }

  // Check 2: GVZ / ATM IV 1-Year Percentile
  const gvzValues = input.gvzYearHistory.map((p) => p.value).filter((v) => v > 0);
  const useGvz = typeof input.gvzCurrent === 'number' && input.gvzCurrent > 0 && gvzValues.length >= 20;
  const ivCurrent = useGvz ? Number((input.gvzCurrent as number).toFixed(2)) : atmIv;
  const ivPct = useGvz && ivCurrent !== null ? computePercentileRank(ivCurrent, gvzValues) : null;
  const yearLow = useGvz ? Number(Math.min(...gvzValues).toFixed(2)) : null;
  const yearHigh = useGvz ? Number(Math.max(...gvzValues).toFixed(2)) : null;
  let ivRegime: GoldOptionsAnalysis['checks']['iv']['regime'] = 'UNKNOWN';
  if (ivPct !== null) {
    if (ivPct <= 30) ivRegime = 'LOW';
    else if (ivPct >= 70) ivRegime = 'HIGH';
    else ivRegime = 'NORMAL';
  }

  // Check 3: Vega vs recent saved range
  const prevVegas = history.map((s) => s.atmVega).filter((v): v is number => typeof v === 'number' && v > 0);
  let vegaRegime: GoldOptionsAnalysis['checks']['vega']['regime'] = 'NO_BASELINE';
  if (atmVega !== null && prevVegas.length >= 2) {
    const minV = Math.min(...prevVegas);
    const maxV = Math.max(...prevVegas);
    const span = maxV - minV;
    if (span > 0) {
      if (atmVega >= minV + span * 0.7) vegaRegime = 'HIGH';
      else if (atmVega <= minV + span * 0.3) vegaRegime = 'LOW';
      else vegaRegime = 'NORMAL';
    } else {
      vegaRegime = 'NORMAL';
    }
  }

  // Check 4: Linearly interpolated 25-Delta IV Skew (RR25)
  const call25 = interpolateIvAtDelta(input.rows, 'CALL', 0.25);
  const put25 = interpolateIvAtDelta(input.rows, 'PUT', -0.25);
  const skewValue = call25 && put25 ? Number((call25.iv - put25.iv).toFixed(2)) : null;
  const yesterdaySkew = yesterday && typeof yesterday.skew25Delta === 'number' ? yesterday.skew25Delta : null;
  const skewChange = skewValue !== null && yesterdaySkew !== null ? Number((skewValue - yesterdaySkew).toFixed(2)) : null;
  const skewBias: GoldOptionsBias =
    skewValue === null ? 'NEUTRAL' : skewValue >= 0.4 ? 'BULLISH' : skewValue <= -0.4 ? 'BEARISH' : 'NEUTRAL';

  // Check 5: Delta (> +0.50 buy, < -0.50 sell) & Theta sanity
  const validCalls = input.rows
    .filter((r) => r.type === 'CALL' && r.delta > 0.5)
    .sort((a, b) => Math.abs(a.delta - 0.58) - Math.abs(b.delta - 0.58));
  const validPuts = input.rows
    .filter((r) => r.type === 'PUT' && r.delta < -0.5)
    .sort((a, b) => Math.abs(a.delta + 0.58) - Math.abs(b.delta + 0.58));
  const bestCall = validCalls[0] || null;
  const bestPut = validPuts[0] || null;

  const atmCallTheta = atmCall ? atmCall.theta : null;
  const atmPutTheta = atmPut ? atmPut.theta : null;
  const isSaneNegative =
    (atmCallTheta === null || atmCallTheta <= 0) &&
    (atmPutTheta === null || atmPutTheta <= 0);

  // Nearest Top-3 Gamma x OI level to live spot XAU/USD
  const nearestLevel =
    topLevels.length > 0
      ? topLevels.reduce((best, cur) =>
          Math.abs(cur.distanceFromSpot) < Math.abs(best.distanceFromSpot) ? cur : best
        )
      : null;
  const triggerDistanceSpot = nearestLevel ? Number(Math.abs(nearestLevel.distanceFromSpot).toFixed(2)) : null;
  const nearKeyLevel = triggerDistanceSpot !== null && triggerDistanceSpot <= 12;

  // Verdict Engine: REVERSAL vs BREAKOUT vs NO_TRADE
  const reasons: string[] = [];
  let verdict: GoldOptionsVerdict = 'NO_TRADE';
  let bias: GoldOptionsBias = skewBias;
  let confidence = 45;

  if (input.isNewsWindow) {
    verdict = 'NO_TRADE';
    confidence = 30;
    reasons.push(`US high-impact release window active${input.newsTitle ? ` (${input.newsTitle})` : ''}. Wait and recheck GC Gamma/IV after release.`);
  } else if (topLevels.length === 0) {
    verdict = 'NO_TRADE';
    confidence = 20;
    reasons.push('Insufficient option strikes with Gamma & Open Interest to plot key XAU/USD levels.');
  } else if (nearKeyLevel && nearestLevel) {
    if (ivRegime === 'HIGH' || gammaRegime === 'HIGH') {
      verdict = 'REVERSAL';
      confidence = ivRegime === 'HIGH' && gammaRegime === 'HIGH' ? 80 : 68;
      if (nearestLevel.dominantSide === 'CALL_HEAVY' && nearestLevel.spotStrike >= xauSpotPrice) {
        bias = 'BEARISH';
        reasons.push(`Spot within $${triggerDistanceSpot?.toFixed(2)} of Call-heavy Gamma wall ($${nearestLevel.spotStrike.toFixed(2)} XAUUSD).`);
      } else if (nearestLevel.dominantSide === 'PUT_HEAVY' && nearestLevel.spotStrike <= xauSpotPrice) {
        bias = 'BULLISH';
        reasons.push(`Spot within $${triggerDistanceSpot?.toFixed(2)} of Put-heavy Gamma floor ($${nearestLevel.spotStrike.toFixed(2)} XAUUSD).`);
      }
      if (ivRegime === 'HIGH') reasons.push(`GVZ is HIGH (${ivPct?.toFixed(0)}th percentile of past year) — favors mean-reversion / reversal triggers.`);
      if (gammaRegime === 'HIGH') reasons.push('ATM Gamma sits near the top of your saved history range.');
    } else if (ivRegime === 'LOW' && skewBias !== 'NEUTRAL') {
      verdict = 'BREAKOUT';
      confidence = 74;
      bias = skewBias;
      reasons.push(`GVZ is LOW (${ivPct?.toFixed(0)}th percentile of past year) — cheap volatility favors breakout expansion.`);
      reasons.push(`Interpolated 25Δ IV Skew (${skewValue! >= 0 ? '+' : ''}${skewValue!.toFixed(2)}%) aligns with ${skewBias} breakout through $${nearestLevel.spotStrike.toFixed(2)}.`);
    } else if (skewBias !== 'NEUTRAL') {
      verdict = 'REVERSAL';
      confidence = 60;
      reasons.push(`Price is testing Gamma×OI level $${nearestLevel.spotStrike.toFixed(2)} XAUUSD ($${triggerDistanceSpot?.toFixed(2)} away).`);
      reasons.push(`Watch entry trigger there; 25Δ skew leans ${skewBias} (${skewValue! >= 0 ? '+' : ''}${skewValue!.toFixed(2)}%).`);
    } else {
      verdict = 'NO_TRADE';
      confidence = 50;
      reasons.push(`Spot is near $${nearestLevel.spotStrike.toFixed(2)} XAUUSD, but GVZ is neutral and 25Δ skew is flat.`);
    }
  } else if (ivRegime === 'LOW' && skewBias !== 'NEUTRAL') {
    verdict = 'BREAKOUT';
    confidence = 58;
    bias = skewBias;
    reasons.push(`GVZ is LOW (${ivPct?.toFixed(0)}th percentile) with ${skewBias} 25Δ skew (${skewValue! >= 0 ? '+' : ''}${skewValue!.toFixed(2)}%).`);
    if (nearestLevel) {
      reasons.push(`Nearest key breakout magnet: $${nearestLevel.spotStrike.toFixed(2)} XAUUSD (${nearestLevel.distanceFromSpot >= 0 ? '+' : ''}$${nearestLevel.distanceFromSpot.toFixed(2)} from spot).`);
    }
  } else {
    verdict = 'NO_TRADE';
    confidence = 48;
    if (nearestLevel) {
      reasons.push(`Spot is $${triggerDistanceSpot?.toFixed(2)} away from nearest Gamma×OI level ($${nearestLevel.spotStrike.toFixed(2)} XAUUSD). Wait for price to reach a marked level.`);
    }
    if (skewValue !== null) {
      reasons.push(`25Δ Skew is ${skewValue >= 0 ? '+' : ''}${skewValue.toFixed(2)}% (${skewBias === 'BULLISH' ? 'favors buys' : skewBias === 'BEARISH' ? 'favors sells' : 'neutral'}).`);
    }
  }

  return {
    pricingModel: 'BLACK_76_FUTURES',
    source: input.source,
    expiryMode: input.expiryMode,
    expiryLabel: input.expiryLabel,
    dteDays,
    strikeWindowDollars: windowDollars,
    gcPrice,
    xauSpotPrice,
    basis,
    strikesScanned: input.rows.length,
    strikesInWindow: activeRows.length,
    topLevels,
    windowLevels: allLevels,
    atmStrikeGc,
    atmStrikeSpot,
    structure,
    checks: {
      gamma: {
        atmGamma,
        recentMin: prevGammas.length > 0 ? Math.min(...prevGammas) : null,
        recentMax: prevGammas.length > 0 ? Math.max(...prevGammas) : null,
        regime: gammaRegime,
        summary:
          topLevels.length > 0
            ? `Top XAUUSD levels: ${topLevels.map((l) => `$${l.spotStrike.toFixed(1)}`).join(', ')}`
            : 'No Gamma × OI strikes found yet.',
      },
      iv: {
        benchmark: useGvz ? 'GVZ' : 'ATM_IV',
        current: ivCurrent,
        percentile1Y: ivPct,
        regime: ivRegime,
        yearLow,
        yearHigh,
        summary:
          useGvz && ivPct !== null
            ? `GVZ ${ivCurrent?.toFixed(2)} sits at the ${ivPct.toFixed(0)}th percentile of past year (${yearLow}–${yearHigh}).`
            : atmIv !== null
            ? `ATM IV is ${atmIv.toFixed(2)}% (save daily readings or load GVZ for 1Y percentile).`
            : 'Waiting for GVZ / ATM IV reading.',
      },
      vega: {
        atmVega,
        recentMin: prevVegas.length > 0 ? Math.min(...prevVegas) : null,
        recentMax: prevVegas.length > 0 ? Math.max(...prevVegas) : null,
        regime: vegaRegime,
        summary:
          atmVega !== null
            ? prevVegas.length >= 2
              ? `ATM Vega ${atmVega.toFixed(4)} (${vegaRegime} vs range ${Math.min(...prevVegas).toFixed(4)}–${Math.max(...prevVegas).toFixed(4)}). Rule-to-test.`
              : `ATM Vega ${atmVega.toFixed(4)} — save 2+ days to build range (auto-graded below).`
            : 'ATM Vega unavailable.',
      },
      skew: {
        call25Iv: call25?.iv ?? null,
        call25Delta: call25?.delta ?? null,
        call25StrikeGc: call25?.strikeGc ?? null,
        call25Interpolated: call25?.interpolated ?? false,
        put25Iv: put25?.iv ?? null,
        put25Delta: put25?.delta ?? null,
        put25StrikeGc: put25?.strikeGc ?? null,
        put25Interpolated: put25?.interpolated ?? false,
        skewValue,
        yesterdaySkew,
        changeVsYesterday: skewChange,
        bias: skewBias,
        summary:
          skewValue !== null
            ? `25Δ Skew: ${skewValue >= 0 ? '+' : ''}${skewValue.toFixed(2)}% (${call25?.interpolated && put25?.interpolated ? 'interpolated' : 'nearest'}) · ${skewBias}`
            : 'Need both ~+0.25Δ Call and ~-0.25Δ Put IV to compute skew.',
      },
      delta: {
        bestCall,
        bestPut,
        summary: `Buy > +0.50Δ: ${bestCall ? `${bestCall.strike}C (Δ+${bestCall.delta.toFixed(2)})` : 'none'} · Sell < -0.50Δ: ${bestPut ? `${bestPut.strike}P (Δ${bestPut.delta.toFixed(2)})` : 'none'}`,
      },
      theta: {
        atmCallTheta,
        atmPutTheta,
        isSaneNegative,
        summary: isSaneNegative
          ? `Black-76 decay OK (C ${atmCallTheta?.toFixed(3) ?? 'n/a'} / P ${atmPutTheta?.toFixed(3) ?? 'n/a'} per day).`
          : 'Warning: positive Theta detected in pasted table — verify sign convention.',
      },
    },
    verdict,
    bias,
    confidence,
    nearestLevel,
    triggerDistanceSpot,
    reasons,
    caveats: [
      'Gold moves hard on US data releases (CPI, NFP, FOMC). Recheck Gamma and IV after the release.',
      'Net GEX assumes standard dealer positioning (long calls / short puts); true dealer sign is unobserved — verify against your graded history.',
      input.source === 'BARCHART_PASTE'
        ? 'Barchart options data is generally end-of-day, so treat these as next-session levels, not live ticks.'
        : 'Live auto-loaded chain uses GLD options scaled to GC/XAUUSD with Black-76 Greeks. Paste or upload Barchart GC CSV for exact COMEX strikes.',
    ],
    rawRowsForExport: activeRows.slice(0, 80),
  };
}

/**
 * Generates copyable TradingView Pine Script v5 with Gamma×OI, Call/Put Walls,
 * Zero-Gamma Flip, Expected Move bands, and compact status HUD.
 */
export function generateGoldOptionsPineScript(analysis: GoldOptionsAnalysis): string {
  const l1 = analysis.topLevels[0]?.spotStrike ?? analysis.xauSpotPrice;
  const l2 = analysis.topLevels[1]?.spotStrike ?? analysis.xauSpotPrice + 10;
  const l3 = analysis.topLevels[2]?.spotStrike ?? analysis.xauSpotPrice - 10;
  const callWall = analysis.structure.callWallSpot ?? l2;
  const putWall = analysis.structure.putWallSpot ?? l3;
  const flip = analysis.structure.zeroGammaFlipSpot ?? analysis.xauSpotPrice;
  const em1d = analysis.structure.expectedMove1dDollars ?? 0;
  const gvzStr =
    analysis.checks.iv.current !== null
      ? `${analysis.checks.iv.current.toFixed(2)} (${analysis.checks.iv.percentile1Y?.toFixed(0) ?? '--'}%ile)`
      : 'n/a';
  const skewStr =
    analysis.checks.skew.skewValue !== null
      ? `${analysis.checks.skew.skewValue >= 0 ? '+' : ''}${analysis.checks.skew.skewValue.toFixed(2)}%`
      : 'n/a';

  return `//@version=5
indicator("COMEX GC Gamma×OI + Walls → XAUUSD", overlay=true, max_labels_count=20)

// Auto-generated (${analysis.pricingModel} | ${analysis.source}) | Basis = GC (${analysis.gcPrice.toFixed(2)}) - XAUUSD (${analysis.xauSpotPrice.toFixed(2)}) = ${analysis.basis >= 0 ? '+' : ''}${analysis.basis.toFixed(2)}
gcBasis     = input.float(${analysis.basis.toFixed(2)}, "Basis (GC - XAUUSD)", step=0.1)
rawGcLevel1 = input.float(${(analysis.topLevels[0]?.gcStrike ?? l1 + analysis.basis).toFixed(2)}, "GC #1 Gamma×OI")
rawGcLevel2 = input.float(${(analysis.topLevels[1]?.gcStrike ?? l2 + analysis.basis).toFixed(2)}, "GC #2 Gamma×OI")
rawGcLevel3 = input.float(${(analysis.topLevels[2]?.gcStrike ?? l3 + analysis.basis).toFixed(2)}, "GC #3 Gamma×OI")
rawCallWall = input.float(${(analysis.structure.callWallGc ?? callWall + analysis.basis).toFixed(2)}, "GC Call Wall")
rawPutWall  = input.float(${(analysis.structure.putWallGc ?? putWall + analysis.basis).toFixed(2)}, "GC Put Wall")
rawFlip     = input.float(${(analysis.structure.zeroGammaFlipGc ?? flip + analysis.basis).toFixed(2)}, "GC Zero-Gamma Flip")
em1d        = input.float(${em1d.toFixed(2)}, "1D Expected Move ($)")
spotAnchor  = input.float(${analysis.xauSpotPrice.toFixed(2)}, "Anchor XAUUSD Spot")

spotLvl1    = rawGcLevel1 - gcBasis
spotLvl2    = rawGcLevel2 - gcBasis
spotLvl3    = rawGcLevel3 - gcBasis
spotCallW   = rawCallWall - gcBasis
spotPutW    = rawPutWall  - gcBasis
spotFlip    = rawFlip     - gcBasis

plot(spotLvl1,  "Gamma×OI #1", color=color.new(#00e5ff, 0),  linewidth=2)
plot(spotLvl2,  "Gamma×OI #2", color=color.new(#fbbf24, 15), linewidth=2)
plot(spotLvl3,  "Gamma×OI #3", color=color.new(#c084fc, 15), linewidth=2)
plot(spotCallW, "Call Wall",   color=color.new(#10b981, 20), linewidth=1, style=plot.style_stepline)
plot(spotPutW,  "Put Wall",    color=color.new(#f43f5e, 20), linewidth=1, style=plot.style_stepline)
plot(spotFlip,  "Gamma Flip",  color=color.new(#94a3b8, 30), linewidth=1, style=plot.style_circles)
plot(em1d > 0 ? spotAnchor + em1d : na, "1D EM Upper", color=color.new(#38bdf8, 55), linewidth=1)
plot(em1d > 0 ? spotAnchor - em1d : na, "1D EM Lower", color=color.new(#38bdf8, 55), linewidth=1)

touchTol = input.float(2.0, "Touch Tolerance ($)", step=0.5)
touched = math.abs(close - spotLvl1) <= touchTol or math.abs(close - spotLvl2) <= touchTol or math.abs(close - spotLvl3) <= touchTol
alertcondition(touched, "XAUUSD GC Level Touch", "Spot Gold touched a basis-adjusted GC Gamma×OI level.")

var table hud = table.new(position.top_right, 2, 6, bgcolor=color.new(#041124, 15), border_width=1, border_color=color.new(#00e5ff, 50))
if barstate.islast
    table.cell(hud, 0, 0, "Verdict",    text_color=color.silver, text_size=size.small)
    table.cell(hud, 1, 0, "${analysis.verdict} (${analysis.bias})", text_color=${analysis.verdict === 'REVERSAL' ? 'color.amber' : analysis.verdict === 'BREAKOUT' ? 'color.lime' : 'color.silver'}, text_size=size.small)
    table.cell(hud, 0, 1, "Basis",      text_color=color.silver, text_size=size.small)
    table.cell(hud, 1, 1, str.tostring(gcBasis, "#.##"), text_color=color.white, text_size=size.small)
    table.cell(hud, 0, 2, "${analysis.checks.iv.benchmark}", text_color=color.silver, text_size=size.small)
    table.cell(hud, 1, 2, "${gvzStr}",  text_color=color.aqua,   text_size=size.small)
    table.cell(hud, 0, 3, "25Δ Skew",   text_color=color.silver, text_size=size.small)
    table.cell(hud, 1, 3, "${skewStr}", text_color=color.white,  text_size=size.small)
    table.cell(hud, 0, 4, "Net GEX",    text_color=color.silver, text_size=size.small)
    table.cell(hud, 1, 4, "${analysis.structure.netGexTotalM >= 0 ? '+' : ''}${analysis.structure.netGexTotalM.toFixed(2)}M", text_color=${analysis.structure.netGexTotalM >= 0 ? 'color.lime' : 'color.red'}, text_size=size.small)
    table.cell(hud, 0, 5, "Max Pain",   text_color=color.silver, text_size=size.small)
    table.cell(hud, 1, 5, "${analysis.structure.maxPainSpot?.toFixed(2) ?? 'n/a'}", text_color=color.yellow, text_size=size.small)
`;
}

/**
 * Generates a standalone Python 3 Black-76 analyzer embedded with the ACTUAL loaded chain rows
 * (no placeholder IV/Delta/Gamma values).
 */
export function generateGoldOptionsPythonScript(analysis: GoldOptionsAnalysis): string {
  const realCsvLines = analysis.rawRowsForExport.map((r) =>
    `${r.strike.toFixed(2)},${r.type === 'CALL' ? 'Call' : 'Put'},${r.iv.toFixed(2)},${r.delta.toFixed(4)},${r.gamma.toFixed(6)},${r.theta.toFixed(4)},${r.vega.toFixed(4)},${r.openInterest},${r.volume ?? 0}`
  );

  return `#!/usr/bin/env python3
"""
COMEX Gold (GC) Black-76 Options & Net GEX Analyzer -> XAUUSD Spot Levels
Embedded CSV contains your ACTUAL analyzed rows (${realCsvLines.length} contracts).
Run: python3 gc_options_analyzer.py
"""
import csv
import io
import math
from collections import defaultdict

GC_PRICE = ${analysis.gcPrice.toFixed(2)}
XAUUSD_SPOT = ${analysis.xauSpotPrice.toFixed(2)}
DTE_DAYS = ${analysis.dteDays}
GVZ_PERCENTILE_1Y = ${analysis.checks.iv.percentile1Y !== null ? analysis.checks.iv.percentile1Y.toFixed(1) : '50.0'}
STRIKE_WINDOW = ${analysis.strikeWindowDollars}
YESTERDAY_SKEW = ${analysis.checks.skew.skewValue !== null ? analysis.checks.skew.skewValue.toFixed(2) : 'None'}
MULTIPLIER = 100  # COMEX GC = 100 troy oz

BARCHART_CSV = """Strike,Type,IV,Delta,Gamma,Theta,Vega,Open Int,Volume
${realCsvLines.join('\n')}
"""

def num(s):
    if s is None: return 0.0
    t = str(s).strip().replace(",", "").replace("$", "").replace("%", "").replace("C", "").replace("P", "")
    return float(t) if t not in ("", "-", "--", "N/A") else 0.0

def interp_iv(rows, opt_type, target_delta):
    cands = sorted([r for r in rows if r["type"] == opt_type and r["iv"] > 0], key=lambda r: r["delta"])
    if not cands: return None
    for i in range(len(cands) - 1):
        lo, hi = cands[i], cands[i + 1]
        if lo["delta"] <= target_delta <= hi["delta"]:
            span = hi["delta"] - lo["delta"]
            w = (target_delta - lo["delta"]) / span if span > 1e-4 else 0.0
            return round(lo["iv"] + (hi["iv"] - lo["iv"]) * w, 2)
    return min(cands, key=lambda r: abs(r["delta"] - target_delta))["iv"]

def main():
    basis = GC_PRICE - XAUUSD_SPOT
    reader = csv.DictReader(io.StringIO(BARCHART_CSV.strip()))
    rows = []
    for r in reader:
        strike = num(r.get("Strike"))
        if abs(strike - GC_PRICE) > STRIKE_WINDOW:
            continue
        opt_type = "CALL" if (r.get("Type") or "").upper().startswith("C") else "PUT"
        iv = num(r.get("IV"))
        if 0 < iv < 1.5: iv *= 100
        rows.append({
            "strike": strike, "type": opt_type, "iv": iv,
            "delta": num(r.get("Delta")), "gamma": num(r.get("Gamma")),
            "theta": num(r.get("Theta")), "vega": num(r.get("Vega")),
            "oi": int(num(r.get("Open Int") or r.get("OI"))),
            "vol": int(num(r.get("Volume") or 0)),
        })

    factor = (MULTIPLIER * GC_PRICE * GC_PRICE * 0.01) / 1e6
    gross = defaultdict(float)
    net = defaultdict(float)
    oi_by_k = defaultdict(lambda: [0, 0])
    for r in rows:
        g = max(0.0, r["gamma"]) * max(0, r["oi"])
        gross[r["strike"]] += g
        net[r["strike"]] += (g if r["type"] == "CALL" else -g) * factor
        oi_by_k[r["strike"]][0 if r["type"] == "CALL" else 1] += r["oi"]

    strikes = sorted(oi_by_k.keys())
    top3 = sorted(gross.items(), key=lambda kv: kv[1], reverse=True)[:3]

    # Zero-Gamma Flip
    run, flip = 0.0, None
    for i, k in enumerate(strikes):
        prev = run
        run += net[k]
        if i > 0 and ((prev < 0 <= run) or (prev > 0 >= run)):
            denom = abs(run - prev)
            flip = strikes[i - 1] + (k - strikes[i - 1]) * (abs(prev) / denom if denom > 0 else 0.5)
            break

    # Max Pain
    max_pain = min(strikes, key=lambda c: sum(
        (max(0, c - k) * oi_by_k[k][0]) + (max(0, k - c) * oi_by_k[k][1]) for k in strikes
    )) if strikes else None

    c25_iv = interp_iv(rows, "CALL", 0.25)
    p25_iv = interp_iv(rows, "PUT", -0.25)
    skew = round(c25_iv - p25_iv, 2) if (c25_iv is not None and p25_iv is not None) else None

    print(f"GC: {GC_PRICE:.2f} | XAUUSD: {XAUUSD_SPOT:.2f} | Basis: {basis:+.2f} | DTE: {DTE_DAYS}d")
    print(f"GVZ 1Y Percentile: {GVZ_PERCENTILE_1Y:.1f}% | Net GEX: {sum(net.values()):+.2f}M / 1% move")
    if flip is not None: print(f"Zero-Gamma Flip: GC {flip:.2f} -> XAUUSD {flip - basis:.2f}")
    if max_pain is not None: print(f"Max Pain:        GC {max_pain:.2f} -> XAUUSD {max_pain - basis:.2f}")
    if skew is not None:
        print(f"25Δ Skew (interp): {skew:+.2f}% (Call {c25_iv:.2f}% - Put {p25_iv:.2f}%)")

    print("\\nTop 3 Gamma×OI Levels (GC -> XAUUSD Spot):")
    for rank, (gc_k, gex) in enumerate(top3, 1):
        print(f"  #{rank}: GC {gc_k:.2f} -> XAUUSD {gc_k - basis:.2f}  (G×OI={gex:.4f}, Net={net[gc_k]:+.2f}M)")

if __name__ == "__main__":
    main()
`;
}

export const SAMPLE_BARCHART_GC_TABLE = `Strike,Type,IV,Delta,Gamma,Theta,Vega,Open Int,Volume
3630.00,Call,25.40%,0.76,0.0031,-0.39,0.92,412,84
3630.00,Put,24.10%,-0.24,0.0032,-0.36,0.91,1850,420
3640.00,Call,24.85%,0.70,0.0036,-0.41,1.06,620,130
3640.00,Put,23.95%,-0.30,0.0037,-0.38,1.05,2140,510
3650.00,Call,24.20%,0.63,0.0041,-0.43,1.21,1180,290
3650.00,Put,23.50%,-0.37,0.0042,-0.40,1.19,3420,980
3660.00,Call,23.75%,0.56,0.0046,-0.45,1.34,1540,410
3660.00,Put,23.10%,-0.44,0.0046,-0.42,1.32,2890,740
3670.00,Call,23.40%,0.50,0.0049,-0.46,1.40,2640,860
3670.00,Put,22.90%,-0.50,0.0049,-0.43,1.39,2910,890
3680.00,Call,23.60%,0.43,0.0047,-0.45,1.35,4180,1240
3680.00,Put,23.05%,-0.57,0.0046,-0.42,1.33,1760,410
3690.00,Call,24.15%,0.36,0.0043,-0.43,1.22,3520,910
3690.00,Put,23.55%,-0.64,0.0041,-0.39,1.19,980,220
3700.00,Call,24.90%,0.28,0.0038,-0.40,1.08,5890,1850
3700.00,Put,24.10%,-0.72,0.0035,-0.36,1.03,640,110
3710.00,Call,25.50%,0.23,0.0032,-0.37,0.92,2230,640
3710.00,Put,24.65%,-0.77,0.0030,-0.33,0.88,410,65
3720.00,Call,26.15%,0.18,0.0026,-0.33,0.77,1740,390
3720.00,Put,25.25%,-0.82,0.0024,-0.29,0.74,220,40`;
