/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Live GCG27 − XAU/USD Discrepancy Calculator & Spot Reversal Point Finder
 */

import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  AlertTriangle,
  Calculator,
  CalendarClock,
  Check,
  Copy,
  RefreshCw,
  ShieldAlert,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  GoldExpiryMode,
  GoldOptionsAnalysis,
  GoldOptionsDailySnapshot,
  GoldOptionsDataSource,
} from '../../utils/goldOptionsEngine.ts';

interface RemoteContractRef {
  symbol: string;
  label: string;
}

interface GoldDiscrepancyCalculatorProps {
  contractSymbol: string;
  gcPrice: number;
  xauSpotPrice: number;
  discrepancy: number;
  basisCapturedAt?: string;
  isSimultaneous: boolean;
  isNewsHazard: boolean;
  newsTitle?: string;
  dataSource?: GoldOptionsDataSource;
  expiryMode?: GoldExpiryMode;
  availableContracts?: RemoteContractRef[];
  onSelectContract?: (symbol: string) => void;
  isLoading: boolean;
  analysis: GoldOptionsAnalysis;
  savedSnapshots: GoldOptionsDailySnapshot[];
  onRefresh: () => void;
}

const BROKER_OFFSET_KEY = 'njia_gc_broker_offset_v1';
const ZONE_BUFFER_KEY = 'njia_gc_zone_buffer_v1';

const MONTH_CODE_TO_INDEX: Record<string, number> = {
  F: 0, // Jan
  G: 1, // Feb
  H: 2, // Mar
  J: 3, // Apr
  K: 4, // May
  M: 5, // Jun
  N: 6, // Jul
  Q: 7, // Aug
  U: 8, // Sep
  V: 9, // Oct
  X: 10, // Nov
  Z: 11, // Dec
};

function readStoredNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw.trim() === '') return fallback;
    const num = Number(raw);
    if (Number.isFinite(num) && num >= min && num <= max) return num;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

/**
 * Estimates COMEX GC First Notice Day (last weekday of the month prior to delivery).
 */
function getContractRolloverInfo(contractSymbol: string): {
  firstNoticeDate: Date;
  firstNoticeLabel: string;
  daysLeft: number;
  isRollWindow: boolean;
  isExpired: boolean;
} | null {
  const m = contractSymbol.match(/^COMEX:GC([FGHJKMNQUVXZ])20(\d{2})$/);
  if (!m) return null;
  const monthIdx = MONTH_CODE_TO_INDEX[m[1]];
  const year = 2000 + Number(m[2]);
  if (monthIdx === undefined || !Number.isFinite(year)) return null;

  // Last day of the month preceding the delivery month
  const fnd = new Date(Date.UTC(year, monthIdx, 0, 18, 0, 0));
  while (fnd.getUTCDay() === 0 || fnd.getUTCDay() === 6) {
    fnd.setUTCDate(fnd.getUTCDate() - 1);
  }
  const now = new Date();
  const daysLeft = Math.ceil((fnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  return {
    firstNoticeDate: fnd,
    firstNoticeLabel: fnd.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
    daysLeft,
    isRollWindow: daysLeft <= 21 && daysLeft >= 0,
    isExpired: daysLeft < 0,
  };
}

export const GoldDiscrepancyCalculator: React.FC<GoldDiscrepancyCalculatorProps> = ({
  contractSymbol,
  gcPrice,
  xauSpotPrice,
  discrepancy,
  basisCapturedAt,
  isSimultaneous,
  isNewsHazard,
  newsTitle,
  dataSource,
  expiryMode = 'WEEKLY',
  availableContracts = [],
  onSelectContract,
  isLoading,
  analysis,
  savedSnapshots,
  onRefresh,
}) => {
  const [customFuturesLevel, setCustomFuturesLevel] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [brokerOffset, setBrokerOffset] = useState<number>(() =>
    readStoredNumber(BROKER_OFFSET_KEY, 0, -25, 25)
  );
  const [zoneBuffer, setZoneBuffer] = useState<number>(() =>
    readStoredNumber(ZONE_BUFFER_KEY, 2.5, 0.5, 25)
  );

  const handleBrokerOffsetChange = (raw: string) => {
    const parsed = raw.trim() === '' || raw === '-' ? 0 : Number(raw);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(-25, Math.min(25, Number(parsed.toFixed(2))));
    setBrokerOffset(clamped);
    try {
      localStorage.setItem(BROKER_OFFSET_KEY, String(clamped));
    } catch {
      // ignore
    }
  };

  const handleZoneBufferChange = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(0.5, Math.min(25, Number(parsed.toFixed(1))));
    setZoneBuffer(clamped);
    try {
      localStorage.setItem(ZONE_BUFFER_KEY, String(clamped));
    } catch {
      // ignore
    }
  };

  const shortContract = useMemo(() => {
    const m = contractSymbol.match(/^COMEX:GC([FGHJKMNQUVXZ])20(\d{2})$/);
    if (m) return `GC${m[1]}${m[2]}`;
    return contractSymbol.replace('COMEX:', '');
  }, [contractSymbol]);

  const rolloverInfo = useMemo(() => getContractRolloverInfo(contractSymbol), [contractSymbol]);

  const nextLiquidContract = useMemo(() => {
    if (!rolloverInfo) return null;
    const candidates = availableContracts.filter(
      (c) => c.symbol !== contractSymbol && /^COMEX:GC[FGHJKMNQUVXZ]20\d{2}$/.test(c.symbol)
    );
    return (
      candidates.find((c) => {
        const info = getContractRolloverInfo(c.symbol);
        return info && info.firstNoticeDate.getTime() > rolloverInfo.firstNoticeDate.getTime() && info.daysLeft > 21;
      }) || null
    );
  }, [availableContracts, contractSymbol, rolloverInfo]);

  // Check if captured discrepancy is from an earlier day or >15m old
  const freshnessInfo = useMemo(() => {
    if (!basisCapturedAt) return { isStale: false, isPreviousDay: false, ageMin: 0 };
    const ts = new Date(basisCapturedAt);
    if (Number.isNaN(ts.getTime())) return { isStale: false, isPreviousDay: false, ageMin: 0 };
    const now = new Date();
    const isPreviousDay = ts.toDateString() !== now.toDateString();
    const ageMin = Math.floor((now.getTime() - ts.getTime()) / 60000);
    return {
      isPreviousDay,
      ageMin,
      isStale: isPreviousDay || ageMin >= 15,
    };
  }, [basisCapturedAt]);

  // Effective spot price adjusted for user's own MT5/TradingView broker offset
  const adjustedSpotPrice = Number((xauSpotPrice + brokerOffset).toFixed(2));

  // Recent discrepancy average from saved snapshots (detect sudden drift >= $5)
  const basisStats = useMemo(() => {
    const recent = savedSnapshots
      .slice(0, 7)
      .map((s) => s.basis)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (recent.length === 0) return { avg: null, drift: null, isUnusual: false, count: 0 };
    const avg = recent.reduce((a, b) => a + b, 0) / recent.length;
    const drift = discrepancy - avg;
    return {
      avg: Number(avg.toFixed(2)),
      drift: Number(drift.toFixed(2)),
      isUnusual: Math.abs(drift) >= 5,
      count: recent.length,
    };
  }, [savedSnapshots, discrepancy]);

  const callWallAdj = analysis.structure.callWallSpot !== null
    ? Number((analysis.structure.callWallSpot + brokerOffset).toFixed(2))
    : null;
  const putWallAdj = analysis.structure.putWallSpot !== null
    ? Number((analysis.structure.putWallSpot + brokerOffset).toFixed(2))
    : null;

  // Determine the single best primary Spot XAU/USD Reversal Point
  const primaryReversal = useMemo(() => {
    const cwGc = analysis.structure.callWallGc;
    const pwGc = analysis.structure.putWallGc;
    const top1 = analysis.topLevels[0];

    const candidates: Array<{
      role: 'SELL FADE' | 'BUY BOUNCE' | 'KEY PIVOT';
      label: string;
      gcLevel: number;
      spotLevel: number;
      dist: number;
    }> = [];

    if (cwGc !== null && callWallAdj !== null) {
      candidates.push({
        role: 'SELL FADE',
        label: 'Call Wall (Resistance)',
        gcLevel: cwGc,
        spotLevel: callWallAdj,
        dist: callWallAdj - adjustedSpotPrice,
      });
    }
    if (pwGc !== null && putWallAdj !== null) {
      candidates.push({
        role: 'BUY BOUNCE',
        label: 'Put Wall (Support)',
        gcLevel: pwGc,
        spotLevel: putWallAdj,
        dist: putWallAdj - adjustedSpotPrice,
      });
    }
    if (candidates.length === 0 && top1) {
      const topAdj = Number((top1.spotStrike + brokerOffset).toFixed(2));
      candidates.push({
        role: topAdj >= adjustedSpotPrice ? 'SELL FADE' : 'BUY BOUNCE',
        label: '#1 Gamma×OI Level',
        gcLevel: top1.gcStrike,
        spotLevel: topAdj,
        dist: topAdj - adjustedSpotPrice,
      });
    }

    if (candidates.length === 0) return null;
    return candidates.reduce((best, cur) =>
      Math.abs(cur.dist) < Math.abs(best.dist) ? cur : best
    );
  }, [analysis.structure, analysis.topLevels, callWallAdj, putWallAdj, brokerOffset, adjustedSpotPrice]);

  // Active level for the interactive Futures -> Spot converter
  const parsedCustomGc = Number(customFuturesLevel);
  const converterGcLevel =
    customFuturesLevel.trim() !== '' && Number.isFinite(parsedCustomGc) && parsedCustomGc > 500
      ? parsedCustomGc
      : primaryReversal?.gcLevel ?? gcPrice;
  const convertedOandaSpot = Number((converterGcLevel - discrepancy).toFixed(2));
  const convertedSpotLevel = Number((convertedOandaSpot + brokerOffset).toFixed(2));
  const distFromSpot = Number((convertedSpotLevel - adjustedSpotPrice).toFixed(2));

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const quickChips = useMemo(() => {
    const out: Array<{ label: string; gc: number }> = [];
    if (analysis.structure.callWallGc !== null) out.push({ label: 'Call Wall', gc: analysis.structure.callWallGc });
    if (analysis.structure.putWallGc !== null) out.push({ label: 'Put Wall', gc: analysis.structure.putWallGc });
    if (analysis.topLevels[0]) out.push({ label: '#1 G×OI', gc: analysis.topLevels[0].gcStrike });
    if (analysis.structure.zeroGammaFlipGc !== null) out.push({ label: 'Γ Flip', gc: analysis.structure.zeroGammaFlipGc });
    if (analysis.structure.maxPainGc !== null) out.push({ label: 'Max Pain', gc: analysis.structure.maxPainGc });
    return out;
  }, [analysis.structure, analysis.topLevels]);

  const capturedTimeStr = basisCapturedAt
    ? new Date(basisCapturedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : null;

  const isBreakoutWarning = analysis.verdict === 'BREAKOUT';

  return (
    <div className="jarvis-hud-panel rounded-xl p-4 space-y-3 border border-amber-500/35">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/20 pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Calculator className="w-4 h-4 text-amber-400" />
          <h4 className="text-xs font-black tracking-[0.14em] text-amber-300 uppercase">
            {shortContract} − XAU/USD Discrepancy Calculator &amp; Spot Reversal Point
          </h4>
          <span
            className={`px-2 py-0.5 rounded font-mono text-[9px] font-bold border ${
              freshnessInfo.isStale
                ? 'bg-rose-500/15 border-rose-400/40 text-rose-200'
                : isSimultaneous
                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                : 'bg-amber-500/15 border-amber-400/40 text-amber-200'
            }`}
          >
            {freshnessInfo.isPreviousDay
              ? 'STALE — RECALCULATE FOR TODAY'
              : freshnessInfo.isStale
              ? `AGE ${freshnessInfo.ageMin}m — REFRESH`
              : isSimultaneous
              ? `SYNCED LIVE${capturedTimeStr ? ` · ${capturedTimeStr}` : ''}`
              : 'CLIENT SYNC'}
          </span>
          {rolloverInfo && (
            <span
              className={`px-2 py-0.5 rounded font-mono text-[9px] font-bold border flex items-center gap-1 ${
                rolloverInfo.isExpired || rolloverInfo.isRollWindow
                  ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  : 'bg-[#071830] border-cyan-500/25 text-slate-300'
              }`}
              title={`Estimated First Notice / rollover window: ${rolloverInfo.firstNoticeLabel}`}
            >
              <CalendarClock className="w-3 h-3 text-amber-300" />
              {rolloverInfo.isExpired
                ? `EXPIRED — ROLL`
                : `Roll ~${rolloverInfo.daysLeft}d (${rolloverInfo.firstNoticeLabel})`}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#071830] hover:bg-[#0d274d] border border-cyan-500/30 text-[10px] font-mono text-cyan-200 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 text-cyan-400 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Recalculate Now</span>
        </button>
      </div>

      {/* Contextual Guard Alerts: Rollover / Drift / News */}
      <div className="space-y-1.5">
        {rolloverInfo && (rolloverInfo.isExpired || rolloverInfo.isRollWindow) && (
          <div className="p-2 rounded-lg bg-amber-500/15 border border-amber-400/45 text-amber-100 text-[11px] flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 shrink-0 text-amber-300" />
              <span>
                {rolloverInfo.isExpired ? (
                  <><strong>{shortContract}</strong> is past First Notice ({rolloverInfo.firstNoticeLabel}). Liquidity and discrepancy have moved to the next month.</>
                ) : (
                  <><strong>{shortContract} Rollover Window:</strong> ~{rolloverInfo.daysLeft} days until First Notice ({rolloverInfo.firstNoticeLabel}). Discrepancy narrows quickly—switch once volume shifts.</>
                )}
              </span>
            </span>
            {nextLiquidContract && onSelectContract && (
              <button
                type="button"
                onClick={() => onSelectContract(nextLiquidContract.symbol)}
                className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#020a18] font-bold text-[10px] cursor-pointer shrink-0"
              >
                Switch to {nextLiquidContract.label}
              </button>
            )}
          </div>
        )}

        {basisStats.isUnusual && (
          <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-400/40 text-amber-200 text-[11px] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
            <span>
              Discrepancy is <strong>{basisStats.drift! >= 0 ? `+$${basisStats.drift!.toFixed(2)}` : `-$${Math.abs(basisStats.drift!).toFixed(2)}`}</strong> away from your last {basisStats.count}-day average (${basisStats.avg!.toFixed(2)}). Double-check that your Barchart options tab matches <strong>{shortContract}</strong>.
            </span>
          </div>
        )}

        {isNewsHazard && (
          <div className="p-2 rounded-lg bg-rose-500/15 border border-rose-400/45 text-rose-200 text-[11px] flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400" />
            <span>
              <strong>US Data Release Guard{newsTitle ? `: ${newsTitle}` : ''}</strong> — IV and discrepancy can swing rapidly. Do not fade levels until the release settles, then click <strong>Recalculate Now</strong>.
            </span>
          </div>
        )}
      </div>

      {/* Main 3-column Auto Calculator + Correct Reversal Point */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Col 1: Auto-Fetched Simultaneous Discrepancy + Broker Offset */}
        <div className="lg:col-span-4 p-3 rounded-xl bg-[#041124] border border-cyan-500/20 space-y-2 font-mono">
          <div className="text-[10px] text-slate-400 uppercase tracking-wider">
            1. Live Discrepancy (Auto-Fetched)
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">{shortContract} Futures</span>
            <span className="font-bold text-amber-300">${gcPrice.toFixed(2)}</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">− Spot XAU/USD (OANDA)</span>
            <span className="font-bold text-white">${xauSpotPrice.toFixed(2)}</span>
          </div>
          <div className="pt-1.5 border-t border-cyan-500/20 flex items-center justify-between">
            <span className="text-[11px] text-amber-300 font-bold">= Discrepancy</span>
            <span className="text-lg font-black text-amber-300">
              {discrepancy >= 0 ? `+$${discrepancy.toFixed(2)}` : `-$${Math.abs(discrepancy).toFixed(2)}`}
            </span>
          </div>

          {/* Personal Broker Offset Alignment */}
          <div className="pt-1.5 border-t border-white/10 flex items-center justify-between gap-2 text-[10px]">
            <span className="text-slate-400 font-sans" title="If your MT5/TradingView broker XAUUSD is consistently higher/lower than OANDA, enter that difference here">
              Broker Offset (±$):
            </span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                step="0.1"
                min={-25}
                max={25}
                value={brokerOffset}
                onChange={(e) => handleBrokerOffsetChange(e.target.value)}
                className="w-16 px-1.5 py-0.5 rounded bg-[#071830] border border-cyan-500/30 text-right font-mono text-[10px] text-cyan-200 outline-none focus:border-cyan-300"
              />
              {brokerOffset !== 0 && (
                <button
                  type="button"
                  onClick={() => handleBrokerOffsetChange('0')}
                  className="text-[9px] text-slate-400 hover:text-cyan-200 cursor-pointer"
                  title="Reset broker offset to 0"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          <div className="text-[10px] text-slate-500 font-sans leading-snug">
            {brokerOffset !== 0 ? (
              <span className="text-cyan-300 font-mono">
                Broker Spot: ${adjustedSpotPrice.toFixed(2)} ({brokerOffset > 0 ? `+${brokerOffset.toFixed(2)}` : brokerOffset.toFixed(2)} vs OANDA).{' '}
              </span>
            ) : null}
            {basisStats.avg !== null
              ? `Last ${basisStats.count}d avg: ${basisStats.avg >= 0 ? '+' : ''}$${basisStats.avg.toFixed(2)}.`
              : 'Save Today daily to track discrepancy drift.'}
          </div>
        </div>

        {/* Col 2: Interactive Futures Level -> Spot XAU/USD Converter */}
        <div className="lg:col-span-4 p-3 rounded-xl bg-[#041124] border border-cyan-500/20 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider">
              2. Convert Any {shortContract} Level
            </span>
            {customFuturesLevel.trim() && (
              <button
                type="button"
                onClick={() => setCustomFuturesLevel('')}
                className="text-[10px] text-cyan-300 hover:underline cursor-pointer"
              >
                Use Auto
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="flex-1">
              <div className="text-[9px] font-mono text-slate-500 mb-0.5">{shortContract} Futures Level</div>
              <input
                type="number"
                step="0.5"
                value={customFuturesLevel}
                onChange={(e) => setCustomFuturesLevel(e.target.value)}
                placeholder={converterGcLevel.toFixed(2)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#071830] border border-amber-400/35 text-sm font-mono font-bold text-amber-300 placeholder:text-amber-300/75 outline-none focus:border-amber-300"
              />
            </div>
            <ArrowRight className="w-4 h-4 text-cyan-400 shrink-0 mt-3.5" />
            <div className="flex-1">
              <div className="text-[9px] font-mono text-cyan-300 mb-0.5">
                {brokerOffset !== 0 ? 'Broker XAU/USD POI' : 'XAU/USD Spot POI'}
              </div>
              <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-cyan-500/10 border border-cyan-400/45 text-sm font-mono font-black text-cyan-200">
                <span>${convertedSpotLevel.toFixed(2)}</span>
                <button
                  type="button"
                  onClick={() => copyText('conv', convertedSpotLevel.toFixed(2))}
                  className="text-cyan-300 hover:text-white cursor-pointer"
                  title="Copy Spot XAU/USD price for TradingView/MT5"
                >
                  {copiedKey === 'conv' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>

          <div className="text-[10px] font-mono text-slate-400">
            {converterGcLevel.toFixed(2)} {discrepancy >= 0 ? '−' : '+'} {Math.abs(discrepancy).toFixed(2)}
            {brokerOffset !== 0 ? ` ${brokerOffset > 0 ? '+' : '−'} ${Math.abs(brokerOffset).toFixed(2)} offset` : ''} ={' '}
            <strong className="text-cyan-300">{convertedSpotLevel.toFixed(2)}</strong> ({distFromSpot >= 0 ? `+$${distFromSpot.toFixed(2)}` : `-$${Math.abs(distFromSpot).toFixed(2)}`} from spot)
          </div>

          {quickChips.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {quickChips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => setCustomFuturesLevel(chip.gc.toFixed(2))}
                  className="px-2 py-0.5 rounded bg-[#071830] hover:bg-[#0d274d] border border-cyan-500/25 text-[9px] font-mono text-slate-300 hover:text-cyan-200 cursor-pointer"
                >
                  {chip.label} {chip.gc.toFixed(0)}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Col 3: Auto-Detected Correct Reversal Point + Reaction Zone Buffer */}
        <div
          className={`lg:col-span-4 p-3 rounded-xl border space-y-2 ${
            isNewsHazard
              ? 'bg-rose-500/10 border-rose-400/45'
              : isBreakoutWarning
              ? 'bg-emerald-500/10 border-emerald-400/45'
              : primaryReversal?.role === 'SELL FADE'
              ? 'bg-rose-500/5 border-rose-400/40'
              : 'bg-emerald-500/5 border-emerald-400/40'
          }`}
        >
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="uppercase tracking-wider font-bold text-slate-200 flex items-center gap-1">
              <Target className="w-3.5 h-3.5 text-amber-300" />
              3. Spot Reversal Zone
            </span>
            <span
              className={`px-1.5 py-0.5 rounded font-bold ${
                isNewsHazard
                  ? 'bg-rose-500/25 text-rose-200'
                  : isBreakoutWarning
                  ? 'bg-emerald-500/25 text-emerald-200'
                  : primaryReversal?.role === 'SELL FADE'
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'bg-emerald-500/20 text-emerald-300'
              }`}
            >
              {isNewsHazard
                ? 'NEWS PAUSE'
                : isBreakoutWarning
                ? 'BREAKOUT — DON’T FADE'
                : primaryReversal?.role || 'WAIT'}
            </span>
          </div>

          {primaryReversal ? (
            <>
              <div className="flex items-baseline justify-between gap-2 font-mono">
                <div className="flex items-center gap-1.5">
                  {primaryReversal.role === 'SELL FADE' ? (
                    <TrendingDown className="w-4 h-4 text-rose-400" />
                  ) : (
                    <TrendingUp className="w-4 h-4 text-emerald-400" />
                  )}
                  <span className="text-2xl font-black text-white">
                    ${primaryReversal.spotLevel.toFixed(2)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('poi', primaryReversal.spotLevel.toFixed(2))}
                  className="px-2 py-0.5 rounded bg-[#071830] hover:bg-[#0d274d] border border-cyan-500/30 text-[10px] text-cyan-200 flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'poi' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'poi' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono">
                <span className="text-cyan-200">
                  Zone: <strong>${(primaryReversal.spotLevel - zoneBuffer).toFixed(2)}</strong>–<strong>${(primaryReversal.spotLevel + zoneBuffer).toFixed(2)}</strong>
                </span>
                <label className="flex items-center gap-1 text-slate-400">
                  <span>±$</span>
                  <input
                    type="number"
                    step="0.5"
                    min={0.5}
                    max={25}
                    value={zoneBuffer}
                    onChange={(e) => handleZoneBufferChange(e.target.value)}
                    className="w-11 px-1 py-0.5 rounded bg-[#071830] border border-cyan-500/25 text-center text-[10px] text-cyan-200 outline-none"
                    title="Reaction zone buffer around the reversal level"
                  />
                </label>
              </div>

              <div className="text-[10px] font-mono text-slate-300">
                {primaryReversal.label}: {shortContract} {primaryReversal.gcLevel.toFixed(2)} ·{' '}
                <span className={primaryReversal.dist >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                  {primaryReversal.dist >= 0 ? `+$${primaryReversal.dist.toFixed(2)}` : `-$${Math.abs(primaryReversal.dist).toFixed(2)}`}
                </span>
              </div>
              <div className="text-[10px] text-slate-400 leading-snug">
                {isNewsHazard
                  ? 'Stand aside until news settles.'
                  : isBreakoutWarning
                  ? 'Wait for clean break/retest — avoid blind fading.'
                  : 'Treat as a zone, not a tick: wait for a wick rejection or M5/M15 BOS.'}
              </div>
            </>
          ) : (
            <div className="py-2 text-xs text-slate-400">
              Waiting for options chain strikes to compute exact reversal point.
            </div>
          )}

          {/* Both Range Reversal Walls Compact Row */}
          <div className="pt-1.5 border-t border-white/10 grid grid-cols-2 gap-2 text-[10px] font-mono">
            <div>
              <span className="text-rose-300 block">Sell Fade (Call Wall)</span>
              <strong className="text-white">
                {callWallAdj !== null ? `$${callWallAdj.toFixed(2)}` : '—'}
              </strong>
            </div>
            <div>
              <span className="text-emerald-300 block">Buy Bounce (Put Wall)</span>
              <strong className="text-white">
                {putWallAdj !== null ? `$${putWallAdj.toFixed(2)}` : '—'}
              </strong>
            </div>
          </div>
        </div>
      </div>

      {/* Contract & Source Match Reminder Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#041124] border border-cyan-500/15 text-[10px] text-slate-400">
        <span>
          {dataSource === 'BARCHART_PASTE' ? (
            <>
              <strong className="text-emerald-300">Contract Match Check:</strong> Confirm your pasted Barchart table is from{' '}
              <strong className="text-white">{shortContract}</strong> ({expiryMode === 'MONTHLY' ? 'Monthly' : 'Weekly'} expiry) — never mix contracts.
            </>
          ) : (
            <>
              <strong className="text-amber-300">Auto Proxy Note:</strong> Levels use GLD ETF options scaled to <strong className="text-white">{shortContract}</strong>. Paste Barchart <strong className="text-white">{shortContract}</strong> Options + Greeks for exact COMEX strikes.
            </>
          )}
        </span>
        <span className="font-mono text-slate-500">
          Hit <strong className="text-cyan-300">Save Today</strong> to track real accuracy
        </span>
      </div>
    </div>
  );
};
