import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  computeCurrencyStrengthFromQuotes,
  findBestPairSignal,
  evaluateTradingSession,
  type MacroCorrelationContext,
} from '../../src/utils/signalEngine.ts';
import type { LiveTvQuote } from '../../src/utils/tradingViewSync.ts';

export type ServerSignalStatus = 'ACTIVE' | 'TP1_HIT' | 'TP2_HIT' | 'STOPPED_OUT' | 'EXPIRED';

export interface ServerTrackedSignal {
  id: string;
  symbol: string;
  market: 'FOREX' | 'METALS' | 'INDICES' | 'CRYPTO' | 'US' | 'NSE' | 'SYNTHETICS';
  timeframe: string;
  source: 'AUTO_GRADER' | 'RADAR' | 'EA_SCANNER' | 'BOT_STUDIO' | 'MANUAL';
  direction: 'BUY' | 'SELL';
  action: string;
  signalGrade: string;
  pairProfileLabel?: string;
  setupLabel?: string;
  sessionName: string;
  entryPrice: number;
  sl: number;
  tp1: number;
  tp2: number;
  riskReward: string;
  confidenceScore: number;
  status: ServerSignalStatus;
  createdAt: string;
  tp1HitAt?: string;
  resolvedAt?: string;
  resolvedPrice?: number;
  realizedR?: number;
  ownerUid?: string;
}

export interface PairPerformanceRow {
  symbol: string;
  market: string;
  wins: number;
  losses: number;
  active: number;
  winRate: number;
  totalR: number;
  avgR: number;
  profitFactor: number;
  bestTimeframe: string;
}

export interface ServerLeaderboardSnapshot {
  updatedAt: string;
  summary: {
    totalSignals: number;
    activeCount: number;
    resolvedCount: number;
    wins: number;
    losses: number;
    tp2Hits: number;
    expiredCount: number;
    winRate: number;
    tp2HitRate: number;
    totalR: number;
    avgR: number;
    profitFactor: number;
  };
  byPair: PairPerformanceRow[];
  byTimeframe: Array<{
    timeframe: string;
    wins: number;
    losses: number;
    active: number;
    winRate: number | null;
    totalR: number;
  }>;
  bySession: Array<{
    sessionName: string;
    wins: number;
    losses: number;
    winRate: number | null;
    totalR: number;
  }>;
  recentSignals: ServerTrackedSignal[];
  feedHealth: {
    liveQuotesCount: number;
    fallbackQuotesCount: number;
    lastScanAt: string | null;
    lastGradedAt: string | null;
  };
}

const DEFAULT_LEDGER_FILE = path.join(os.tmpdir(), 'njiafedha-signal-ledger-v1.json');
const MAX_LEDGER_RECORDS = 300;

const BENCHMARK_SCAN_UNIVERSE: Array<{
  symbol: string;
  market: 'FOREX' | 'METALS' | 'INDICES' | 'CRYPTO';
}> = [
  { symbol: 'XAU/USD', market: 'METALS' },
  { symbol: 'EUR/USD', market: 'FOREX' },
  { symbol: 'GBP/USD', market: 'FOREX' },
  { symbol: 'USD/JPY', market: 'FOREX' },
  { symbol: 'GBP/JPY', market: 'FOREX' },
  { symbol: 'EUR/JPY', market: 'FOREX' },
  { symbol: 'AUD/USD', market: 'FOREX' },
  { symbol: 'USD/CAD', market: 'FOREX' },
  { symbol: 'USD/CHF', market: 'FOREX' },
  { symbol: 'USD/KES', market: 'FOREX' },
  { symbol: 'NAS100', market: 'INDICES' },
  { symbol: 'US30', market: 'INDICES' },
  { symbol: 'BTC/USD', market: 'CRYPTO' },
];

export class SignalOutcomeGrader {
  private records: ServerTrackedSignal[] = [];
  private readonly persistPath: string | null;
  private lastScanAt: string | null = null;
  private lastGradedAt: string | null = null;
  private liveQuotesCount = 0;
  private fallbackQuotesCount = 0;

  constructor(persistPath: string | null = DEFAULT_LEDGER_FILE) {
    this.persistPath = persistPath;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.persistPath) return;
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = fs.readFileSync(this.persistPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.records = parsed
          .filter((item) => item && typeof item.id === 'string' && typeof item.symbol === 'string')
          .slice(0, MAX_LEDGER_RECORDS);
      }
    } catch {
      // Non-fatal in serverless or fresh temp dirs
    }
  }

  private saveToDisk(): void {
    if (!this.persistPath) return;
    try {
      fs.writeFileSync(this.persistPath, JSON.stringify(this.records.slice(0, MAX_LEDGER_RECORDS)), 'utf8');
    } catch {
      // Ignore read-only / ephemeral disk constraints
    }
  }

  public resetForTest(): void {
    this.records = [];
    this.lastScanAt = null;
    this.lastGradedAt = null;
    this.liveQuotesCount = 0;
    this.fallbackQuotesCount = 0;
  }

  public getRecords(): ServerTrackedSignal[] {
    return this.records.slice();
  }

  private lookupQuote(
    quotes: Record<string, Partial<LiveTvQuote>>,
    symbol: string
  ): Partial<LiveTvQuote> | undefined {
    const clean = symbol.trim().toUpperCase().replace('/', '');
    return (
      quotes[clean] ||
      quotes[symbol.trim().toUpperCase()] ||
      quotes[`OANDA:${clean}`] ||
      quotes[`FX:${clean}`] ||
      quotes[`FX_IDC:${clean}`] ||
      quotes[`NASDAQ:${clean}`] ||
      quotes[`SP:${clean}`] ||
      quotes[`DJ:${clean}`] ||
      quotes[`BINANCE:${clean}T`] ||
      quotes[`COINBASE:${clean}`]
    );
  }

  private getExpiryMsForTimeframe(timeframe: string): number {
    const clean = timeframe.trim().toUpperCase();
    if (clean === '1M' || clean === '5M' || clean === 'M1' || clean === 'M5') return 12 * 3600 * 1000;
    if (clean === '15M' || clean === '30M' || clean === 'M15' || clean === 'M30') return 24 * 3600 * 1000;
    if (clean === '1H' || clean === 'H1') return 48 * 3600 * 1000;
    return 96 * 3600 * 1000;
  }

  public registerSignal(input: {
    symbol: string;
    market: ServerTrackedSignal['market'];
    timeframe: string;
    source: ServerTrackedSignal['source'];
    direction: 'BUY' | 'SELL';
    action: string;
    signalGrade?: string;
    pairProfileLabel?: string;
    setupLabel?: string;
    sessionName?: string;
    entryPrice: number;
    sl: number;
    tp1: number;
    tp2: number;
    riskReward: string;
    confidenceScore: number;
    ownerUid?: string;
    nowMs?: number;
  }): ServerTrackedSignal | null {
    const cleanSymbol = String(input.symbol || '').trim().toUpperCase().slice(0, 24);
    const timeframe = String(input.timeframe || '1H').trim().slice(0, 12);
    const entry = Number(input.entryPrice);
    const sl = Number(input.sl);
    const tp1 = Number(input.tp1);
    const tp2 = Number(input.tp2);
    const conf = Number(input.confidenceScore);

    if (
      !cleanSymbol ||
      !Number.isFinite(entry) ||
      !Number.isFinite(sl) ||
      !Number.isFinite(tp1) ||
      !Number.isFinite(tp2) ||
      entry <= 0 ||
      sl <= 0 ||
      tp1 <= 0 ||
      tp2 <= 0 ||
      Math.abs(entry - sl) <= 0
    ) {
      return null;
    }

    if (input.direction === 'BUY' && !(sl < entry && tp1 > entry)) return null;
    if (input.direction === 'SELL' && !(sl > entry && tp1 < entry)) return null;

    const nowMs = input.nowMs ?? Date.now();
    const dedupeWindowMs = input.source === 'AUTO_GRADER' ? 4 * 3600 * 1000 : 10 * 60 * 1000;
    const normSym = cleanSymbol.replace('/', '');

    const duplicate = this.records.find(
      (r) =>
        (r.status === 'ACTIVE' || r.status === 'TP1_HIT') &&
        r.symbol.replace('/', '') === normSym &&
        r.timeframe.toUpperCase() === timeframe.toUpperCase() &&
        r.direction === input.direction &&
        nowMs - new Date(r.createdAt).getTime() < dedupeWindowMs
    );
    if (duplicate) return duplicate;

    const sessionInfo = evaluateTradingSession(cleanSymbol, input.market, new Date(nowMs));
    const record: ServerTrackedSignal = {
      id: `SRV-${normSym}-${nowMs}-${Math.floor(Math.random() * 900 + 100)}`,
      symbol: cleanSymbol,
      market: input.market,
      timeframe,
      source: input.source,
      direction: input.direction,
      action: String(input.action || input.direction).trim().slice(0, 20),
      signalGrade: String(input.signalGrade || 'A').trim().slice(0, 6),
      pairProfileLabel: input.pairProfileLabel ? String(input.pairProfileLabel).slice(0, 64) : undefined,
      setupLabel: input.setupLabel ? String(input.setupLabel).slice(0, 120) : undefined,
      sessionName: input.sessionName || sessionInfo.sessionName,
      entryPrice: entry,
      sl,
      tp1,
      tp2,
      riskReward: String(input.riskReward || '1:2.0').slice(0, 16),
      confidenceScore: Number.isFinite(conf) ? Math.max(1, Math.min(99, Math.round(conf))) : 75,
      status: 'ACTIVE',
      createdAt: new Date(nowMs).toISOString(),
      ownerUid: input.ownerUid,
    };

    this.records.unshift(record);
    if (this.records.length > MAX_LEDGER_RECORDS) {
      this.records.length = MAX_LEDGER_RECORDS;
    }
    this.saveToDisk();
    return record;
  }

  public gradeAgainstQuotes(
    quotes: Record<string, Partial<LiveTvQuote>>,
    options?: {
      isMarketOpen?: (symbol: string, now?: Date) => boolean;
      nowMs?: number;
    }
  ): { changed: boolean; gradedCount: number } {
    if (!quotes || typeof quotes !== 'object') return { changed: false, gradedCount: 0 };

    const nowMs = options?.nowMs ?? Date.now();
    const nowDate = new Date(nowMs);
    const nowIso = nowDate.toISOString();

    let liveCnt = 0;
    let fallbackCnt = 0;
    const seen = new Set<string>();
    for (const [k, q] of Object.entries(quotes)) {
      if (!q || typeof q.price !== 'number' || q.price <= 0) continue;
      const key = k.replace(/^(FX:|OANDA:|FX_IDC:|NASDAQ:|SP:|DJ:)/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      if (q.isFallback) fallbackCnt++;
      else liveCnt++;
    }
    this.liveQuotesCount = liveCnt;
    this.fallbackQuotesCount = fallbackCnt;
    this.lastGradedAt = nowIso;

    if (this.records.length === 0) return { changed: false, gradedCount: 0 };

    let changed = false;
    let gradedCount = 0;

    this.records = this.records.map((rec) => {
      if (rec.status === 'TP2_HIT' || rec.status === 'STOPPED_OUT' || rec.status === 'EXPIRED') {
        return rec;
      }

      const ageMs = nowMs - new Date(rec.createdAt).getTime();
      if (ageMs >= this.getExpiryMsForTimeframe(rec.timeframe)) {
        changed = true;
        gradedCount++;
        if (rec.status === 'TP1_HIT') {
          return {
            ...rec,
            resolvedAt: rec.resolvedAt || nowIso,
            realizedR: rec.realizedR ?? 0.8,
          };
        }
        return {
          ...rec,
          status: 'EXPIRED' as const,
          resolvedAt: nowIso,
          realizedR: 0,
        };
      }

      if (options?.isMarketOpen && !options.isMarketOpen(rec.symbol, nowDate)) {
        return rec;
      }

      const q = this.lookupQuote(quotes, rec.symbol);
      // Strict Live-Only Guardrail: NEVER resolve TP/SL outcomes against fallback/simulated quotes
      if (!q || q.isFallback === true || typeof q.price !== 'number' || q.price <= 0) {
        return rec;
      }

      const live = q.price;
      const riskDist = Math.abs(rec.entryPrice - rec.sl);
      if (riskDist <= 0) return rec;

      if (rec.direction === 'BUY') {
        if (live >= rec.tp2) {
          changed = true;
          gradedCount++;
          const rVal = Number((Math.abs(rec.tp2 - rec.entryPrice) / riskDist).toFixed(2));
          return {
            ...rec,
            status: 'TP2_HIT' as const,
            resolvedAt: nowIso,
            resolvedPrice: live,
            realizedR: rVal,
          };
        }
        if (live >= rec.tp1 && rec.status === 'ACTIVE') {
          changed = true;
          gradedCount++;
          const rVal = Number((Math.abs(rec.tp1 - rec.entryPrice) / riskDist).toFixed(2));
          return {
            ...rec,
            status: 'TP1_HIT' as const,
            tp1HitAt: nowIso,
            resolvedAt: nowIso,
            resolvedPrice: live,
            realizedR: rVal,
          };
        }
        // After TP1 is locked, SL trails to breakeven — return back to entry/SL locks partial profit rather than -1R
        if (rec.status === 'TP1_HIT' && live <= rec.entryPrice) {
          changed = true;
          gradedCount++;
          const partialR = Number(((Math.abs(rec.tp1 - rec.entryPrice) / riskDist) * 0.55).toFixed(2));
          return {
            ...rec,
            status: 'TP1_HIT' as const,
            resolvedAt: nowIso,
            resolvedPrice: rec.entryPrice,
            realizedR: partialR,
          };
        }
        if (live <= rec.sl && rec.status === 'ACTIVE') {
          changed = true;
          gradedCount++;
          return {
            ...rec,
            status: 'STOPPED_OUT' as const,
            resolvedAt: nowIso,
            resolvedPrice: live,
            realizedR: -1.0,
          };
        }
      } else {
        if (live <= rec.tp2) {
          changed = true;
          gradedCount++;
          const rVal = Number((Math.abs(rec.entryPrice - rec.tp2) / riskDist).toFixed(2));
          return {
            ...rec,
            status: 'TP2_HIT' as const,
            resolvedAt: nowIso,
            resolvedPrice: live,
            realizedR: rVal,
          };
        }
        if (live <= rec.tp1 && rec.status === 'ACTIVE') {
          changed = true;
          gradedCount++;
          const rVal = Number((Math.abs(rec.entryPrice - rec.tp1) / riskDist).toFixed(2));
          return {
            ...rec,
            status: 'TP1_HIT' as const,
            tp1HitAt: nowIso,
            resolvedAt: nowIso,
            resolvedPrice: live,
            realizedR: rVal,
          };
        }
        if (rec.status === 'TP1_HIT' && live >= rec.entryPrice) {
          changed = true;
          gradedCount++;
          const partialR = Number(((Math.abs(rec.entryPrice - rec.tp1) / riskDist) * 0.55).toFixed(2));
          return {
            ...rec,
            status: 'TP1_HIT' as const,
            resolvedAt: nowIso,
            resolvedPrice: rec.entryPrice,
            realizedR: partialR,
          };
        }
        if (live >= rec.sl && rec.status === 'ACTIVE') {
          changed = true;
          gradedCount++;
          return {
            ...rec,
            status: 'STOPPED_OUT' as const,
            resolvedAt: nowIso,
            resolvedPrice: live,
            realizedR: -1.0,
          };
        }
      }

      return rec;
    });

    if (changed) {
      this.saveToDisk();
    }
    return { changed, gradedCount };
  }

  public scanAndLogHighConvictionSetups(
    quotes: Record<string, Partial<LiveTvQuote>>,
    macroBase?: MacroCorrelationContext,
    options?: {
      isMarketOpen?: (symbol: string, now?: Date) => boolean;
      nowMs?: number;
    }
  ): ServerTrackedSignal[] {
    if (!quotes || Object.keys(quotes).length === 0) return [];
    const nowMs = options?.nowMs ?? Date.now();
    const nowDate = new Date(nowMs);
    this.lastScanAt = nowDate.toISOString();

    const currencyStrengths = computeCurrencyStrengthFromQuotes(quotes, '1H');
    const enrichedMacro: MacroCorrelationContext = {
      ...(macroBase || {}),
      currencyStrengths,
    };

    const logged: ServerTrackedSignal[] = [];
    for (const item of BENCHMARK_SCAN_UNIVERSE) {
      if (options?.isMarketOpen && !options.isMarketOpen(item.symbol, nowDate)) continue;
      const q = this.lookupQuote(quotes, item.symbol);
      // Never log automated Grade A+/A signals from offline fallback feeds
      if (!q || q.isFallback === true || typeof q.price !== 'number' || q.price <= 0) continue;

      const best = findBestPairSignal({
        symbol: item.symbol.replace('/', ''),
        spotPrice: q.price,
        quote: q,
        market: item.market,
        macroContext: enrichedMacro,
        nowMs,
      });

      const sig = best.bestSignal;
      if (
        sig.isTradeable &&
        (sig.signalGrade === 'A+' || sig.signalGrade === 'A') &&
        sig.confidenceScore >= 76
      ) {
        const rec = this.registerSignal({
          symbol: item.symbol,
          market: item.market,
          timeframe: sig.timeframeLabel,
          source: 'AUTO_GRADER',
          direction: sig.direction,
          action: sig.action,
          signalGrade: sig.signalGrade,
          pairProfileLabel: sig.pairProfileLabel,
          setupLabel: sig.setupLabel,
          sessionName: sig.sessionName,
          entryPrice: sig.entryPrice,
          sl: sig.sl,
          tp1: sig.tp1,
          tp2: sig.tp2,
          riskReward: sig.riskReward,
          confidenceScore: sig.confidenceScore,
          nowMs,
        });
        if (rec) logged.push(rec);
      }
    }

    return logged;
  }

  public getLeaderboard(): ServerLeaderboardSnapshot {
    const winsList = this.records.filter((r) => r.status === 'TP1_HIT' || r.status === 'TP2_HIT');
    const tp2List = this.records.filter((r) => r.status === 'TP2_HIT');
    const lossList = this.records.filter((r) => r.status === 'STOPPED_OUT');
    const activeList = this.records.filter((r) => r.status === 'ACTIVE');
    const expiredList = this.records.filter((r) => r.status === 'EXPIRED');

    const resolvedCount = winsList.length + lossList.length;
    const winRate = resolvedCount > 0 ? Math.round((winsList.length / resolvedCount) * 100) : 0;
    const tp2HitRate = resolvedCount > 0 ? Math.round((tp2List.length / resolvedCount) * 100) : 0;

    let grossGainR = 0;
    let grossLossR = 0;
    let totalR = 0;
    for (const r of [...winsList, ...lossList]) {
      const val = typeof r.realizedR === 'number' && Number.isFinite(r.realizedR)
        ? r.realizedR
        : r.status === 'STOPPED_OUT'
        ? -1
        : 1.2;
      totalR += val;
      if (val >= 0) grossGainR += val;
      else grossLossR += Math.abs(val);
    }

    const profitFactor =
      grossLossR > 0 ? Number((grossGainR / grossLossR).toFixed(2)) : grossGainR > 0 ? 3.5 : 1.0;
    const avgR = resolvedCount > 0 ? Number((totalR / resolvedCount).toFixed(2)) : 0;

    const pairMap = new Map<
      string,
      {
        symbol: string;
        market: string;
        wins: number;
        losses: number;
        active: number;
        totalR: number;
        gainR: number;
        lossR: number;
        tfCount: Map<string, number>;
      }
    >();

    const tfMap = new Map<string, { wins: number; losses: number; active: number; totalR: number }>();
    const sessMap = new Map<string, { wins: number; losses: number; totalR: number }>();

    for (const r of this.records) {
      const sym = r.symbol;
      const pEntry = pairMap.get(sym) || {
        symbol: sym,
        market: r.market,
        wins: 0,
        losses: 0,
        active: 0,
        totalR: 0,
        gainR: 0,
        lossR: 0,
        tfCount: new Map<string, number>(),
      };

      const tfKey = r.timeframe || '1H';
      const tfEntry = tfMap.get(tfKey) || { wins: 0, losses: 0, active: 0, totalR: 0 };
      const sessKey = r.sessionName || 'Global Session';
      const sessEntry = sessMap.get(sessKey) || { wins: 0, losses: 0, totalR: 0 };

      const isWin = r.status === 'TP1_HIT' || r.status === 'TP2_HIT';
      const isLoss = r.status === 'STOPPED_OUT';
      const rVal = typeof r.realizedR === 'number' && Number.isFinite(r.realizedR)
        ? r.realizedR
        : isLoss
        ? -1
        : isWin
        ? 1.2
        : 0;

      if (isWin) {
        pEntry.wins++;
        pEntry.gainR += Math.max(0, rVal);
        pEntry.totalR += rVal;
        pEntry.tfCount.set(tfKey, (pEntry.tfCount.get(tfKey) || 0) + 1);
        tfEntry.wins++;
        tfEntry.totalR += rVal;
        sessEntry.wins++;
        sessEntry.totalR += rVal;
      } else if (isLoss) {
        pEntry.losses++;
        pEntry.lossR += Math.abs(rVal);
        pEntry.totalR += rVal;
        tfEntry.losses++;
        tfEntry.totalR += rVal;
        sessEntry.losses++;
        sessEntry.totalR += rVal;
      } else if (r.status === 'ACTIVE') {
        pEntry.active++;
        tfEntry.active++;
      }

      pairMap.set(sym, pEntry);
      tfMap.set(tfKey, tfEntry);
      sessMap.set(sessKey, sessEntry);
    }

    const byPair: PairPerformanceRow[] = Array.from(pairMap.values())
      .map((p) => {
        const res = p.wins + p.losses;
        let topTf = '1H';
        let topTfWins = -1;
        for (const [tf, cnt] of p.tfCount.entries()) {
          if (cnt > topTfWins) {
            topTfWins = cnt;
            topTf = tf;
          }
        }
        return {
          symbol: p.symbol,
          market: p.market,
          wins: p.wins,
          losses: p.losses,
          active: p.active,
          winRate: res > 0 ? Math.round((p.wins / res) * 100) : 0,
          totalR: Number(p.totalR.toFixed(2)),
          avgR: res > 0 ? Number((p.totalR / res).toFixed(2)) : 0,
          profitFactor: p.lossR > 0 ? Number((p.gainR / p.lossR).toFixed(2)) : p.gainR > 0 ? 3.5 : 1.0,
          bestTimeframe: topTf,
        };
      })
      .sort((a, b) => {
        const scoreA = a.totalR * 10 + a.wins * 4 + a.active;
        const scoreB = b.totalR * 10 + b.wins * 4 + b.active;
        return scoreB - scoreA;
      });

    const byTimeframe = Array.from(tfMap.entries()).map(([timeframe, d]) => {
      const res = d.wins + d.losses;
      return {
        timeframe,
        wins: d.wins,
        losses: d.losses,
        active: d.active,
        winRate: res > 0 ? Math.round((d.wins / res) * 100) : null,
        totalR: Number(d.totalR.toFixed(1)),
      };
    });

    const bySession = Array.from(sessMap.entries())
      .filter(([, d]) => d.wins + d.losses > 0)
      .map(([sessionName, d]) => {
        const res = d.wins + d.losses;
        return {
          sessionName,
          wins: d.wins,
          losses: d.losses,
          winRate: res > 0 ? Math.round((d.wins / res) * 100) : null,
          totalR: Number(d.totalR.toFixed(1)),
        };
      });

    return {
      updatedAt: new Date().toISOString(),
      summary: {
        totalSignals: this.records.length,
        activeCount: activeList.length,
        resolvedCount,
        wins: winsList.length,
        losses: lossList.length,
        tp2Hits: tp2List.length,
        expiredCount: expiredList.length,
        winRate,
        tp2HitRate,
        totalR: Number(totalR.toFixed(2)),
        avgR,
        profitFactor,
      },
      byPair,
      byTimeframe,
      bySession,
      recentSignals: this.records.slice(0, 80),
      feedHealth: {
        liveQuotesCount: this.liveQuotesCount,
        fallbackQuotesCount: this.fallbackQuotesCount,
        lastScanAt: this.lastScanAt,
        lastGradedAt: this.lastGradedAt,
      },
    };
  }
}

export const serverSignalGrader = new SignalOutcomeGrader();
