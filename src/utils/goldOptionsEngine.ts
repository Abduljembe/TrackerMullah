/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * COMEX Gold Futures (GC) Options, Greeks, Basis Conversion & Signal Engine
 *
 * Converts COMEX GC option strikes to Spot XAU/USD using live basis (GC - XAUUSD),
 * parses pasted Barchart Options / Volatility & Greeks tables, computes:
 *   1. Gamma x Open Interest key levels (top 3 within ±$50 of GC)
 *   2. GVZ / ATM IV 1-year percentile regime
 *   3. ATM Vega vs recent saved range (rule-to-test flag)
 *   4. 25-Delta IV Skew (Call +0.25Δ IV - Put -0.25Δ IV) vs yesterday
 *   5. Directional Delta (> +0.50 / < -0.50) & Theta sanity check
 * and outputs REVERSAL, BREAKOUT, or NO_TRADE plus Pine Script v5 & Python 3 tools.
 */

export type GoldOptionType = 'CALL' | 'PUT';
export type GoldExpiryMode = 'WEEKLY' | 'MONTHLY';
export type GoldOptionsVerdict = 'REVERSAL' | 'BREAKOUT' | 'NO_TRADE';
export type GoldOptionsBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';
export type GoldOptionsDataSource = 'BARCHART_PASTE' | 'GLD_SCALED_PROXY';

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
  gvz: number | null;
  gvzPercentile1Y: number | null;
  atmIv: number | null;
  atmGamma: number | null;
  atmVega: number | null;
  skew25Delta: number | null;
  topLevelsSpot: number[];
  verdict: GoldOptionsVerdict;
  source: GoldOptionsDataSource;
}

export interface GoldGammaLevel {
  rank: number;
  gcStrike: number;
  spotStrike: number; // gcStrike - basis
  distanceFromSpot: number;
  callOi: number;
  putOi: number;
  totalOi: number;
  callGex: number; // callGamma * callOi
  putGex: number; // putGamma * putOi
  totalGammaOi: number; // sum(gamma * OI)
  dominantSide: 'CALL_HEAVY' | 'PUT_HEAVY' | 'BALANCED';
}

export interface GoldOptionsAnalysis {
  source: GoldOptionsDataSource;
  expiryMode: GoldExpiryMode;
  expiryLabel: string;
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
      put25Iv: number | null;
      put25Delta: number | null;
      put25StrikeGc: number | null;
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
 * Exact Black-Scholes Greeks for European option pricing approximation.
 * `ivDecimal` is annualized volatility as a decimal (e.g. 0.22 for 22%).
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
  const T = Math.max(1 / 365 / 24, input.timeYears); // minimum 1 hour to avoid division by zero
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
  // Vega per 1% volatility move
  const vega = (S * pdf * sqrtT) / 100;
  // Daily theta decay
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
  // If pasted as decimal like 0.245, convert to 24.5%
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
  // Safe CSV split preserving quoted numbers like "4,300.00"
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
 * Parses pasted Barchart GC Options or Volatility & Greeks tables.
 * Handles:
 *  - Header-mapped CSV / TSV / copied web tables
 *  - Section headers ("Calls" / "Puts")
 *  - Strike suffix style ("3,680.00C", "3680P")
 *  - Missing Greeks (auto-fills via Black-Scholes if spot & IV are provided)
 */
export function parseBarchartGoldTable(
  rawText: string,
  fallbackContext?: { gcPrice?: number; daysToExpiry?: number }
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
    return { rows: [], detectedFormat: 'Empty', skippedLines: 0, warnings: ['Paste a Barchart GC Options or Volatility & Greeks table first.'] };
  }

  // Track column indices when a header row is detected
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
    };
  };

  for (const line of lines) {
    const lowerLine = line.toLowerCase();
    // Section headings inside Barchart copy-paste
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
    } else {
      // Headerless heuristic fallback: Strike (optional C/P), Type, IV, Delta, Gamma, Theta, Vega, OI
      if (cells.length >= 6) {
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
    }

    if (strike === null || strike < 500 || strike > 20000) {
      skippedLines += 1;
      continue;
    }

    if (!type) {
      // Infer from delta sign if missing type column
      if (delta !== null && delta !== 0) {
        type = delta >= 0 ? 'CALL' : 'PUT';
      } else {
        skippedLines += 1;
        continue;
      }
    }

    // Fill missing Greeks via Black-Scholes if spot & IV exist
    const needBs = delta === null || gamma === null || vega === null || theta === null;
    if (needBs && fallbackContext?.gcPrice && fallbackContext.gcPrice > 0 && iv > 0) {
      const timeYears = Math.max(1, fallbackContext.daysToExpiry ?? 7) / 365;
      const bs = computeBlackScholesGreeks({
        spot: fallbackContext.gcPrice,
        strike,
        timeYears,
        ivDecimal: iv / 100,
        type,
      });
      if (delta === null) delta = bs.delta;
      if (gamma === null) gamma = bs.gamma;
      if (vega === null) vega = bs.vega;
      if (theta === null) theta = bs.theta;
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
    });
  }

  if (rows.length === 0) {
    warnings.push(
      'No valid gold option rows found. Expected GC strikes between $500 and $20,000 with columns like Strike, Type, IV, Delta, Gamma, Theta, Vega, Open Int.'
    );
  } else {
    const hasGamma = rows.some((r) => r.gamma > 0);
    const hasOi = rows.some((r) => r.openInterest > 0);
    if (!hasGamma) warnings.push('Gamma column missing or zero — provide GC spot price & IV to estimate via Black-Scholes.');
    if (!hasOi) warnings.push('Open Interest column missing or zero — Gamma × OI levels require open interest numbers.');
  }

  return { rows, detectedFormat, skippedLines, warnings };
}

export function computePercentileRank(current: number, series: number[]): number {
  const valid = series.filter((v) => Number.isFinite(v) && v > 0);
  if (valid.length === 0) return 50;
  const belowOrEq = valid.filter((v) => v <= current).length;
  return Number(((belowOrEq / valid.length) * 100).toFixed(1));
}

function findClosestDeltaOption(rows: GoldOptionRow[], type: GoldOptionType, targetDelta: number): GoldOptionRow | null {
  const candidates = rows.filter((r) => r.type === type && r.iv > 0 && Number.isFinite(r.delta));
  if (candidates.length === 0) return null;
  let best = candidates[0];
  let bestDist = Math.abs(best.delta - targetDelta);
  for (let i = 1; i < candidates.length; i++) {
    const d = Math.abs(candidates[i].delta - targetDelta);
    if (d < bestDist) {
      bestDist = d;
      best = candidates[i];
    }
  }
  return best;
}

/**
 * Full 5-check COMEX Gold Options analysis + Basis conversion + Verdict engine.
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
  strikeWindowDollars?: number;
  previousSnapshots?: GoldOptionsDailySnapshot[];
  isNewsWindow?: boolean;
  newsTitle?: string;
}): GoldOptionsAnalysis {
  const windowDollars = Math.max(10, Math.min(250, input.strikeWindowDollars ?? 50));
  const gcPrice = Number(input.gcPrice.toFixed(2));
  const xauSpotPrice = Number(input.xauSpotPrice.toFixed(2));
  const basis = Number((gcPrice - xauSpotPrice).toFixed(2));
  const history = input.previousSnapshots || [];
  const yesterday = history.length > 0 ? history[0] : null;

  const inWindowRows = input.rows.filter(
    (r) => Math.abs(r.strike - gcPrice) <= windowDollars
  );
  // Fallback to full chain if user pasted narrow window outside ±$50
  const activeRows = inWindowRows.length >= 4 ? inWindowRows : input.rows;

  // Aggregate Gamma x OI per strike
  const strikeMap = new Map<
    number,
    { callOi: number; putOi: number; callGex: number; putGex: number; callGamma: number; putGamma: number }
  >();
  for (const r of activeRows) {
    const entry = strikeMap.get(r.strike) || {
      callOi: 0,
      putOi: 0,
      callGex: 0,
      putGex: 0,
      callGamma: 0,
      putGamma: 0,
    };
    const gex = Math.max(0, r.gamma) * Math.max(0, r.openInterest);
    if (r.type === 'CALL') {
      entry.callOi += r.openInterest;
      entry.callGex += gex;
      entry.callGamma = Math.max(entry.callGamma, r.gamma);
    } else {
      entry.putOi += r.openInterest;
      entry.putGex += gex;
      entry.putGamma = Math.max(entry.putGamma, r.gamma);
    }
    strikeMap.set(r.strike, entry);
  }

  const allLevels: GoldGammaLevel[] = Array.from(strikeMap.entries())
    .map(([gcStrike, d]) => {
      const spotStrike = Number((gcStrike - basis).toFixed(2));
      const totalOi = d.callOi + d.putOi;
      const totalGammaOi = Number((d.callGex + d.putGex).toFixed(4));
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
        totalOi,
        callGex: Number(d.callGex.toFixed(4)),
        putGex: Number(d.putGex.toFixed(4)),
        totalGammaOi,
        dominantSide,
      };
    })
    .sort((a, b) => a.gcStrike - b.gcStrike);

  const topLevels = [...allLevels]
    .sort((a, b) => b.totalGammaOi - a.totalGammaOi || b.totalOi - a.totalOi)
    .slice(0, 3)
    .map((lvl, idx) => ({ ...lvl, rank: idx + 1 }));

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

  // Check 3: Vega vs recent saved range (speaker's rule — test it)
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

  // Check 4: 25-Delta IV Skew (Call +0.25Δ IV - Put -0.25Δ IV)
  const call25 = findClosestDeltaOption(input.rows, 'CALL', 0.25);
  const put25 = findClosestDeltaOption(input.rows, 'PUT', -0.25);
  const skewValue =
    call25 && put25 ? Number((call25.iv - put25.iv).toFixed(2)) : null;
  const yesterdaySkew = yesterday && typeof yesterday.skew25Delta === 'number' ? yesterday.skew25Delta : null;
  const skewChange =
    skewValue !== null && yesterdaySkew !== null ? Number((skewValue - yesterdaySkew).toFixed(2)) : null;
  const skewBias: GoldOptionsBias =
    skewValue === null
      ? 'NEUTRAL'
      : skewValue >= 0.4
      ? 'BULLISH'
      : skewValue <= -0.4
      ? 'BEARISH'
      : 'NEUTRAL';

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
      // Flip fade bias gently toward dominant strike positioning
      if (nearestLevel.dominantSide === 'CALL_HEAVY' && nearestLevel.spotStrike >= xauSpotPrice) {
        bias = 'BEARISH';
        reasons.push(`Spot within $${triggerDistanceSpot?.toFixed(2)} of Call-heavy Gamma wall ($${nearestLevel.spotStrike.toFixed(2)} XAUUSD).`);
      } else if (nearestLevel.dominantSide === 'PUT_HEAVY' && nearestLevel.spotStrike <= xauSpotPrice) {
        bias = 'BULLISH';
        reasons.push(`Spot within $${triggerDistanceSpot?.toFixed(2)} of Put-heavy Gamma floor ($${nearestLevel.spotStrike.toFixed(2)} XAUUSD).`);
      }
      if (ivRegime === 'HIGH') reasons.push(`GVZ is HIGH (${ivPct?.toFixed(0)}th percentile of past year) — favors mean-reversion / reversal triggers.`);
      if (gammaRegime === 'HIGH') reasons.push('ATM Gamma sits near the top of your recent saved range.');
    } else if (ivRegime === 'LOW' && skewBias !== 'NEUTRAL') {
      verdict = 'BREAKOUT';
      confidence = 74;
      bias = skewBias;
      reasons.push(`GVZ is LOW (${ivPct?.toFixed(0)}th percentile of past year) — cheap volatility favors breakout expansion.`);
      reasons.push(`25Δ IV Skew (${skewValue! >= 0 ? '+' : ''}${skewValue!.toFixed(2)}%) aligns with ${skewBias} breakout through $${nearestLevel.spotStrike.toFixed(2)}.`);
    } else if (skewBias !== 'NEUTRAL') {
      verdict = 'REVERSAL';
      confidence = 60;
      reasons.push(`Price is testing Gamma×OI level $${nearestLevel.spotStrike.toFixed(2)} XAUUSD (${triggerDistanceSpot?.toFixed(2)} away).`);
      reasons.push(`Watch entry trigger there; 25Δ skew currently leans ${skewBias} (${skewValue! >= 0 ? '+' : ''}${skewValue!.toFixed(2)}%).`);
    } else {
      verdict = 'NO_TRADE';
      confidence = 50;
      reasons.push(`Spot is near $${nearestLevel.spotStrike.toFixed(2)} XAUUSD, but GVZ is neutral and 25Δ skew is flat.`);
    }
  } else {
    if (ivRegime === 'LOW' && skewBias !== 'NEUTRAL') {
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
  }

  return {
    source: input.source,
    expiryMode: input.expiryMode,
    expiryLabel: input.expiryLabel,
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
        summary: useGvz && ivPct !== null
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
              ? `ATM Vega ${atmVega.toFixed(4)} (${vegaRegime} vs saved range ${Math.min(...prevVegas).toFixed(4)}–${Math.max(...prevVegas).toFixed(4)}). Rule-to-test only.`
              : `ATM Vega ${atmVega.toFixed(4)} — save 2+ daily readings to build range (speaker's rule, backtest it).`
            : 'ATM Vega unavailable.',
      },
      skew: {
        call25Iv: call25?.iv ?? null,
        call25Delta: call25?.delta ?? null,
        call25StrikeGc: call25?.strike ?? null,
        put25Iv: put25?.iv ?? null,
        put25Delta: put25?.delta ?? null,
        put25StrikeGc: put25?.strike ?? null,
        skewValue,
        yesterdaySkew,
        changeVsYesterday: skewChange,
        bias: skewBias,
        summary:
          skewValue !== null
            ? `25Δ Skew: ${skewValue >= 0 ? '+' : ''}${skewValue.toFixed(2)}% (${skewBias === 'BULLISH' ? 'favors buys' : skewBias === 'BEARISH' ? 'favors sells' : 'balanced'})${skewChange !== null ? ` · ${skewChange >= 0 ? '+' : ''}${skewChange.toFixed(2)}% vs prev` : ''}`
            : 'Need both ~+0.25Δ Call and ~-0.25Δ Put IV to compute skew.',
      },
      delta: {
        bestCall,
        bestPut,
        summary: `Buy > +0.50Δ: ${bestCall ? `${bestCall.strike}C (Δ${bestCall.delta.toFixed(2)})` : 'none'} · Sell < -0.50Δ: ${bestPut ? `${bestPut.strike}P (Δ${bestPut.delta.toFixed(2)})` : 'none'}`,
      },
      theta: {
        atmCallTheta,
        atmPutTheta,
        isSaneNegative,
        summary: isSaneNegative
          ? `Long option decay sanity check OK (C ${atmCallTheta?.toFixed(3) ?? 'n/a'} / P ${atmPutTheta?.toFixed(3) ?? 'n/a'} per day).`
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
      'Greeks reflect option positioning, not whether dealers are long or short — hedging direction remains a theory. Backtest it.',
      input.source === 'BARCHART_PASTE'
        ? 'Barchart options data is generally end-of-day, so treat these as next-session levels, not live ticks.'
        : 'Live auto-loaded chain uses GLD options scaled to GC/XAUUSD as a proxy because Barchart blocks scraping. Paste Barchart GC for exact COMEX strikes.',
    ],
  };
}

/**
 * Generates copyable TradingView Pine Script v5 that plots basis-adjusted XAU/USD
 * Gamma × OI levels and displays GVZ, Skew, Basis, and Verdict on the chart.
 */
export function generateGoldOptionsPineScript(analysis: GoldOptionsAnalysis): string {
  const l1 = analysis.topLevels[0]?.spotStrike ?? analysis.xauSpotPrice;
  const l2 = analysis.topLevels[1]?.spotStrike ?? analysis.xauSpotPrice + 10;
  const l3 = analysis.topLevels[2]?.spotStrike ?? analysis.xauSpotPrice - 10;
  const atmSpot = analysis.atmStrikeSpot ?? analysis.xauSpotPrice;
  const gvzStr =
    analysis.checks.iv.current !== null
      ? `${analysis.checks.iv.current.toFixed(2)} (${analysis.checks.iv.percentile1Y?.toFixed(0) ?? '--'}%ile)`
      : 'n/a';
  const skewStr =
    analysis.checks.skew.skewValue !== null
      ? `${analysis.checks.skew.skewValue >= 0 ? '+' : ''}${analysis.checks.skew.skewValue.toFixed(2)}%`
      : 'n/a';

  return `//@version=5
indicator("COMEX GC Gamma×OI → XAUUSD Levels", overlay=true, max_labels_count=20)

// Auto-generated from ${analysis.source} | Basis = GC (${analysis.gcPrice.toFixed(2)}) - XAUUSD (${analysis.xauSpotPrice.toFixed(2)}) = ${analysis.basis >= 0 ? '+' : ''}${analysis.basis.toFixed(2)}
gcBasis     = input.float(${analysis.basis.toFixed(2)}, "Basis (GC - XAUUSD)", step=0.1)
rawGcLevel1 = input.float(${(analysis.topLevels[0]?.gcStrike ?? l1 + analysis.basis).toFixed(2)}, "GC #1 Gamma×OI Strike")
rawGcLevel2 = input.float(${(analysis.topLevels[1]?.gcStrike ?? l2 + analysis.basis).toFixed(2)}, "GC #2 Gamma×OI Strike")
rawGcLevel3 = input.float(${(analysis.topLevels[2]?.gcStrike ?? l3 + analysis.basis).toFixed(2)}, "GC #3 Gamma×OI Strike")
rawGcAtm    = input.float(${(analysis.atmStrikeGc ?? atmSpot + analysis.basis).toFixed(2)}, "GC ATM Strike")

// Basis-adjusted Spot XAUUSD levels
spotLvl1 = rawGcLevel1 - gcBasis
spotLvl2 = rawGcLevel2 - gcBasis
spotLvl3 = rawGcLevel3 - gcBasis
spotAtm  = rawGcAtm - gcBasis

plot(spotLvl1, "Gamma×OI #1 (XAUUSD)", color=color.new(#00e5ff, 0), linewidth=2, style=plot.style_line)
plot(spotLvl2, "Gamma×OI #2 (XAUUSD)", color=color.new(#fbbf24, 15), linewidth=2, style=plot.style_line)
plot(spotLvl3, "Gamma×OI #3 (XAUUSD)", color=color.new(#c084fc, 15), linewidth=2, style=plot.style_line)
plot(spotAtm,  "GC ATM (Adjusted)",     color=color.new(color.gray, 45), linewidth=1, style=plot.style_circles)

// Alert conditions when spot touches a key Gamma×OI level
touchTol = input.float(2.0, "Level Touch Tolerance ($)", step=0.5)
touched1 = math.abs(close - spotLvl1) <= touchTol
touched2 = math.abs(close - spotLvl2) <= touchTol
touched3 = math.abs(close - spotLvl3) <= touchTol
alertcondition(touched1 or touched2 or touched3, "XAUUSD Key Gamma×OI Level Touch", "Spot Gold touched a basis-adjusted GC Gamma×OI level.")

// Compact status HUD
var table hud = table.new(position.top_right, 2, 5, bgcolor=color.new(#041124, 15), border_width=1, border_color=color.new(#00e5ff, 50))
if barstate.islast
    table.cell(hud, 0, 0, "Verdict", text_color=color.silver, text_size=size.small)
    table.cell(hud, 1, 0, "${analysis.verdict} (${analysis.bias})", text_color=${analysis.verdict === 'REVERSAL' ? 'color.amber' : analysis.verdict === 'BREAKOUT' ? 'color.lime' : 'color.silver'}, text_size=size.small)
    table.cell(hud, 0, 1, "Basis", text_color=color.silver, text_size=size.small)
    table.cell(hud, 1, 1, str.tostring(gcBasis, "#.##"), text_color=color.white, text_size=size.small)
    table.cell(hud, 0, 2, "${analysis.checks.iv.benchmark}", text_color=color.silver, text_size=size.small)
    table.cell(hud, 1, 2, "${gvzStr}", text_color=color.aqua, text_size=size.small)
    table.cell(hud, 0, 3, "25Δ Skew", text_color=color.silver, text_size=size.small)
    table.cell(hud, 1, 3, "${skewStr}", text_color=color.white, text_size=size.small)
    table.cell(hud, 0, 4, "Top #1", text_color=color.silver, text_size=size.small)
    table.cell(hud, 1, 4, str.tostring(spotLvl1, "#.##"), text_color=color.aqua, text_size=size.small)
`;
}

/**
 * Generates a standalone Python 3 tool users can run locally on pasted Barchart GC CSV/tables.
 */
export function generateGoldOptionsPythonScript(analysis: GoldOptionsAnalysis): string {
  return `#!/usr/bin/env python3
"""
COMEX Gold (GC) Barchart Options Analyzer -> XAUUSD Spot Levels
Usage:
  1. Paste your Barchart GC Options / Volatility & Greeks table into BARCHART_CSV below.
  2. Enter live GC_PRICE, XAUUSD_SPOT, and GVZ_PERCENTILE_1Y.
  3. Run: python3 gc_options_analyzer.py
"""
import csv
import io
from collections import defaultdict

GC_PRICE = ${analysis.gcPrice.toFixed(2)}
XAUUSD_SPOT = ${analysis.xauSpotPrice.toFixed(2)}
GVZ_PERCENTILE_1Y = ${analysis.checks.iv.percentile1Y !== null ? analysis.checks.iv.percentile1Y.toFixed(1) : '50.0'}
STRIKE_WINDOW = ${analysis.strikeWindowDollars}
YESTERDAY_SKEW = ${analysis.checks.skew.skewValue !== null ? analysis.checks.skew.skewValue.toFixed(2) : 'None'}

BARCHART_CSV = """Strike,Type,IV,Delta,Gamma,Theta,Vega,Open Int
${analysis.topLevels
  .map((l) => `${l.gcStrike},Call,22.5,0.50,0.0045,-0.35,1.25,${l.callOi}\n${l.gcStrike},Put,22.8,-0.50,0.0045,-0.33,1.25,${l.putOi}`)
  .join('\n')}
"""

def num(s):
    if s is None: return 0.0
    t = str(s).strip().replace(",", "").replace("$", "").replace("%", "").replace("C", "").replace("P", "")
    return float(t) if t not in ("", "-", "--", "N/A") else 0.0

def main():
    basis = GC_PRICE - XAUUSD_SPOT
    reader = csv.DictReader(io.StringIO(BARCHART_CSV.strip()))
    rows = []
    for r in reader:
        strike = num(r.get("Strike"))
        if abs(strike - GC_PRICE) > STRIKE_WINDOW:
            continue
        opt_type = (r.get("Type") or "").strip().upper()
        if opt_type.startswith("C"): opt_type = "CALL"
        elif opt_type.startswith("P"): opt_type = "PUT"
        iv = num(r.get("IV"))
        if 0 < iv < 1.5: iv *= 100
        rows.append({
            "strike": strike, "type": opt_type, "iv": iv,
            "delta": num(r.get("Delta")), "gamma": num(r.get("Gamma")),
            "theta": num(r.get("Theta")), "vega": num(r.get("Vega")),
            "oi": int(num(r.get("Open Int") or r.get("OI")))
        })

    # Gamma x OI per strike
    gex_by_strike = defaultdict(float)
    for r in rows:
        gex_by_strike[r["strike"]] += max(0.0, r["gamma"]) * max(0, r["oi"])
    top3 = sorted(gex_by_strike.items(), key=lambda kv: kv[1], reverse=True)[:3]

    # 25-Delta IV Skew
    calls = [r for r in rows if r["type"] == "CALL" and r["iv"] > 0]
    puts = [r for r in rows if r["type"] == "PUT" and r["iv"] > 0]
    c25 = min(calls, key=lambda r: abs(r["delta"] - 0.25)) if calls else None
    p25 = min(puts, key=lambda r: abs(r["delta"] + 0.25)) if puts else None
    skew = round(c25["iv"] - p25["iv"], 2) if (c25 and p25) else None

    print(f"GC: {GC_PRICE:.2f} | XAUUSD: {XAUUSD_SPOT:.2f} | Basis: {basis:+.2f}")
    print(f"GVZ 1Y Percentile: {GVZ_PERCENTILE_1Y:.1f}%")
    if skew is not None:
        diff = f" ({skew - YESTERDAY_SKEW:+.2f}% vs yesterday)" if YESTERDAY_SKEW is not None else ""
        print(f"25Δ IV Skew: {skew:+.2f}%{diff} -> {'FAVORS BUYS' if skew > 0.4 else 'FAVORS SELLS' if skew < -0.4 else 'NEUTRAL'}")

    print("\\nTop 3 Gamma×OI Levels (GC -> XAUUSD Spot):")
    for rank, (gc_k, gex) in enumerate(top3, 1):
        print(f"  #{rank}: GC {gc_k:.2f}  ->  XAUUSD {gc_k - basis:.2f}  (G×OI = {gex:.4f})")

    nearest_spot = min((k - basis for k, _ in top3), key=lambda x: abs(x - XAUUSD_SPOT)) if top3 else None
    near = nearest_spot is not None and abs(nearest_spot - XAUUSD_SPOT) <= 12.0
    if near and GVZ_PERCENTILE_1Y >= 70:
        verdict = "REVERSAL"
    elif GVZ_PERCENTILE_1Y <= 30 and skew is not None and abs(skew) >= 0.4:
        verdict = "BREAKOUT"
    else:
        verdict = "NO TRADE"
    print(f"\\nVERDICT: {verdict}")

if __name__ == "__main__":
    main()
`;
}

export const SAMPLE_BARCHART_GC_TABLE = `Strike,Type,IV,Delta,Gamma,Theta,Vega,Open Int
3630.00,Call,25.40%,0.76,0.0031,-0.39,0.92,412
3630.00,Put,24.10%,-0.24,0.0032,-0.36,0.91,1850
3640.00,Call,24.85%,0.70,0.0036,-0.41,1.06,620
3640.00,Put,23.95%,-0.30,0.0037,-0.38,1.05,2140
3650.00,Call,24.20%,0.63,0.0041,-0.43,1.21,1180
3650.00,Put,23.50%,-0.37,0.0042,-0.40,1.19,3420
3660.00,Call,23.75%,0.56,0.0046,-0.45,1.34,1540
3660.00,Put,23.10%,-0.44,0.0046,-0.42,1.32,2890
3670.00,Call,23.40%,0.50,0.0049,-0.46,1.40,2640
3670.00,Put,22.90%,-0.50,0.0049,-0.43,1.39,2910
3680.00,Call,23.60%,0.43,0.0047,-0.45,1.35,4180
3680.00,Put,23.05%,-0.57,0.0046,-0.42,1.33,1760
3690.00,Call,24.15%,0.36,0.0043,-0.43,1.22,3520
3690.00,Put,23.55%,-0.64,0.0041,-0.39,1.19,980
3700.00,Call,24.90%,0.28,0.0038,-0.40,1.08,5890
3700.00,Put,24.10%,-0.72,0.0035,-0.36,1.03,640
3710.00,Call,25.50%,0.23,0.0032,-0.37,0.92,2230
3710.00,Put,24.65%,-0.77,0.0030,-0.33,0.88,410
3720.00,Call,26.15%,0.18,0.0026,-0.33,0.77,1740
3720.00,Put,25.25%,-0.82,0.0024,-0.29,0.74,220`;
