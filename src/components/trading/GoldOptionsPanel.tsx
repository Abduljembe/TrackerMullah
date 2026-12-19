/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * COMEX Gold (GC) Options, Basis Conversion, Gamma x OI, GVZ & Skew Panel
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  RefreshCw,
  Copy,
  Check,
  Download,
  Code2,
  Terminal,
  AlertTriangle,
  TrendingUp,
  TrendingDown,
  ShieldCheck,
  BookmarkPlus,
  Trash2,
  ClipboardPaste,
  Layers,
  Info,
} from 'lucide-react';
import {
  analyzeGoldOptionsChain,
  generateGoldOptionsPineScript,
  generateGoldOptionsPythonScript,
  parseBarchartGoldTable,
  SAMPLE_BARCHART_GC_TABLE,
  type GoldExpiryMode,
  type GoldGvzPoint,
  type GoldOptionRow,
  type GoldOptionsDailySnapshot,
  type GoldOptionsDataSource,
} from '../../utils/goldOptionsEngine.ts';

interface GoldOptionsPanelProps {
  liveSpotPrice: number;
  isNewsHazard: boolean;
  newsTitle?: string;
  onLog?: (text: string, type: 'info' | 'trade' | 'alert' | 'profit') => void;
}

interface RemoteOptionsContext {
  success: boolean;
  gcPrice: number | null;
  gcSource: string;
  xauSpotPrice: number | null;
  basis: number | null;
  gvzCurrent: number | null;
  gvzYearHistory: GoldGvzPoint[];
  gldProxy: {
    gldSpot: number;
    selectedExpiryUnix: number;
    selectedExpiryDate: string;
    availableExpiries: Array<{ unix: number; date: string; dte: number; isMonthly: boolean }>;
    rows: GoldOptionRow[];
    scaleFactor: number;
  } | null;
  barchartNote: string;
  updatedAt: string;
}

const HISTORY_KEY = 'njia_gold_options_history_v1';
const PASTE_KEY = 'njia_gold_options_barchart_paste_v1';

export const GoldOptionsPanel: React.FC<GoldOptionsPanelProps> = ({
  liveSpotPrice,
  isNewsHazard,
  newsTitle,
  onLog,
}) => {
  const [expiryMode, setExpiryMode] = useState<GoldExpiryMode>('WEEKLY');
  const [selectedExpiryUnix, setSelectedExpiryUnix] = useState<number | null>(null);
  const [strikeWindow, setStrikeWindow] = useState<number>(50);
  const [gcOverride, setGcOverride] = useState<string>('');
  const [remoteCtx, setRemoteCtx] = useState<RemoteOptionsContext | null>(null);
  const [isLoadingCtx, setIsLoadingCtx] = useState(false);
  const [ctxError, setCtxError] = useState<string | null>(null);

  const [barchartPaste, setBarchartPaste] = useState<string>(() => {
    try {
      return localStorage.getItem(PASTE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [usePastedTable, setUsePastedTable] = useState<boolean>(() => {
    try {
      return Boolean(localStorage.getItem(PASTE_KEY)?.trim());
    } catch {
      return false;
    }
  });

  const [savedSnapshots, setSavedSnapshots] = useState<GoldOptionsDailySnapshot[]>(() => {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [scriptModal, setScriptModal] = useState<'pine' | 'python' | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);
  const [copiedLevels, setCopiedLevels] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(savedSnapshots.slice(0, 60)));
    } catch {
      // ignore
    }
  }, [savedSnapshots]);

  useEffect(() => {
    try {
      if (barchartPaste.trim()) localStorage.setItem(PASTE_KEY, barchartPaste);
      else localStorage.removeItem(PASTE_KEY);
    } catch {
      // ignore
    }
  }, [barchartPaste]);

  const fetchOptionsContext = useCallback(
    async (modeOverride?: GoldExpiryMode, expiryOverride?: number | null) => {
      const targetMode = modeOverride ?? expiryMode;
      const targetExpiry = expiryOverride !== undefined ? expiryOverride : selectedExpiryUnix;
      setIsLoadingCtx(true);
      setCtxError(null);
      try {
        const params = new URLSearchParams({ mode: targetMode });
        if (targetExpiry) params.set('expiry', String(targetExpiry));
        const resp = await fetch(`/api/gold/options-context?${params.toString()}`, {
          cache: 'no-store',
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const data: RemoteOptionsContext = await resp.json();
        setRemoteCtx(data);
        if (data.gldProxy?.selectedExpiryUnix && targetExpiry === null) {
          setSelectedExpiryUnix(data.gldProxy.selectedExpiryUnix);
        }
        onLog?.(
          `[GC OPTIONS] Synced GC ${data.gcPrice ? `$${data.gcPrice.toFixed(2)}` : 'n/a'} · GVZ ${
            data.gvzCurrent ? data.gvzCurrent.toFixed(2) : 'n/a'
          } · Basis ${data.basis !== null ? `${data.basis >= 0 ? '+' : ''}${data.basis.toFixed(2)}` : 'n/a'}.`,
          'info'
        );
      } catch (err: any) {
        setCtxError(`Failed to extract live GC / GVZ feeds: ${err?.message || 'Network error'}`);
      } finally {
        setIsLoadingCtx(false);
      }
    },
    [expiryMode, selectedExpiryUnix, onLog]
  );

  useEffect(() => {
    fetchOptionsContext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const effectiveSpotPrice = useMemo(() => {
    if (liveSpotPrice > 500) return liveSpotPrice;
    if (remoteCtx?.xauSpotPrice && remoteCtx.xauSpotPrice > 500) return remoteCtx.xauSpotPrice;
    return 3650;
  }, [liveSpotPrice, remoteCtx?.xauSpotPrice]);

  const effectiveGcPrice = useMemo(() => {
    const manual = Number(gcOverride);
    if (gcOverride.trim() !== '' && Number.isFinite(manual) && manual > 500 && manual < 20000) {
      return manual;
    }
    if (remoteCtx?.gcPrice && remoteCtx.gcPrice > 500) return remoteCtx.gcPrice;
    return Number((effectiveSpotPrice + 25).toFixed(2));
  }, [gcOverride, remoteCtx?.gcPrice, effectiveSpotPrice]);

  const parsedBarchart = useMemo(() => {
    if (!barchartPaste.trim()) return null;
    const days = expiryMode === 'MONTHLY' ? 30 : 7;
    return parseBarchartGoldTable(barchartPaste, {
      gcPrice: effectiveGcPrice,
      daysToExpiry: days,
    });
  }, [barchartPaste, effectiveGcPrice, expiryMode]);

  const activeSource: GoldOptionsDataSource =
    usePastedTable && parsedBarchart && parsedBarchart.rows.length > 0
      ? 'BARCHART_PASTE'
      : 'GLD_SCALED_PROXY';

  const activeRows: GoldOptionRow[] =
    activeSource === 'BARCHART_PASTE' && parsedBarchart
      ? parsedBarchart.rows
      : remoteCtx?.gldProxy?.rows || [];

  const expiryLabel = useMemo(() => {
    if (activeSource === 'BARCHART_PASTE') {
      return expiryMode === 'MONTHLY' ? 'Barchart Monthly (Swing)' : 'Barchart Weekly (Intraday/1–3d)';
    }
    const found = remoteCtx?.gldProxy?.availableExpiries.find(
      (e) => e.unix === remoteCtx?.gldProxy?.selectedExpiryUnix
    );
    return found ? `${found.date} (${found.dte} DTE)` : expiryMode;
  }, [activeSource, expiryMode, remoteCtx?.gldProxy]);

  const analysis = useMemo(() => {
    return analyzeGoldOptionsChain({
      source: activeSource,
      gcPrice: effectiveGcPrice,
      xauSpotPrice: effectiveSpotPrice,
      rows: activeRows,
      gvzCurrent: remoteCtx?.gvzCurrent ?? null,
      gvzYearHistory: remoteCtx?.gvzYearHistory ?? [],
      expiryMode,
      expiryLabel,
      strikeWindowDollars: strikeWindow,
      previousSnapshots: savedSnapshots,
      isNewsWindow: isNewsHazard,
      newsTitle,
    });
  }, [
    activeSource,
    effectiveGcPrice,
    effectiveSpotPrice,
    activeRows,
    remoteCtx?.gvzCurrent,
    remoteCtx?.gvzYearHistory,
    expiryMode,
    expiryLabel,
    strikeWindow,
    savedSnapshots,
    isNewsHazard,
    newsTitle,
  ]);

  const handleSaveDailySnapshot = () => {
    const today = new Date().toISOString().slice(0, 10);
    const snap: GoldOptionsDailySnapshot = {
      date: today,
      savedAt: new Date().toISOString(),
      gcPrice: analysis.gcPrice,
      xauSpotPrice: analysis.xauSpotPrice,
      basis: analysis.basis,
      gvz: analysis.checks.iv.benchmark === 'GVZ' ? analysis.checks.iv.current : null,
      gvzPercentile1Y: analysis.checks.iv.percentile1Y,
      atmIv:
        analysis.checks.iv.benchmark === 'ATM_IV'
          ? analysis.checks.iv.current
          : analysis.checks.skew.call25Iv !== null && analysis.checks.skew.put25Iv !== null
          ? Number(((analysis.checks.skew.call25Iv + analysis.checks.skew.put25Iv) / 2).toFixed(2))
          : null,
      atmGamma: analysis.checks.gamma.atmGamma,
      atmVega: analysis.checks.vega.atmVega,
      skew25Delta: analysis.checks.skew.skewValue,
      topLevelsSpot: analysis.topLevels.map((l) => l.spotStrike),
      verdict: analysis.verdict,
      source: analysis.source,
    };
    setSavedSnapshots((prev) => [snap, ...prev.filter((s) => s.date !== today)].slice(0, 60));
    onLog?.(
      `[GC OPTIONS] Saved ${today} snapshot (Basis ${snap.basis >= 0 ? '+' : ''}${snap.basis.toFixed(2)}, Skew ${
        snap.skew25Delta !== null ? `${snap.skew25Delta >= 0 ? '+' : ''}${snap.skew25Delta.toFixed(2)}%` : 'n/a'
      }).`,
      'profit'
    );
  };

  const generatedScript = useMemo(() => {
    if (scriptModal === 'pine') return generateGoldOptionsPineScript(analysis);
    if (scriptModal === 'python') return generateGoldOptionsPythonScript(analysis);
    return '';
  }, [scriptModal, analysis]);

  const handleCopyScript = () => {
    navigator.clipboard.writeText(generatedScript);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 1800);
  };

  const handleDownloadScript = () => {
    const ext = scriptModal === 'pine' ? 'pine' : 'py';
    const name = scriptModal === 'pine' ? 'GC_GammaOI_XAUUSD_Levels.pine' : 'gc_options_analyzer.py';
    const blob = new Blob([generatedScript], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    onLog?.(`[EXPORT] Downloaded ${name} (${ext.toUpperCase()}).`, 'info');
  };

  const handleCopySpotLevels = () => {
    const text = analysis.topLevels
      .map(
        (l) =>
          `#${l.rank} XAUUSD ${l.spotStrike.toFixed(2)} (GC ${l.gcStrike.toFixed(2)} - basis ${
            analysis.basis >= 0 ? '+' : ''
          }${analysis.basis.toFixed(2)}) | G×OI ${l.totalGammaOi.toFixed(3)}`
      )
      .join('\n');
    navigator.clipboard.writeText(text);
    setCopiedLevels(true);
    setTimeout(() => setCopiedLevels(false), 1800);
  };

  const maxBarGex = useMemo(
    () => Math.max(0.0001, ...analysis.windowLevels.map((l) => l.totalGammaOi)),
    [analysis.windowLevels]
  );

  const verdictStyle =
    analysis.verdict === 'REVERSAL'
      ? 'border-amber-400/50 bg-amber-500/10 text-amber-200'
      : analysis.verdict === 'BREAKOUT'
      ? 'border-emerald-400/50 bg-emerald-500/10 text-emerald-200'
      : 'border-cyan-500/35 bg-[#041226] text-slate-200';

  const verdictTextColor =
    analysis.verdict === 'REVERSAL'
      ? 'text-amber-300'
      : analysis.verdict === 'BREAKOUT'
      ? 'text-emerald-400'
      : 'text-slate-300';

  return (
    <div className="space-y-4 tabular-nums">
      {/* 1. HEADER & LIVE EXTRACTION CONTROLS */}
      <div className="jarvis-hud-panel rounded-xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-black tracking-[0.14em] text-cyan-200 uppercase">
                COMEX GC Options, Basis & Gamma×OI Desk
              </h3>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                  activeSource === 'BARCHART_PASTE'
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                    : 'bg-cyan-500/15 border-cyan-400/40 text-cyan-300'
                }`}
              >
                {activeSource === 'BARCHART_PASTE' ? 'BARCHART GC PASTE' : 'AUTO: GLD-SCALED LIVE PROXY'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1">
              Extracts live COMEX GC price & official CBOE GVZ 1-year history automatically. Paste your Barchart GC table anytime for exact COMEX strikes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => fetchOptionsContext()}
              disabled={isLoadingCtx}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#071830] hover:bg-[#0d274d] text-cyan-200 border border-cyan-500/35 font-semibold cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${isLoadingCtx ? 'animate-spin' : ''}`} />
              <span>{isLoadingCtx ? 'Extracting...' : 'Refresh Feeds'}</span>
            </button>
            <button
              type="button"
              onClick={handleSaveDailySnapshot}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 font-semibold cursor-pointer"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Save Today</span>
            </button>
            <button
              type="button"
              onClick={() => setScriptModal('pine')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#071830] hover:bg-[#0d274d] text-emerald-300 border border-emerald-500/35 font-semibold cursor-pointer"
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Pine Script</span>
            </button>
            <button
              type="button"
              onClick={() => setScriptModal('python')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#071830] hover:bg-[#0d274d] text-purple-300 border border-purple-500/35 font-semibold cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Python Tool</span>
            </button>
          </div>
        </div>

        {ctxError && (
          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{ctxError}</span>
          </div>
        )}

        {/* Controls & Basis Conversion Strip */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5 text-xs">
          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25">
            <div className="text-[10px] text-slate-400 uppercase font-mono">COMEX GC Price</div>
            <div className="flex items-center gap-1.5 mt-1">
              <input
                type="number"
                step="0.1"
                value={gcOverride}
                onChange={(e) => setGcOverride(e.target.value)}
                placeholder={effectiveGcPrice.toFixed(2)}
                className="w-full bg-transparent text-amber-300 font-mono font-bold text-sm outline-none placeholder:text-amber-300"
                title="Override if using a specific contract month (e.g. GCZ26)"
              />
            </div>
            <div className="text-[9px] text-slate-500 truncate mt-0.5">
              {gcOverride.trim() ? 'Manual Override' : remoteCtx?.gcSource || 'Auto-fetching'}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25">
            <div className="text-[10px] text-slate-400 uppercase font-mono">Spot XAU/USD</div>
            <div className="text-sm font-mono font-bold text-white mt-1">
              ${effectiveSpotPrice.toFixed(2)}
            </div>
            <div className="text-[9px] text-slate-500 mt-0.5">Live chart quote</div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-amber-500/35">
            <div className="text-[10px] text-amber-300 uppercase font-mono">Basis (GC - Spot)</div>
            <div className="text-sm font-mono font-bold text-amber-300 mt-1">
              {analysis.basis >= 0 ? `+${analysis.basis.toFixed(2)}` : analysis.basis.toFixed(2)}
            </div>
            <div className="text-[9px] text-slate-400 mt-0.5">Subtracted from GC strikes</div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25">
            <div className="text-[10px] text-slate-400 uppercase font-mono">Expiry Mode</div>
            <div className="flex gap-1 mt-1">
              {(['WEEKLY', 'MONTHLY'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setExpiryMode(m);
                    setSelectedExpiryUnix(null);
                    fetchOptionsContext(m, null);
                  }}
                  className={`flex-1 py-1 rounded text-[10px] font-bold cursor-pointer ${
                    expiryMode === m
                      ? 'bg-cyan-400 text-[#020a18]'
                      : 'bg-[#071830] text-slate-300 hover:text-white'
                  }`}
                >
                  {m === 'WEEKLY' ? 'Weekly' : 'Monthly'}
                </button>
              ))}
            </div>
            <div className="text-[9px] text-slate-500 mt-0.5 truncate">{expiryLabel}</div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25">
            <div className="text-[10px] text-slate-400 uppercase font-mono">Contract Date</div>
            <select
              value={selectedExpiryUnix ?? ''}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (Number.isFinite(val) && val > 0) {
                  setSelectedExpiryUnix(val);
                  fetchOptionsContext(expiryMode, val);
                }
              }}
              disabled={!remoteCtx?.gldProxy?.availableExpiries.length}
              className="w-full mt-1 bg-[#071830] border border-cyan-500/25 rounded px-1.5 py-1 text-[11px] text-cyan-200 font-mono outline-none disabled:opacity-50"
            >
              {(remoteCtx?.gldProxy?.availableExpiries || []).map((ex) => (
                <option key={ex.unix} value={ex.unix}>
                  {ex.date} ({ex.dte}d{ex.isMonthly ? ' M' : ''})
                </option>
              ))}
            </select>
            <div className="text-[9px] text-slate-500 mt-0.5">
              {remoteCtx?.gldProxy ? `GLD $${remoteCtx.gldProxy.gldSpot} ×${remoteCtx.gldProxy.scaleFactor}` : 'Loading'}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25">
            <div className="text-[10px] text-slate-400 uppercase font-mono">Strike Window (±$)</div>
            <input
              type="number"
              min={15}
              max={200}
              step={5}
              value={strikeWindow}
              onChange={(e) => setStrikeWindow(Math.max(15, Math.min(200, Number(e.target.value) || 50)))}
              className="w-full mt-1 bg-[#071830] border border-cyan-500/25 rounded px-2 py-0.5 text-sm font-mono font-bold text-white outline-none"
            />
            <div className="text-[9px] text-slate-500 mt-0.5">
              {analysis.strikesInWindow}/{analysis.strikesScanned} rows in range
            </div>
          </div>
        </div>
      </div>

      {/* 2. VERDICT BANNER */}
      <div className={`rounded-xl border p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${verdictStyle}`}>
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-[10px] font-mono uppercase tracking-[0.16em] text-slate-400">
              SESSION VERDICT
            </span>
            <span className={`text-lg font-black tracking-[0.1em] uppercase ${verdictTextColor}`}>
              {analysis.verdict.replace('_', ' ')}
            </span>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold flex items-center gap-1 ${
                analysis.bias === 'BULLISH'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : analysis.bias === 'BEARISH'
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'bg-slate-700/60 text-slate-300'
              }`}
            >
              {analysis.bias === 'BULLISH' && <TrendingUp className="w-3 h-3" />}
              {analysis.bias === 'BEARISH' && <TrendingDown className="w-3 h-3" />}
              {analysis.bias} · {analysis.confidence}%
            </span>
          </div>
          <div className="space-y-0.5 text-xs text-slate-300">
            {analysis.reasons.map((r, i) => (
              <div key={i} className="flex items-start gap-1.5">
                <span className="text-cyan-400 mt-0.5">▸</span>
                <span>{r}</span>
              </div>
            ))}
          </div>
        </div>

        {analysis.nearestLevel && (
          <div className="p-3 rounded-lg bg-[#030b18]/90 border border-cyan-500/25 shrink-0 min-w-[210px] font-mono">
            <div className="text-[10px] text-slate-400 uppercase">Nearest Key XAU/USD Level</div>
            <div className="text-xl font-black text-cyan-300 mt-0.5">
              ${analysis.nearestLevel.spotStrike.toFixed(2)}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              GC {analysis.nearestLevel.gcStrike.toFixed(2)} ·{' '}
              {analysis.nearestLevel.distanceFromSpot >= 0
                ? `+$${analysis.nearestLevel.distanceFromSpot.toFixed(2)}`
                : `-$${Math.abs(analysis.nearestLevel.distanceFromSpot).toFixed(2)}`}{' '}
              from spot
            </div>
          </div>
        )}
      </div>

      {/* 3. THE FIVE GOLD-SPECIFIC CHECKS (+ THETA SANITY) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
        {/* Check 1: Gamma x OI */}
        <div className="jarvis-hud-panel rounded-xl p-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-cyan-300 font-bold uppercase">1. Gamma High</span>
            <span className="px-1.5 py-0.5 rounded bg-[#071830] text-slate-300">{analysis.checks.gamma.regime}</span>
          </div>
          <div className="text-base font-mono font-bold text-white">
            {analysis.checks.gamma.atmGamma !== null ? analysis.checks.gamma.atmGamma.toFixed(5) : '—'}
          </div>
          <p className="text-[11px] text-slate-400 leading-snug">{analysis.checks.gamma.summary}</p>
        </div>

        {/* Check 2: GVZ / IV Percentile */}
        <div className="jarvis-hud-panel rounded-xl p-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-cyan-300 font-bold uppercase">2. IV ({analysis.checks.iv.benchmark})</span>
            <span
              className={`px-1.5 py-0.5 rounded font-bold ${
                analysis.checks.iv.regime === 'LOW'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : analysis.checks.iv.regime === 'HIGH'
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'bg-[#071830] text-slate-300'
              }`}
            >
              {analysis.checks.iv.regime}
              {analysis.checks.iv.percentile1Y !== null ? ` ${analysis.checks.iv.percentile1Y.toFixed(0)}%ile` : ''}
            </span>
          </div>
          <div className="text-base font-mono font-bold text-white">
            {analysis.checks.iv.current !== null ? analysis.checks.iv.current.toFixed(2) : '—'}
            {analysis.checks.iv.benchmark === 'ATM_IV' && analysis.checks.iv.current !== null ? '%' : ''}
          </div>
          <p className="text-[11px] text-slate-400 leading-snug">{analysis.checks.iv.summary}</p>
        </div>

        {/* Check 3: Vega */}
        <div className="jarvis-hud-panel rounded-xl p-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-amber-300 font-bold uppercase">3. Vega (Test)</span>
            <span className="px-1.5 py-0.5 rounded bg-[#071830] text-slate-300">{analysis.checks.vega.regime}</span>
          </div>
          <div className="text-base font-mono font-bold text-white">
            {analysis.checks.vega.atmVega !== null ? analysis.checks.vega.atmVega.toFixed(4) : '—'}
          </div>
          <p className="text-[11px] text-slate-400 leading-snug">{analysis.checks.vega.summary}</p>
        </div>

        {/* Check 4: 25Δ IV Skew */}
        <div className="jarvis-hud-panel rounded-xl p-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-cyan-300 font-bold uppercase">4. 25Δ IV Skew</span>
            <span
              className={`px-1.5 py-0.5 rounded font-bold ${
                analysis.checks.skew.bias === 'BULLISH'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : analysis.checks.skew.bias === 'BEARISH'
                  ? 'bg-rose-500/20 text-rose-300'
                  : 'bg-[#071830] text-slate-300'
              }`}
            >
              {analysis.checks.skew.bias}
            </span>
          </div>
          <div className="text-base font-mono font-bold text-white">
            {analysis.checks.skew.skewValue !== null
              ? `${analysis.checks.skew.skewValue >= 0 ? '+' : ''}${analysis.checks.skew.skewValue.toFixed(2)}%`
              : '—'}
            {analysis.checks.skew.changeVsYesterday !== null && (
              <span className="ml-1.5 text-[10px] text-slate-400 font-normal">
                ({analysis.checks.skew.changeVsYesterday >= 0 ? '+' : ''}
                {analysis.checks.skew.changeVsYesterday.toFixed(2)} vs prev)
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400 leading-snug">
            C(+0.25Δ): {analysis.checks.skew.call25Iv?.toFixed(1) ?? '—'}% · P(−0.25Δ):{' '}
            {analysis.checks.skew.put25Iv?.toFixed(1) ?? '—'}%
          </p>
        </div>

        {/* Check 5: Delta & Theta */}
        <div className="jarvis-hud-panel rounded-xl p-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-cyan-300 font-bold uppercase">5. Delta & Theta</span>
            <span
              className={`px-1.5 py-0.5 rounded flex items-center gap-1 ${
                analysis.checks.theta.isSaneNegative
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              <ShieldCheck className="w-3 h-3" />
              {analysis.checks.theta.isSaneNegative ? 'Θ OK' : 'CHECK Θ'}
            </span>
          </div>
          <div className="text-[11px] font-mono text-white space-y-0.5">
            <div>
              Buy: <span className="text-emerald-400">{analysis.checks.delta.bestCall ? `${analysis.checks.delta.bestCall.strike}C (Δ+${analysis.checks.delta.bestCall.delta.toFixed(2)})` : 'none'}</span>
            </div>
            <div>
              Sell: <span className="text-rose-400">{analysis.checks.delta.bestPut ? `${analysis.checks.delta.bestPut.strike}P (Δ${analysis.checks.delta.bestPut.delta.toFixed(2)})` : 'none'}</span>
            </div>
          </div>
          <p className="text-[10px] text-slate-400 leading-snug">{analysis.checks.theta.summary}</p>
        </div>
      </div>

      {/* 4. TOP 3 KEY LEVELS + GAMMA×OI DISTRIBUTION BAR CHART */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 jarvis-hud-panel rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
            <span className="text-[11px] font-bold tracking-[0.14em] text-cyan-300 uppercase">
              Top 3 Gamma × Open Interest Levels (GC → XAU/USD)
            </span>
            <button
              type="button"
              onClick={handleCopySpotLevels}
              disabled={analysis.topLevels.length === 0}
              className="flex items-center gap-1 text-[11px] text-amber-300 hover:text-amber-200 cursor-pointer disabled:opacity-40"
            >
              {copiedLevels ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedLevels ? 'Copied!' : 'Copy Levels'}</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="text-[10px] text-slate-400 border-b border-cyan-500/15">
                  <th className="py-1.5 px-2">Rank</th>
                  <th className="py-1.5 px-2">GC Strike</th>
                  <th className="py-1.5 px-2">− Basis</th>
                  <th className="py-1.5 px-2 text-cyan-300">XAU/USD Level</th>
                  <th className="py-1.5 px-2">Dist</th>
                  <th className="py-1.5 px-2">Call / Put OI</th>
                  <th className="py-1.5 px-2 text-right">Gamma × OI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/10">
                {analysis.topLevels.map((lvl) => (
                  <tr key={lvl.gcStrike} className="hover:bg-[#071830]">
                    <td className="py-2 px-2 font-bold text-amber-300">#{lvl.rank}</td>
                    <td className="py-2 px-2 text-slate-300">{lvl.gcStrike.toFixed(2)}</td>
                    <td className="py-2 px-2 text-slate-500">
                      {analysis.basis >= 0 ? `-${analysis.basis.toFixed(2)}` : `+${Math.abs(analysis.basis).toFixed(2)}`}
                    </td>
                    <td className="py-2 px-2 font-bold text-cyan-300">${lvl.spotStrike.toFixed(2)}</td>
                    <td className={`py-2 px-2 ${lvl.distanceFromSpot >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {lvl.distanceFromSpot >= 0 ? `+$${lvl.distanceFromSpot.toFixed(2)}` : `-$${Math.abs(lvl.distanceFromSpot).toFixed(2)}`}
                    </td>
                    <td className="py-2 px-2 text-slate-300">
                      <span className="text-emerald-400">{lvl.callOi.toLocaleString()}</span> /{' '}
                      <span className="text-rose-400">{lvl.putOi.toLocaleString()}</span>
                    </td>
                    <td className="py-2 px-2 text-right font-bold text-white">{lvl.totalGammaOi.toFixed(3)}</td>
                  </tr>
                ))}
                {analysis.topLevels.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-5 text-center text-slate-500">
                      No strike data loaded yet. Wait for live proxy extraction or paste your Barchart GC table.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Visual Gamma x OI Distribution inside ±$window */}
          {analysis.windowLevels.length > 0 && (
            <div className="pt-2 space-y-1">
              <div className="text-[10px] font-mono text-slate-400 uppercase mb-1.5">
                Strike Gamma × OI Profile (±${strikeWindow} around GC {analysis.gcPrice.toFixed(0)})
              </div>
              <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                {analysis.windowLevels.map((lvl) => {
                  const pct = Math.max(2, Math.round((lvl.totalGammaOi / maxBarGex) * 100));
                  const isTop = analysis.topLevels.some((t) => t.gcStrike === lvl.gcStrike);
                  const isAtm = analysis.atmStrikeGc === lvl.gcStrike;
                  return (
                    <div key={lvl.gcStrike} className="flex items-center gap-2 text-[10px] font-mono">
                      <span className={`w-20 shrink-0 ${isAtm ? 'text-amber-300 font-bold' : 'text-slate-400'}`}>
                        ${lvl.spotStrike.toFixed(1)}
                      </span>
                      <div className="flex-1 h-3 rounded bg-[#030c1a] overflow-hidden flex">
                        <div
                          className={`h-full transition-all ${
                            isTop
                              ? 'bg-gradient-to-r from-cyan-400 to-amber-300 shadow-[0_0_8px_rgba(0,229,255,0.45)]'
                              : lvl.dominantSide === 'CALL_HEAVY'
                              ? 'bg-emerald-500/65'
                              : lvl.dominantSide === 'PUT_HEAVY'
                              ? 'bg-rose-500/65'
                              : 'bg-cyan-600/60'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-16 text-right text-slate-300 shrink-0">{lvl.totalGammaOi.toFixed(2)}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* 5. BARCHART TABLE PASTE PARSER */}
        <div className="xl:col-span-5 jarvis-hud-panel rounded-xl p-4 space-y-3 flex flex-col">
          <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
            <div className="flex items-center gap-1.5">
              <ClipboardPaste className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-[11px] font-bold tracking-[0.14em] text-amber-300 uppercase">
                Paste Barchart GC Table
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[10px]">
              <button
                type="button"
                onClick={() => {
                  setBarchartPaste(SAMPLE_BARCHART_GC_TABLE);
                  setUsePastedTable(true);
                }}
                className="px-2 py-0.5 rounded bg-[#071830] hover:bg-[#0d274d] text-cyan-300 border border-cyan-500/30 cursor-pointer"
              >
                Load Sample
              </button>
              {barchartPaste.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setBarchartPaste('');
                    setUsePastedTable(false);
                  }}
                  className="px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 cursor-pointer"
                >
                  Clear (Use Live)
                </button>
              )}
            </div>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            On Barchart, open <strong className="text-slate-200">GC</strong> → <strong className="text-slate-200">Volatility & Greeks</strong> (or <strong className="text-slate-200">Options</strong>), select your Weekly or Monthly expiry, copy strikes within ±$50, and paste below. Missing Greeks auto-compute via Black-Scholes.
          </p>

          <textarea
            value={barchartPaste}
            onChange={(e) => {
              setBarchartPaste(e.target.value);
              setUsePastedTable(Boolean(e.target.value.trim()));
            }}
            placeholder={`Paste TSV/CSV rows here, e.g.:\nStrike,Type,IV,Delta,Gamma,Theta,Vega,Open Int\n3680.00,Call,23.6%,0.43,0.0047,-0.45,1.35,4180\n3680.00,Put,23.0%,-0.57,0.0046,-0.42,1.33,1760`}
            className="w-full h-40 p-2.5 rounded-lg bg-[#030b18] border border-cyan-500/25 text-[11px] font-mono text-cyan-100 placeholder:text-slate-600 outline-none focus:border-amber-400/50 resize-none"
          />

          {parsedBarchart && (
            <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/20 text-[11px] space-y-1">
              <div className="flex items-center justify-between font-mono">
                <span className="text-emerald-300">
                  Parsed {parsedBarchart.rows.length} rows ({parsedBarchart.detectedFormat})
                </span>
                <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={usePastedTable}
                    onChange={(e) => setUsePastedTable(e.target.checked)}
                    className="accent-amber-400"
                  />
                  <span>Active</span>
                </label>
              </div>
              {parsedBarchart.warnings.map((w, i) => (
                <div key={i} className="text-amber-300 text-[10px]">
                  • {w}
                </div>
              ))}
            </div>
          )}

          {/* Caveats Box */}
          <div className="p-2.5 rounded-lg bg-amber-500/5 border border-amber-500/25 text-[10px] text-slate-400 space-y-1 mt-auto">
            <div className="flex items-center gap-1 text-amber-300 font-semibold">
              <Info className="w-3 h-3" /> Key Gold Caveats & Source Note
            </div>
            {analysis.caveats.map((c, i) => (
              <div key={i}>• {c}</div>
            ))}
          </div>
        </div>
      </div>

      {/* 6. SAVED DAILY ROUTINE HISTORY (Skew / Gamma / Vega / Basis Tracking) */}
      <div className="jarvis-hud-panel rounded-xl p-4 space-y-2.5">
        <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
          <span className="text-[11px] font-bold tracking-[0.14em] text-cyan-300 uppercase">
            Daily Routine Log ({savedSnapshots.length} saved days — compares Skew, Gamma & Vega)
          </span>
          {savedSnapshots.length > 0 && (
            <button
              type="button"
              onClick={() => setSavedSnapshots([])}
              className="text-[11px] text-rose-400 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" /> Clear
            </button>
          )}
        </div>
        {savedSnapshots.length > 0 ? (
          <div className="overflow-x-auto max-h-44 overflow-y-auto">
            <table className="w-full text-left text-[11px] font-mono">
              <thead>
                <tr className="text-slate-400 border-b border-cyan-500/15">
                  <th className="py-1.5 px-2">Date</th>
                  <th className="py-1.5 px-2">GC</th>
                  <th className="py-1.5 px-2">Spot</th>
                  <th className="py-1.5 px-2">Basis</th>
                  <th className="py-1.5 px-2">GVZ (%ile)</th>
                  <th className="py-1.5 px-2">25Δ Skew</th>
                  <th className="py-1.5 px-2">ATM Γ</th>
                  <th className="py-1.5 px-2">ATM V</th>
                  <th className="py-1.5 px-2">Top XAUUSD Levels</th>
                  <th className="py-1.5 px-2 text-right">Verdict</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/10 text-slate-300">
                {savedSnapshots.map((s) => (
                  <tr key={s.date}>
                    <td className="py-1.5 px-2 text-white">{s.date}</td>
                    <td className="py-1.5 px-2">${s.gcPrice.toFixed(1)}</td>
                    <td className="py-1.5 px-2">${s.xauSpotPrice.toFixed(1)}</td>
                    <td className="py-1.5 px-2 text-amber-300">{s.basis >= 0 ? `+${s.basis.toFixed(2)}` : s.basis.toFixed(2)}</td>
                    <td className="py-1.5 px-2">{s.gvz !== null ? `${s.gvz.toFixed(1)} (${s.gvzPercentile1Y?.toFixed(0) ?? '--'}%)` : '—'}</td>
                    <td className="py-1.5 px-2">{s.skew25Delta !== null ? `${s.skew25Delta >= 0 ? '+' : ''}${s.skew25Delta.toFixed(2)}%` : '—'}</td>
                    <td className="py-1.5 px-2">{s.atmGamma !== null ? s.atmGamma.toFixed(5) : '—'}</td>
                    <td className="py-1.5 px-2">{s.atmVega !== null ? s.atmVega.toFixed(4) : '—'}</td>
                    <td className="py-1.5 px-2 text-cyan-300">{s.topLevelsSpot.map((v) => v.toFixed(1)).join(' · ')}</td>
                    <td className="py-1.5 px-2 text-right font-bold">{s.verdict}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-4 text-center text-xs text-slate-500">
            Click <strong className="text-amber-300">Save Today</strong> once per session to track day-over-day Skew flips, Basis drift, ATM Gamma & Vega range.
          </div>
        )}
      </div>

      {/* EXPORT MODAL: PINE SCRIPT v5 / PYTHON 3 ANALYZER */}
      {scriptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="bg-[#0b1120] border border-cyan-500/35 rounded-2xl w-full max-w-4xl p-5 shadow-2xl space-y-3 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  {scriptModal === 'pine' ? (
                    <Code2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Terminal className="w-4 h-4 text-purple-400" />
                  )}
                  {scriptModal === 'pine'
                    ? 'TradingView Pine Script v5 — XAU/USD Gamma×OI Levels'
                    : 'Python 3 Tool — Barchart GC Table Analyzer'}
                </h3>
                <p className="text-xs text-slate-400">
                  {scriptModal === 'pine'
                    ? 'Plots your Top 3 basis-adjusted XAU/USD levels, alerts, and GVZ/Skew verdict HUD directly on TradingView.'
                    : 'Standalone script: paste your Barchart GC table, subtracts basis, computes 25Δ skew & Gamma×OI levels, prints verdict.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyScript}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  {copiedScript ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedScript ? 'Copied!' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadScript}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{scriptModal === 'pine' ? 'Download .pine' : 'Download .py'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setScriptModal(null)}
                  className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-auto p-4 rounded-xl bg-[#030712] border border-slate-800 text-[11px] font-mono text-cyan-200 whitespace-pre">
              {generatedScript}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
