/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * COMEX Gold (GC) Options, Black-76 Greeks, Simultaneous Basis, Net GEX & Outcome Desk
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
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
  Upload,
  Bell,
  BellOff,
  Cloud,
  Merge,
  Award,
  BookOpen,
} from 'lucide-react';
import { GoldOptionsManualModal } from './GoldOptionsManualModal.tsx';
import { GoldDiscrepancyCalculator } from './GoldDiscrepancyCalculator.tsx';
import {
  analyzeGoldOptionsChain,
  generateGoldOptionsPineScript,
  generateGoldOptionsPythonScript,
  gradeGoldOptionsSnapshots,
  mergeBarchartGoldTables,
  parseBarchartGoldTable,
  SAMPLE_BARCHART_GC_TABLE,
  type GoldBasisQuality,
  type GoldExpiryMode,
  type GoldGvzPoint,
  type GoldOptionRow,
  type GoldOptionsDailySnapshot,
  type GoldOptionsDataSource,
} from '../../utils/goldOptionsEngine.ts';
import {
  GOLD_OPTIONS_HYDRATED_EVENT,
  scheduleTradingCloudPush,
} from '../../utils/tradingCloudSync.ts';
import { auth } from '../../lib/firebase.ts';

interface GoldOptionsPanelProps {
  liveSpotPrice: number;
  isNewsHazard: boolean;
  newsTitle?: string;
  onLog?: (text: string, type: 'info' | 'trade' | 'alert' | 'profit') => void;
}

interface RemoteContractOption {
  symbol: string;
  label: string;
}

interface RemoteOptionsContext {
  success: boolean;
  contractSymbol?: string;
  availableContracts?: RemoteContractOption[];
  gcPrice: number | null;
  gcSource: string;
  xauSpotPrice: number | null;
  xauSource?: string;
  basis: number | null;
  basisQuality?: GoldBasisQuality;
  basisCapturedAt?: string;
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
const PASTE_GREEKS_KEY = 'njia_gold_options_barchart_greeks_v1';
const CTX_CACHE_KEY = 'njia_gold_options_ctx_cache_v1';
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB CSV safety limit

const DEFAULT_GC_CONTRACTS: RemoteContractOption[] = [
  { symbol: 'COMEX:GC1!', label: 'Front Active (GC1!)' },
  { symbol: 'COMEX:GCG2027', label: 'Feb 2027 (GCG27)' },
  { symbol: 'COMEX:GCJ2027', label: 'Apr 2027 (GCJ27)' },
  { symbol: 'COMEX:GCM2027', label: 'Jun 2027 (GCM27)' },
  { symbol: 'COMEX:GCQ2027', label: 'Aug 2027 (GCQ27)' },
];

function readCachedRemoteContext(): RemoteOptionsContext | null {
  try {
    const raw = localStorage.getItem(CTX_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RemoteOptionsContext;
    if (parsed && typeof parsed === 'object' && (parsed.gcPrice || parsed.gldProxy || parsed.gvzCurrent)) {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedRemoteContext(ctx: RemoteOptionsContext): void {
  try {
    localStorage.setItem(CTX_CACHE_KEY, JSON.stringify(ctx));
  } catch {
    // ignore storage quota errors
  }
}

async function fetchDirectTradingViewBasisFallback(
  contractSymbol: string,
  prevCtx: RemoteOptionsContext | null,
  fallbackSpot: number
): Promise<RemoteOptionsContext | null> {
  const upper = contractSymbol.toUpperCase();
  const cleanSym =
    upper === 'COMEX:GC1!' || /^COMEX:GC[FGHJKMNQUVXZ]20\d{2}$/.test(upper)
      ? upper
      : 'COMEX:GCG2027';

  const [gcResp, xauResp] = await Promise.all([
    fetch('https://scanner.tradingview.com/futures/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbols: { tickers: [cleanSym, 'COMEX:GC1!'] },
        columns: ['name', 'close'],
      }),
    }).catch(() => null),
    fetch('https://scanner.tradingview.com/cfd/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbols: { tickers: ['OANDA:XAUUSD', 'FX_IDC:XAUUSD'] },
        columns: ['name', 'close'],
      }),
    }).catch(() => null),
  ]);

  let gcPrice: number | null = null;
  let gcSymbol = cleanSym;
  let gcSource = 'Unavailable';
  if (gcResp?.ok) {
    const json = (await gcResp.json().catch(() => null)) as { data?: Array<{ s?: string; d?: unknown[] }> } | null;
    const list = Array.isArray(json?.data) ? json.data : [];
    const exact = list.find((r) => String(r?.s || '').toUpperCase() === cleanSym);
    const picked = exact || list.find((r) => Number(r?.d?.[1]) > 500 && Number(r?.d?.[1]) < 20000);
    const p = Number(picked?.d?.[1]);
    if (Number.isFinite(p) && p > 500 && p < 20000) {
      gcPrice = Number(p.toFixed(2));
      gcSymbol = String(picked?.s || cleanSym);
      gcSource = `TradingView Direct (${gcSymbol})`;
    }
  }

  let xauSpotPrice: number | null = null;
  let xauSource = 'Unavailable';
  let directBoth = false;
  if (xauResp?.ok) {
    const json = (await xauResp.json().catch(() => null)) as { data?: Array<{ s?: string; d?: unknown[] }> } | null;
    const list = Array.isArray(json?.data) ? json.data : [];
    const picked =
      list.find((r) => String(r?.s || '').toUpperCase() === 'OANDA:XAUUSD') ||
      list.find((r) => Number(r?.d?.[1]) > 500 && Number(r?.d?.[1]) < 20000);
    const p = Number(picked?.d?.[1]);
    if (Number.isFinite(p) && p > 500 && p < 20000) {
      xauSpotPrice = Number(p.toFixed(2));
      xauSource = `TradingView Direct (${String(picked?.s || 'OANDA:XAUUSD')})`;
      directBoth = gcPrice !== null;
    }
  }

  if (xauSpotPrice === null && fallbackSpot > 500) {
    xauSpotPrice = Number(fallbackSpot.toFixed(2));
    xauSource = 'Live Stream';
  }

  if (gcPrice === null && !prevCtx) return null;

  const finalGc = gcPrice ?? prevCtx?.gcPrice ?? null;
  const finalXau = xauSpotPrice ?? prevCtx?.xauSpotPrice ?? null;
  const basis =
    finalGc !== null && finalXau !== null && Math.abs(finalGc - finalXau) < 400
      ? Number((finalGc - finalXau).toFixed(2))
      : null;
  const nowIso = new Date().toISOString();

  return {
    success: Boolean(finalGc || prevCtx?.gldProxy || prevCtx?.gvzCurrent),
    contractSymbol: gcSymbol,
    availableContracts: prevCtx?.availableContracts?.length ? prevCtx.availableContracts : DEFAULT_GC_CONTRACTS,
    gcPrice: finalGc,
    gcSource: gcPrice !== null ? gcSource : prevCtx?.gcSource || 'Cached',
    xauSpotPrice: finalXau,
    xauSource: xauSpotPrice !== null ? xauSource : prevCtx?.xauSource || 'Cached',
    basis,
    basisQuality: directBoth ? 'SIMULTANEOUS_LIVE' : basis !== null ? 'CLIENT_SYNC' : 'STALE_CACHE',
    basisCapturedAt: nowIso,
    gvzCurrent: prevCtx?.gvzCurrent ?? null,
    gvzYearHistory: prevCtx?.gvzYearHistory || [],
    gldProxy: prevCtx?.gldProxy || null,
    barchartNote:
      'Synced live GC and XAU/USD directly via TradingView scanner. Paste Barchart GC Options + Volatility & Greeks CSV for exact COMEX strikes.',
    updatedAt: nowIso,
  };
}

function readSavedSnapshots(): GoldOptionsDailySnapshot[] {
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
}

function playTouchChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1175, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // ignore audio errors
  }
}

export const GoldOptionsPanel: React.FC<GoldOptionsPanelProps> = ({
  liveSpotPrice,
  isNewsHazard,
  newsTitle,
  onLog,
}) => {
  const [expiryMode, setExpiryMode] = useState<GoldExpiryMode>('WEEKLY');
  const [selectedContract, setSelectedContract] = useState<string>('COMEX:GCG2027');
  const [selectedExpiryUnix, setSelectedExpiryUnix] = useState<number | null>(null);
  const [strikeWindow, setStrikeWindow] = useState<number>(50);
  const [deltaBucketFilter, setDeltaBucketFilter] = useState<'ALL' | 'CORE'>('ALL');
  const [customDte, setCustomDte] = useState<number>(7);
  const [gcOverride, setGcOverride] = useState<string>('');
  const [profileMode, setProfileMode] = useState<'gross' | 'net'>('net');
  const [touchAlertsEnabled, setTouchAlertsEnabled] = useState<boolean>(false);
  const [lastAlertMsg, setLastAlertMsg] = useState<string | null>(null);
  const lastAlertTsRef = useRef<number>(0);

  const [remoteCtx, setRemoteCtx] = useState<RemoteOptionsContext | null>(() => readCachedRemoteContext());
  const [isLoadingCtx, setIsLoadingCtx] = useState(false);
  const [ctxError, setCtxError] = useState<string | null>(null);
  const [ctxNotice, setCtxNotice] = useState<string | null>(null);

  const [pasteMode, setPasteMode] = useState<'single' | 'merge'>('single');
  const [barchartPaste, setBarchartPaste] = useState<string>(() => {
    try {
      return localStorage.getItem(PASTE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [barchartGreeksPaste, setBarchartGreeksPaste] = useState<string>(() => {
    try {
      return localStorage.getItem(PASTE_GREEKS_KEY) || '';
    } catch {
      return '';
    }
  });
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [usePastedTable, setUsePastedTable] = useState<boolean>(() => {
    try {
      return Boolean(localStorage.getItem(PASTE_KEY)?.trim() || localStorage.getItem(PASTE_GREEKS_KEY)?.trim());
    } catch {
      return false;
    }
  });

  const [savedSnapshots, setSavedSnapshots] = useState<GoldOptionsDailySnapshot[]>(readSavedSnapshots);
  const [cloudHydrated, setCloudHydrated] = useState(false);

  const [scriptModal, setScriptModal] = useState<'pine' | 'python' | null>(null);
  const [isManualOpen, setIsManualOpen] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);
  const [copiedLevels, setCopiedLevels] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileTargetRef = useRef<'options' | 'greeks'>('options');

  // Persist snapshots locally & sync to Firestore when authenticated
  const persistSnapshots = useCallback((next: GoldOptionsDailySnapshot[]) => {
    const trimmed = next.slice(0, 120);
    setSavedSnapshots(trimmed);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore
    }
    scheduleTradingCloudPush();
  }, []);

  // Listen for Firestore cross-device hydration
  useEffect(() => {
    const handleHydrate = () => {
      setSavedSnapshots(readSavedSnapshots());
      setCloudHydrated(true);
    };
    window.addEventListener(GOLD_OPTIONS_HYDRATED_EVENT, handleHydrate);
    if (auth.currentUser) setCloudHydrated(true);
    return () => window.removeEventListener(GOLD_OPTIONS_HYDRATED_EVENT, handleHydrate);
  }, []);

  useEffect(() => {
    try {
      if (barchartPaste.trim()) localStorage.setItem(PASTE_KEY, barchartPaste);
      else localStorage.removeItem(PASTE_KEY);
    } catch {
      // ignore
    }
  }, [barchartPaste]);

  useEffect(() => {
    try {
      if (barchartGreeksPaste.trim()) localStorage.setItem(PASTE_GREEKS_KEY, barchartGreeksPaste);
      else localStorage.removeItem(PASTE_GREEKS_KEY);
    } catch {
      // ignore
    }
  }, [barchartGreeksPaste]);

  const fetchOptionsContext = useCallback(
    async (opts?: { mode?: GoldExpiryMode; expiry?: number | null; contract?: string; force?: boolean }) => {
      const targetMode = opts?.mode ?? expiryMode;
      const targetExpiry = opts?.expiry !== undefined ? opts.expiry : selectedExpiryUnix;
      const targetContract = opts?.contract ?? selectedContract;
      setIsLoadingCtx(true);
      setCtxError(null);
      setCtxNotice(null);
      try {
        const params = new URLSearchParams({ mode: targetMode, contract: targetContract });
        if (targetExpiry) params.set('expiry', String(targetExpiry));
        if (opts?.force) params.set('force', '1');
        const url = `/api/gold/options-context?${params.toString()}`;

        let resp: Response | null = null;
        let lastErr: Error | null = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const candidate = await fetch(url, { cache: 'no-store' });
            if (candidate.ok || candidate.status < 500 || attempt === 1) {
              resp = candidate;
              break;
            }
            lastErr = new Error(`HTTP ${candidate.status}`);
          } catch (e) {
            lastErr = e instanceof Error ? e : new Error('Network error');
            if (attempt === 1) break;
          }
          await new Promise((r) => setTimeout(r, 650));
        }

        if (!resp || !resp.ok) {
          if (resp && !resp.ok) {
            const errJson = (await resp.json().catch(() => null)) as { error?: string } | null;
            lastErr = new Error(errJson?.error ? `${errJson.error} (HTTP ${resp.status})` : `HTTP ${resp.status}`);
          }
          // Automatic permanent client-side fallback: fetch simultaneous GC + XAU/USD directly from TradingView
          const cached = readCachedRemoteContext();
          const directCtx = await fetchDirectTradingViewBasisFallback(targetContract, cached, liveSpotPrice);
          if (directCtx) {
            setRemoteCtx(directCtx);
            setCtxNotice(
              `Live ${String(directCtx.contractSymbol || targetContract).replace('COMEX:', '')} & XAU/USD synced directly from TradingView (options/GVZ proxy server unavailable).`
            );
            onLog?.(
              `[GC OPTIONS] Direct TV sync ${directCtx.contractSymbol || targetContract} ${
                directCtx.gcPrice ? `$${directCtx.gcPrice.toFixed(2)}` : 'n/a'
              } · Basis ${
                directCtx.basis !== null ? `${directCtx.basis >= 0 ? '+' : ''}${directCtx.basis.toFixed(2)}` : 'n/a'
              }.`,
              'info'
            );
            return;
          }
          throw lastErr || new Error('Network error');
        }

        const data: RemoteOptionsContext = await resp.json();
        setRemoteCtx(data);
        if (data.success) writeCachedRemoteContext(data);
        if (data.gldProxy?.selectedExpiryUnix && targetExpiry === null) {
          setSelectedExpiryUnix(data.gldProxy.selectedExpiryUnix);
        }
        onLog?.(
          `[GC OPTIONS] Synced ${data.contractSymbol || targetContract} ${
            data.gcPrice ? `$${data.gcPrice.toFixed(2)}` : 'n/a'
          } · GVZ ${data.gvzCurrent ? data.gvzCurrent.toFixed(2) : 'n/a'} · Basis ${
            data.basis !== null ? `${data.basis >= 0 ? '+' : ''}${data.basis.toFixed(2)}` : 'n/a'
          }.`,
          'info'
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Network error';
        setCtxError(`Failed to extract live GC / GVZ feeds: ${msg}`);
      } finally {
        setIsLoadingCtx(false);
      }
    },
    [expiryMode, selectedExpiryUnix, selectedContract, liveSpotPrice, onLog]
  );

  useEffect(() => {
    fetchOptionsContext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track whether spot / GC came from simultaneous live snapshot or fallback
  const isSimultaneousBasis =
    !gcOverride.trim() &&
    remoteCtx?.basisQuality === 'SIMULTANEOUS_LIVE' &&
    remoteCtx.gcPrice !== null &&
    remoteCtx.xauSpotPrice !== null;

  const basisSpotAnchor = useMemo(() => {
    if (isSimultaneousBasis && remoteCtx?.xauSpotPrice) return remoteCtx.xauSpotPrice;
    if (liveSpotPrice > 500) return liveSpotPrice;
    if (remoteCtx?.xauSpotPrice && remoteCtx.xauSpotPrice > 500) return remoteCtx.xauSpotPrice;
    return 0;
  }, [isSimultaneousBasis, remoteCtx?.xauSpotPrice, liveSpotPrice]);

  const effectiveSpotPrice = useMemo(() => {
    if (liveSpotPrice > 500) return liveSpotPrice;
    if (remoteCtx?.xauSpotPrice && remoteCtx.xauSpotPrice > 500) return remoteCtx.xauSpotPrice;
    return 0;
  }, [liveSpotPrice, remoteCtx?.xauSpotPrice]);

  const effectiveGcPrice = useMemo(() => {
    const manual = Number(gcOverride);
    if (gcOverride.trim() !== '' && Number.isFinite(manual) && manual > 500 && manual < 20000) {
      return manual;
    }
    if (remoteCtx?.gcPrice && remoteCtx.gcPrice > 500) return remoteCtx.gcPrice;
    return 0;
  }, [gcOverride, remoteCtx?.gcPrice]);

  const usingFallbackPrice = effectiveSpotPrice === 0 || effectiveGcPrice === 0;
  const safeSpotPrice = effectiveSpotPrice > 500 ? effectiveSpotPrice : 3650;
  const safeGcPrice = effectiveGcPrice > 500 ? effectiveGcPrice : safeSpotPrice + 25;

  const resolvedDteDays = useMemo(() => {
    if (usePastedTable && (barchartPaste.trim() || barchartGreeksPaste.trim())) {
      return Math.max(1, Math.min(365, customDte));
    }
    const found = remoteCtx?.gldProxy?.availableExpiries.find(
      (e) => e.unix === remoteCtx?.gldProxy?.selectedExpiryUnix
    );
    return found ? found.dte : customDte;
  }, [usePastedTable, barchartPaste, barchartGreeksPaste, customDte, remoteCtx?.gldProxy]);

  const parsedSingle = useMemo(() => {
    if (!barchartPaste.trim()) return null;
    return parseBarchartGoldTable(barchartPaste, {
      gcPrice: safeGcPrice,
      daysToExpiry: resolvedDteDays,
    });
  }, [barchartPaste, safeGcPrice, resolvedDteDays]);

  const parsedGreeks = useMemo(() => {
    if (pasteMode !== 'merge' || !barchartGreeksPaste.trim()) return null;
    return parseBarchartGoldTable(barchartGreeksPaste, {
      gcPrice: safeGcPrice,
      daysToExpiry: resolvedDteDays,
    });
  }, [pasteMode, barchartGreeksPaste, safeGcPrice, resolvedDteDays]);

  const mergedBarchartRows = useMemo(() => {
    if (pasteMode === 'merge') {
      return mergeBarchartGoldTables(
        parsedSingle?.rows || [],
        parsedGreeks?.rows || [],
        { gcPrice: safeGcPrice, daysToExpiry: resolvedDteDays }
      );
    }
    return parsedSingle?.rows || [];
  }, [pasteMode, parsedSingle, parsedGreeks, safeGcPrice, resolvedDteDays]);

  const activeSource: GoldOptionsDataSource =
    usePastedTable && mergedBarchartRows.length > 0 ? 'BARCHART_PASTE' : 'GLD_SCALED_PROXY';

  const activeRows: GoldOptionRow[] =
    activeSource === 'BARCHART_PASTE'
      ? mergedBarchartRows
      : remoteCtx?.gldProxy?.rows || [];

  const expiryLabel = useMemo(() => {
    if (activeSource === 'BARCHART_PASTE') {
      return `Barchart ${expiryMode === 'MONTHLY' ? 'Monthly' : 'Weekly'} (${resolvedDteDays} DTE)`;
    }
    const found = remoteCtx?.gldProxy?.availableExpiries.find(
      (e) => e.unix === remoteCtx?.gldProxy?.selectedExpiryUnix
    );
    return found ? `${found.date} (${found.dte} DTE)` : `${expiryMode} (${resolvedDteDays} DTE)`;
  }, [activeSource, expiryMode, resolvedDteDays, remoteCtx?.gldProxy]);

  // Basis uses simultaneous snapshot price when live GC+XAU arrived together
  const basisReferenceSpot = isSimultaneousBasis && basisSpotAnchor > 500 ? basisSpotAnchor : safeSpotPrice;

  const analysis = useMemo(() => {
    const out = analyzeGoldOptionsChain({
      source: activeSource,
      gcPrice: safeGcPrice,
      xauSpotPrice: basisReferenceSpot,
      rows: activeRows,
      gvzCurrent: remoteCtx?.gvzCurrent ?? null,
      gvzYearHistory: remoteCtx?.gvzYearHistory ?? [],
      expiryMode,
      expiryLabel,
      dteDays: resolvedDteDays,
      strikeWindowDollars: strikeWindow,
      previousSnapshots: savedSnapshots,
      isNewsWindow: isNewsHazard,
      newsTitle,
      minAbsDelta: deltaBucketFilter === 'CORE' ? 0.15 : 0,
      maxAbsDelta: deltaBucketFilter === 'CORE' ? 0.85 : 1,
    });
    return out;
  }, [
    activeSource,
    safeGcPrice,
    basisReferenceSpot,
    activeRows,
    remoteCtx?.gvzCurrent,
    remoteCtx?.gvzYearHistory,
    expiryMode,
    expiryLabel,
    resolvedDteDays,
    strikeWindow,
    savedSnapshots,
    isNewsHazard,
    newsTitle,
    deltaBucketFilter,
  ]);

  const scorecard = useMemo(() => gradeGoldOptionsSnapshots(savedSnapshots), [savedSnapshots]);

  // Level-touch alert monitor against live streaming XAU/USD
  useEffect(() => {
    if (!touchAlertsEnabled || effectiveSpotPrice <= 500 || analysis.topLevels.length === 0) return;
    const now = Date.now();
    if (now - lastAlertTsRef.current < 60_000) return;
    const touched = analysis.topLevels.find((l) => Math.abs(effectiveSpotPrice - l.spotStrike) <= 2.0);
    if (touched) {
      lastAlertTsRef.current = now;
      const msg = `XAU/USD $${effectiveSpotPrice.toFixed(2)} touched #${touched.rank} Gamma×OI level $${touched.spotStrike.toFixed(2)}`;
      setLastAlertMsg(msg);
      playTouchChime();
      onLog?.(`[ALERT] ${msg}`, 'alert');
    }
  }, [touchAlertsEnabled, effectiveSpotPrice, analysis.topLevels, onLog]);

  const handleSaveDailySnapshot = () => {
    const today = new Date().toISOString().slice(0, 10);
    const snap: GoldOptionsDailySnapshot = {
      date: today,
      savedAt: new Date().toISOString(),
      gcPrice: analysis.gcPrice,
      xauSpotPrice: analysis.xauSpotPrice,
      basis: analysis.basis,
      contractSymbol: remoteCtx?.contractSymbol || selectedContract,
      dteDays: analysis.dteDays,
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
      netGexTotalM: analysis.structure.netGexTotalM,
      zeroGammaFlipSpot: analysis.structure.zeroGammaFlipSpot,
      maxPainSpot: analysis.structure.maxPainSpot,
      expectedMoveDollars: analysis.structure.expectedMoveDollars,
      topLevelsSpot: analysis.topLevels.map((l) => l.spotStrike),
      verdict: analysis.verdict,
      bias: analysis.bias,
      vegaRegime: analysis.checks.vega.regime,
      source: analysis.source,
    };
    persistSnapshots([snap, ...savedSnapshots.filter((s) => s.date !== today)]);
    onLog?.(
      `[GC OPTIONS] Saved ${today} snapshot (Basis ${snap.basis >= 0 ? '+' : ''}${snap.basis.toFixed(2)}, Net GEX ${
        snap.netGexTotalM !== null && snap.netGexTotalM !== undefined ? `${snap.netGexTotalM.toFixed(2)}M` : 'n/a'
      }).`,
      'profit'
    );
  };

  const handleFileUploadClick = (target: 'options' | 'greeks') => {
    fileTargetRef.current = target;
    setUploadError(null);
    fileInputRef.current?.click();
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      setUploadError('File exceeds 2 MB limit. Export just the active expiry strikes (±$100).');
      return;
    }
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.csv') && !lower.endsWith('.tsv') && !lower.endsWith('.txt')) {
      setUploadError('Only .csv, .tsv, or .txt text tables are supported.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (!content.trim()) {
        setUploadError('Uploaded file appears empty.');
        return;
      }
      if (fileTargetRef.current === 'greeks') {
        setPasteMode('merge');
        setBarchartGreeksPaste(content);
      } else {
        setBarchartPaste(content);
      }
      setUsePastedTable(true);
      setUploadError(null);
    };
    reader.onerror = () => setUploadError('Could not read file.');
    reader.readAsText(file);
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
    const lines = [
      `Basis (GC - XAUUSD): ${analysis.basis >= 0 ? '+' : ''}${analysis.basis.toFixed(2)} | Model: Black-76`,
      ...analysis.topLevels.map(
        (l) =>
          `#${l.rank} XAUUSD ${l.spotStrike.toFixed(2)} (GC ${l.gcStrike.toFixed(2)}) | G×OI ${l.totalGammaOi.toFixed(3)} | Net ${l.netGexM >= 0 ? '+' : ''}${l.netGexM.toFixed(2)}M`
      ),
      analysis.structure.zeroGammaFlipSpot !== null ? `Gamma Flip: XAUUSD ${analysis.structure.zeroGammaFlipSpot.toFixed(2)}` : '',
      analysis.structure.maxPainSpot !== null ? `Max Pain: XAUUSD ${analysis.structure.maxPainSpot.toFixed(2)}` : '',
      analysis.structure.expectedMove1dDollars !== null
        ? `1D EM: $${(analysis.xauSpotPrice - analysis.structure.expectedMove1dDollars).toFixed(2)} – $${(analysis.xauSpotPrice + analysis.structure.expectedMove1dDollars).toFixed(2)}`
        : '',
    ].filter(Boolean);
    navigator.clipboard.writeText(lines.join('\n'));
    setCopiedLevels(true);
    setTimeout(() => setCopiedLevels(false), 1800);
  };

  const maxBarGross = useMemo(
    () => Math.max(0.0001, ...analysis.windowLevels.map((l) => l.totalGammaOi)),
    [analysis.windowLevels]
  );
  const maxBarNetAbs = useMemo(
    () => Math.max(0.01, ...analysis.windowLevels.map((l) => Math.abs(l.netGexM))),
    [analysis.windowLevels]
  );

  // Spot-vs-Walls Ladder math
  const ladderItems = useMemo(() => {
    const pts: Array<{ label: string; price: number; color: string; dot: string }> = [];
    if (analysis.structure.em1dLowerSpot !== null)
      pts.push({ label: '1D EM−', price: analysis.structure.em1dLowerSpot, color: 'text-sky-300', dot: 'bg-sky-400' });
    if (analysis.structure.putWallSpot !== null)
      pts.push({ label: 'Put Wall', price: analysis.structure.putWallSpot, color: 'text-rose-300', dot: 'bg-rose-400' });
    if (analysis.structure.zeroGammaFlipSpot !== null)
      pts.push({ label: 'Γ Flip', price: analysis.structure.zeroGammaFlipSpot, color: 'text-slate-200', dot: 'bg-slate-300' });
    if (analysis.structure.maxPainSpot !== null)
      pts.push({ label: 'Max Pain', price: analysis.structure.maxPainSpot, color: 'text-purple-300', dot: 'bg-purple-400' });
    pts.push({ label: 'SPOT', price: safeSpotPrice, color: 'text-amber-300 font-black', dot: 'bg-amber-300' });
    if (analysis.structure.callWallSpot !== null)
      pts.push({ label: 'Call Wall', price: analysis.structure.callWallSpot, color: 'text-emerald-300', dot: 'bg-emerald-400' });
    if (analysis.structure.em1dUpperSpot !== null)
      pts.push({ label: '1D EM+', price: analysis.structure.em1dUpperSpot, color: 'text-sky-300', dot: 'bg-sky-400' });
    return pts.sort((a, b) => a.price - b.price);
  }, [analysis.structure, safeSpotPrice]);

  const ladderMin = ladderItems[0]?.price ?? safeSpotPrice - 20;
  const ladderMax = ladderItems[ladderItems.length - 1]?.price ?? safeSpotPrice + 20;
  const ladderSpan = Math.max(1, ladderMax - ladderMin);
  const spotLadderPct = Math.max(2, Math.min(98, ((safeSpotPrice - ladderMin) / ladderSpan) * 100));

  const basisQualityLabel = gcOverride.trim()
    ? { text: 'MANUAL GC', cls: 'text-amber-300' }
    : remoteCtx?.basisQuality === 'SIMULTANEOUS_LIVE'
    ? { text: 'SIMULTANEOUS LIVE', cls: 'text-emerald-400' }
    : remoteCtx?.basisQuality === 'STALE_CACHE'
    ? { text: 'STALE CACHE', cls: 'text-amber-400' }
    : remoteCtx?.basisQuality === 'CLIENT_SYNC'
    ? { text: 'CLIENT SYNC', cls: 'text-cyan-300' }
    : { text: 'SYNCING', cls: 'text-slate-400' };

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
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/plain"
        onChange={handleFileSelected}
        className="hidden"
      />

      {/* 1. HEADER & LIVE EXTRACTION CONTROLS */}
      <div className="jarvis-hud-panel rounded-xl p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-black tracking-[0.14em] text-cyan-200 uppercase">
                COMEX GC Options, Basis &amp; Net GEX Desk
              </h3>
              <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-purple-500/15 border border-purple-400/40 text-purple-300">
                BLACK-76
              </span>
              <span
                className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                  activeSource === 'BARCHART_PASTE'
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                    : 'bg-cyan-500/15 border-cyan-400/40 text-cyan-300'
                }`}
              >
                {activeSource === 'BARCHART_PASTE' ? 'BARCHART GC DATA' : 'AUTO: GLD-SCALED PROXY'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1">
              Black-76 futures pricing, simultaneous GC/XAU basis, interpolated ±0.25Δ skew, Net GEX, Zero-Gamma Flip, Max Pain &amp; auto-graded daily history.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setIsManualOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/45 font-bold cursor-pointer"
              title="Open plain-English guide: how to read the desk & spot reversals"
            >
              <BookOpen className="w-3.5 h-3.5 text-cyan-300" />
              <span>Manual</span>
            </button>
            <button
              type="button"
              onClick={() => fetchOptionsContext({ force: true })}
              disabled={isLoadingCtx}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#071830] hover:bg-[#0d274d] text-cyan-200 border border-cyan-500/35 font-semibold cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${isLoadingCtx ? 'animate-spin' : ''}`} />
              <span>{isLoadingCtx ? 'Syncing...' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={() => setTouchAlertsEnabled((v) => !v)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                touchAlertsEnabled
                  ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                  : 'bg-[#071830] hover:bg-[#0d274d] border-cyan-500/30 text-slate-300'
              }`}
              title="Play chime when live XAU/USD touches within ±$2 of a Top 3 level"
            >
              {touchAlertsEnabled ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
              <span>{touchAlertsEnabled ? 'Alert ON' : 'Alert'}</span>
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
              <span>Pine v5</span>
            </button>
            <button
              type="button"
              onClick={() => setScriptModal('python')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#071830] hover:bg-[#0d274d] text-purple-300 border border-purple-500/35 font-semibold cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Python</span>
            </button>
          </div>
        </div>

        {(ctxError || ctxNotice || usingFallbackPrice || lastAlertMsg) && (
          <div className="space-y-1.5">
            {ctxError && (
              <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{ctxError}</span>
              </div>
            )}
            {ctxNotice && !ctxError && (
              <div className="p-2 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-cyan-200 text-xs flex items-center gap-2">
                <Info className="w-4 h-4 shrink-0 text-cyan-400" />
                <span>{ctxNotice}</span>
              </div>
            )}
            {usingFallbackPrice && !ctxError && (
              <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Waiting for live GC or XAU/USD quote — hit Refresh or enter your GC price below before trusting basis levels.</span>
              </div>
            )}
            {lastAlertMsg && (
              <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-400/40 text-emerald-200 text-xs flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-mono">
                  <Bell className="w-3.5 h-3.5 text-emerald-400" />
                  {lastAlertMsg}
                </span>
                <button type="button" onClick={() => setLastAlertMsg(null)} className="text-slate-400 hover:text-white cursor-pointer">
                  ✕
                </button>
              </div>
            )}
          </div>
        )}

        {/* Controls & Simultaneous Basis Strip */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-7 gap-2 text-xs">
          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25">
            <div className="text-[10px] text-slate-400 uppercase font-mono">GC Contract</div>
            <select
              value={selectedContract}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedContract(next);
                setGcOverride('');
                fetchOptionsContext({ contract: next, force: true });
              }}
              className="w-full mt-1 bg-[#071830] border border-cyan-500/25 rounded px-1.5 py-1 text-[10px] text-amber-300 font-mono outline-none"
            >
              {(remoteCtx?.availableContracts || [
                { symbol: 'COMEX:GCG2027', label: 'Feb 2027 (GCG27)' },
                { symbol: 'COMEX:GC1!', label: 'Front Active (GC1!)' },
              ]).map((c) => (
                <option key={c.symbol} value={c.symbol}>
                  {c.label}
                </option>
              ))}
            </select>
            <div className="text-[9px] text-slate-500 truncate mt-0.5">{remoteCtx?.gcSource || 'Auto-fetching'}</div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25">
            <div className="text-[10px] text-slate-400 uppercase font-mono">GC Price</div>
            <input
              type="number"
              step="0.1"
              value={gcOverride}
              onChange={(e) => setGcOverride(e.target.value)}
              placeholder={safeGcPrice.toFixed(2)}
              className="w-full mt-1 bg-transparent text-amber-300 font-mono font-bold text-sm outline-none placeholder:text-amber-300"
              title="Override with exact contract month price from Barchart"
            />
            <div className="text-[9px] text-slate-500 truncate mt-0.5">
              {gcOverride.trim() ? 'Manual Override' : 'Live Futures'}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25">
            <div className="text-[10px] text-slate-400 uppercase font-mono">Spot XAU/USD</div>
            <div className="text-sm font-mono font-bold text-white mt-1">
              ${safeSpotPrice.toFixed(2)}
            </div>
            <div className="text-[9px] text-slate-500 mt-0.5 truncate">
              {isSimultaneousBasis ? remoteCtx?.xauSource || 'Paired' : 'Live stream'}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-amber-500/35">
            <div className="text-[10px] text-amber-300 uppercase font-mono">Basis (GC−Spot)</div>
            <div className="text-sm font-mono font-bold text-amber-300 mt-1">
              {analysis.basis >= 0 ? `+${analysis.basis.toFixed(2)}` : analysis.basis.toFixed(2)}
            </div>
            <div className={`text-[9px] font-mono font-bold mt-0.5 ${basisQualityLabel.cls}`}>
              {basisQualityLabel.text}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25">
            <div className="text-[10px] text-slate-400 uppercase font-mono">Expiry &amp; DTE</div>
            <div className="flex gap-1 mt-1">
              {(['WEEKLY', 'MONTHLY'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setExpiryMode(m);
                    setCustomDte(m === 'MONTHLY' ? 30 : 7);
                    setSelectedExpiryUnix(null);
                    fetchOptionsContext({ mode: m, expiry: null });
                  }}
                  className={`flex-1 py-0.5 rounded text-[9px] font-bold cursor-pointer ${
                    expiryMode === m ? 'bg-cyan-400 text-[#020a18]' : 'bg-[#071830] text-slate-300'
                  }`}
                >
                  {m === 'WEEKLY' ? 'W' : 'M'}
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={365}
                value={customDte}
                onChange={(e) => setCustomDte(Math.max(1, Math.min(365, Number(e.target.value) || 7)))}
                className="w-12 bg-[#071830] border border-cyan-500/25 rounded px-1 py-0.5 text-[10px] text-cyan-200 font-mono text-center outline-none"
                title="Exact days to expiry (used for Black-76 backfill & Expected Move)"
              />
            </div>
            <div className="text-[9px] text-slate-500 mt-0.5 truncate">{expiryLabel}</div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25">
            <div className="text-[10px] text-slate-400 uppercase font-mono">Proxy Expiry</div>
            <select
              value={selectedExpiryUnix ?? ''}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (Number.isFinite(val) && val > 0) {
                  setSelectedExpiryUnix(val);
                  fetchOptionsContext({ expiry: val });
                }
              }}
              disabled={!remoteCtx?.gldProxy?.availableExpiries.length}
              className="w-full mt-1 bg-[#071830] border border-cyan-500/25 rounded px-1 py-1 text-[10px] text-cyan-200 font-mono outline-none disabled:opacity-50"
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
            <div className="text-[10px] text-slate-400 uppercase font-mono">Window / Δ</div>
            <div className="flex items-center gap-1 mt-1">
              <input
                type="number"
                min={15}
                max={200}
                step={5}
                value={strikeWindow}
                onChange={(e) => setStrikeWindow(Math.max(15, Math.min(200, Number(e.target.value) || 50)))}
                className="w-14 bg-[#071830] border border-cyan-500/25 rounded px-1 py-0.5 text-[11px] font-mono font-bold text-white outline-none"
              />
              <button
                type="button"
                onClick={() => setDeltaBucketFilter((v) => (v === 'ALL' ? 'CORE' : 'ALL'))}
                className={`flex-1 py-0.5 rounded text-[9px] font-bold cursor-pointer ${
                  deltaBucketFilter === 'CORE'
                    ? 'bg-amber-400 text-[#020a18]'
                    : 'bg-[#071830] text-slate-300 border border-cyan-500/20'
                }`}
                title="Filter noise outside 0.15–0.85 absolute Delta"
              >
                {deltaBucketFilter === 'CORE' ? '.15-.85Δ' : 'ALL Δ'}
              </button>
            </div>
            <div className="text-[9px] text-slate-500 mt-0.5">
              {analysis.strikesInWindow}/{analysis.strikesScanned} rows
            </div>
          </div>
        </div>
      </div>

      {/* LIVE GCG27 − XAU/USD DISCREPANCY CALCULATOR & CORRECT REVERSAL POINT */}
      <GoldDiscrepancyCalculator
        contractSymbol={remoteCtx?.contractSymbol || selectedContract}
        gcPrice={safeGcPrice}
        xauSpotPrice={basisReferenceSpot}
        discrepancy={analysis.basis}
        basisCapturedAt={remoteCtx?.basisCapturedAt}
        isSimultaneous={isSimultaneousBasis}
        isNewsHazard={isNewsHazard}
        newsTitle={newsTitle}
        dataSource={activeSource}
        expiryMode={expiryMode}
        availableContracts={remoteCtx?.availableContracts}
        onSelectContract={(next) => {
          setSelectedContract(next);
          setGcOverride('');
          fetchOptionsContext({ contract: next, force: true });
        }}
        isLoading={isLoadingCtx}
        analysis={analysis}
        savedSnapshots={savedSnapshots}
        onRefresh={() => fetchOptionsContext({ force: true })}
      />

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
            {isNewsHazard && (
              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-500/25 border border-rose-400/50 text-rose-200">
                RECHECK AFTER US DATA
              </span>
            )}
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
          <div className="p-3 rounded-lg bg-[#030b18]/90 border border-cyan-500/25 shrink-0 min-w-[220px] font-mono">
            <div className="text-[10px] text-slate-400 uppercase">Nearest Key XAU/USD Level</div>
            <div className="text-xl font-black text-cyan-300 mt-0.5">
              ${analysis.nearestLevel.spotStrike.toFixed(2)}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              GC {analysis.nearestLevel.gcStrike.toFixed(2)} ·{' '}
              {analysis.nearestLevel.distanceFromSpot >= 0
                ? `+$${analysis.nearestLevel.distanceFromSpot.toFixed(2)}`
                : `-$${Math.abs(analysis.nearestLevel.distanceFromSpot).toFixed(2)}`}
            </div>
          </div>
        )}
      </div>

      {/* 3. INSTITUTIONAL OPTIONS STRUCTURE STRIP + LIVE SPOT-VS-WALLS LADDER */}
      <div className="jarvis-hud-panel rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5 text-xs font-mono">
          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/20">
            <div className="text-[9px] text-slate-400 uppercase">Net Dealer GEX</div>
            <div
              className={`text-sm font-black mt-0.5 ${
                analysis.structure.netGexTotalM > 0
                  ? 'text-emerald-400'
                  : analysis.structure.netGexTotalM < 0
                  ? 'text-rose-400'
                  : 'text-slate-200'
              }`}
            >
              {analysis.structure.netGexTotalM >= 0 ? '+' : ''}
              ${analysis.structure.netGexTotalM.toFixed(2)}M
            </div>
            <div className="text-[9px] text-slate-500">
              {analysis.structure.dealerRegime === 'LONG_GAMMA_PIN'
                ? 'Pin / Mean-revert'
                : analysis.structure.dealerRegime === 'SHORT_GAMMA_TREND'
                ? 'Trend / Vol expand'
                : 'Neutral'}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/20">
            <div className="text-[9px] text-slate-400 uppercase">Zero-Gamma Flip</div>
            <div className="text-sm font-black text-white mt-0.5">
              {analysis.structure.zeroGammaFlipSpot !== null ? `$${analysis.structure.zeroGammaFlipSpot.toFixed(1)}` : '—'}
            </div>
            <div className="text-[9px] text-slate-500">
              {analysis.structure.zeroGammaFlipGc !== null ? `GC ${analysis.structure.zeroGammaFlipGc.toFixed(1)}` : 'No sign flip'}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/20">
            <div className="text-[9px] text-slate-400 uppercase">Call / Put Walls</div>
            <div className="text-[11px] font-bold mt-1">
              <span className="text-emerald-400">C ${analysis.structure.callWallSpot?.toFixed(0) ?? '—'}</span>
              <span className="text-slate-600 mx-1">/</span>
              <span className="text-rose-400">P ${analysis.structure.putWallSpot?.toFixed(0) ?? '—'}</span>
            </div>
            <div className="text-[9px] text-slate-500 mt-0.5">XAU/USD adjusted</div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/20">
            <div className="text-[9px] text-slate-400 uppercase">Max Pain (Spot)</div>
            <div className="text-sm font-black text-purple-300 mt-0.5">
              {analysis.structure.maxPainSpot !== null ? `$${analysis.structure.maxPainSpot.toFixed(1)}` : '—'}
            </div>
            <div className="text-[9px] text-slate-500">
              {analysis.structure.maxPainGc !== null ? `GC ${analysis.structure.maxPainGc.toFixed(1)}` : 'OI magnet'}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/20">
            <div className="text-[9px] text-slate-400 uppercase">Expected Move</div>
            <div className="text-sm font-black text-sky-300 mt-0.5">
              {analysis.structure.expectedMoveDollars !== null ? `±$${analysis.structure.expectedMoveDollars.toFixed(1)}` : '—'}
            </div>
            <div className="text-[9px] text-slate-500">
              1D ±${analysis.structure.expectedMove1dDollars?.toFixed(1) ?? '—'} ·{' '}
              {analysis.structure.expectedMoveSource === 'ATM_STRADDLE' ? 'Straddle' : 'IV√T'}
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/20">
            <div className="text-[9px] text-slate-400 uppercase">Put / Call Ratio</div>
            <div className="text-sm font-black text-white mt-0.5">
              OI {analysis.structure.putCallOiRatio?.toFixed(2) ?? '—'}
            </div>
            <div className="text-[9px] text-slate-500">
              Vol {analysis.structure.putCallVolRatio?.toFixed(2) ?? '—'} ·{' '}
              {((analysis.structure.totalCallOi + analysis.structure.totalPutOi) / 1000).toFixed(1)}k OI
            </div>
          </div>
        </div>

        {/* Live Spot-vs-Walls Ladder */}
        {ladderItems.length >= 2 && (
          <div className="pt-1 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
              <span className="uppercase tracking-wider">Live Spot-vs-Walls Range (XAU/USD)</span>
              <span>
                ${ladderMin.toFixed(1)} → <strong className="text-amber-300">Spot ${safeSpotPrice.toFixed(2)}</strong> → ${ladderMax.toFixed(1)}
              </span>
            </div>
            <div className="relative h-3 rounded-full bg-[#030c1a] border border-cyan-500/20">
              {ladderItems.map((pt) => {
                const pct = Math.max(1, Math.min(99, ((pt.price - ladderMin) / ladderSpan) * 100));
                if (pt.label === 'SPOT') return null;
                return (
                  <div
                    key={`${pt.label}-${pt.price}`}
                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-4 rounded-sm ${pt.dot} opacity-85`}
                    style={{ left: `${pct}%` }}
                    title={`${pt.label}: $${pt.price.toFixed(2)}`}
                  />
                );
              })}
              <div
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-5 rounded-full bg-amber-300 border-2 border-[#020a18] shadow-[0_0_12px_rgba(251,191,36,0.8)] transition-all"
                style={{ left: `${spotLadderPct}%` }}
                title={`Live Spot: $${safeSpotPrice.toFixed(2)}`}
              />
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-mono">
              {ladderItems.map((pt) => (
                <span key={`leg-${pt.label}-${pt.price}`} className="flex items-center gap-1">
                  <span className={`w-1.5 h-1.5 rounded-full ${pt.dot}`} />
                  <span className={pt.color}>
                    {pt.label} ${pt.price.toFixed(1)}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 4. THE FIVE GOLD-SPECIFIC CHECKS (+ THETA SANITY) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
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
                {analysis.checks.skew.changeVsYesterday.toFixed(2)})
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400 leading-snug">
            C: {analysis.checks.skew.call25Iv?.toFixed(1) ?? '—'}% · P: {analysis.checks.skew.put25Iv?.toFixed(1) ?? '—'}%{' '}
            <span className="text-cyan-400">
              {analysis.checks.skew.call25Interpolated && analysis.checks.skew.put25Interpolated ? '(interp)' : '(nearest)'}
            </span>
          </p>
        </div>

        <div className="jarvis-hud-panel rounded-xl p-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span className="text-cyan-300 font-bold uppercase">5. Delta &amp; Theta</span>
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
              Buy:{' '}
              <span className="text-emerald-400">
                {analysis.checks.delta.bestCall
                  ? `${analysis.checks.delta.bestCall.strike}C (Δ+${analysis.checks.delta.bestCall.delta.toFixed(2)})`
                  : 'none'}
              </span>
            </div>
            <div>
              Sell:{' '}
              <span className="text-rose-400">
                {analysis.checks.delta.bestPut
                  ? `${analysis.checks.delta.bestPut.strike}P (Δ${analysis.checks.delta.bestPut.delta.toFixed(2)})`
                  : 'none'}
              </span>
            </div>
          </div>
          <p className="text-[10px] text-slate-400 leading-snug">{analysis.checks.theta.summary}</p>
        </div>
      </div>

      {/* 5. TOP 3 LEVELS + NET/GROSS GAMMA PROFILE & DUAL-TAB BARCHART PARSER */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 jarvis-hud-panel rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
            <span className="text-[11px] font-bold tracking-[0.14em] text-cyan-300 uppercase">
              Top 3 Gamma × OI Levels (GC → XAU/USD)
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
                  <th className="py-1.5 px-2 text-cyan-300">XAU/USD</th>
                  <th className="py-1.5 px-2">Dist</th>
                  <th className="py-1.5 px-2">C / P OI</th>
                  <th className="py-1.5 px-2 text-right">Net GEX</th>
                  <th className="py-1.5 px-2 text-right">G × OI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/10">
                {analysis.topLevels.map((lvl) => (
                  <tr key={lvl.gcStrike} className="hover:bg-[#071830]">
                    <td className="py-2 px-2 font-bold text-amber-300">#{lvl.rank}</td>
                    <td className="py-2 px-2 text-slate-300">{lvl.gcStrike.toFixed(2)}</td>
                    <td className="py-2 px-2 font-bold text-cyan-300">${lvl.spotStrike.toFixed(2)}</td>
                    <td className={`py-2 px-2 ${lvl.distanceFromSpot >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {lvl.distanceFromSpot >= 0
                        ? `+$${lvl.distanceFromSpot.toFixed(2)}`
                        : `-$${Math.abs(lvl.distanceFromSpot).toFixed(2)}`}
                    </td>
                    <td className="py-2 px-2 text-slate-300">
                      <span className="text-emerald-400">{lvl.callOi.toLocaleString()}</span>/
                      <span className="text-rose-400">{lvl.putOi.toLocaleString()}</span>
                    </td>
                    <td className={`py-2 px-2 text-right font-bold ${lvl.netGexM >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {lvl.netGexM >= 0 ? '+' : ''}
                      {lvl.netGexM.toFixed(2)}M
                    </td>
                    <td className="py-2 px-2 text-right font-bold text-white">{lvl.totalGammaOi.toFixed(3)}</td>
                  </tr>
                ))}
                {analysis.topLevels.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-5 text-center text-slate-500">
                      No strike data loaded yet. Wait for live extraction or paste/upload a Barchart CSV.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Toggleable Profile: Signed Net GEX vs Gross Gamma × OI */}
          {analysis.windowLevels.length > 0 && (
            <div className="pt-2 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[10px] font-mono text-slate-400 uppercase">
                  {profileMode === 'net'
                    ? 'Signed Net GEX ($M/1% · Call − Put)'
                    : `Gross Gamma × OI (±$${strikeWindow} around GC ${analysis.gcPrice.toFixed(0)})`}
                </div>
                <div className="flex gap-1 text-[10px] font-mono">
                  <button
                    type="button"
                    onClick={() => setProfileMode('net')}
                    className={`px-2 py-0.5 rounded cursor-pointer ${
                      profileMode === 'net' ? 'bg-cyan-400 text-[#020a18] font-bold' : 'bg-[#071830] text-slate-400'
                    }`}
                  >
                    Net GEX
                  </button>
                  <button
                    type="button"
                    onClick={() => setProfileMode('gross')}
                    className={`px-2 py-0.5 rounded cursor-pointer ${
                      profileMode === 'gross' ? 'bg-cyan-400 text-[#020a18] font-bold' : 'bg-[#071830] text-slate-400'
                    }`}
                  >
                    Total G×OI
                  </button>
                </div>
              </div>

              <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                {analysis.windowLevels.map((lvl) => {
                  const isAtm = analysis.atmStrikeGc === lvl.gcStrike;
                  const isTop = analysis.topLevels.some((t) => t.gcStrike === lvl.gcStrike);
                  if (profileMode === 'net') {
                    const widthPct = Math.max(2, Math.round((Math.abs(lvl.netGexM) / maxBarNetAbs) * 50));
                    const isPos = lvl.netGexM >= 0;
                    return (
                      <div key={lvl.gcStrike} className="flex items-center gap-2 text-[10px] font-mono">
                        <span className={`w-16 shrink-0 ${isAtm ? 'text-amber-300 font-bold' : 'text-slate-400'}`}>
                          ${lvl.spotStrike.toFixed(1)}
                        </span>
                        <div className="flex-1 h-3 rounded bg-[#030c1a] relative overflow-hidden">
                          <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-700" />
                          <div
                            className={`absolute top-0 bottom-0 transition-all ${
                              isPos ? 'bg-emerald-400/80' : 'bg-rose-400/80'
                            }`}
                            style={{
                              width: `${widthPct}%`,
                              left: isPos ? '50%' : `${50 - widthPct}%`,
                            }}
                          />
                        </div>
                        <span className={`w-16 text-right shrink-0 ${isPos ? 'text-emerald-300' : 'text-rose-300'}`}>
                          {isPos ? '+' : ''}
                          {lvl.netGexM.toFixed(2)}M
                        </span>
                      </div>
                    );
                  }
                  const pct = Math.max(2, Math.round((lvl.totalGammaOi / maxBarGross) * 100));
                  return (
                    <div key={lvl.gcStrike} className="flex items-center gap-2 text-[10px] font-mono">
                      <span className={`w-16 shrink-0 ${isAtm ? 'text-amber-300 font-bold' : 'text-slate-400'}`}>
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

        {/* DUAL-TAB BARCHART PARSER + CSV UPLOAD */}
        <div className="xl:col-span-5 jarvis-hud-panel rounded-xl p-4 space-y-3 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/20 pb-2">
            <div className="flex items-center gap-1.5">
              <ClipboardPaste className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-[11px] font-bold tracking-[0.12em] text-amber-300 uppercase">
                Barchart GC Import
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1 text-[10px]">
              <button
                type="button"
                onClick={() => setPasteMode(pasteMode === 'single' ? 'merge' : 'single')}
                className={`flex items-center gap-1 px-2 py-0.5 rounded border cursor-pointer ${
                  pasteMode === 'merge'
                    ? 'bg-purple-500/20 border-purple-400/40 text-purple-200'
                    : 'bg-[#071830] border-cyan-500/25 text-slate-300'
                }`}
              >
                <Merge className="w-3 h-3" />
                <span>{pasteMode === 'merge' ? 'Dual Merge' : 'Single'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPasteMode('single');
                  setBarchartPaste(SAMPLE_BARCHART_GC_TABLE);
                  setUsePastedTable(true);
                }}
                className="px-2 py-0.5 rounded bg-[#071830] hover:bg-[#0d274d] text-cyan-300 border border-cyan-500/30 cursor-pointer"
              >
                Sample
              </button>
              {(barchartPaste.trim() || barchartGreeksPaste.trim()) && (
                <button
                  type="button"
                  onClick={() => {
                    setBarchartPaste('');
                    setBarchartGreeksPaste('');
                    setUsePastedTable(false);
                  }}
                  className="px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {uploadError && (
            <div className="p-2 rounded bg-rose-500/10 border border-rose-500/30 text-rose-300 text-[10px]">
              {uploadError}
            </div>
          )}

          {pasteMode === 'single' ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] text-slate-400">
                <span>Paste CSV/TSV or upload Barchart export (Black-76 backfills missing Greeks).</span>
                <button
                  type="button"
                  onClick={() => handleFileUploadClick('options')}
                  className="flex items-center gap-1 text-cyan-300 hover:underline cursor-pointer shrink-0"
                >
                  <Upload className="w-3 h-3" /> CSV
                </button>
              </div>
              <textarea
                value={barchartPaste}
                onChange={(e) => {
                  setBarchartPaste(e.target.value);
                  setUsePastedTable(Boolean(e.target.value.trim()));
                }}
                placeholder="Strike,Type,IV,Delta,Gamma,Theta,Vega,Open Int,Volume"
                className="w-full h-36 p-2.5 rounded-lg bg-[#030b18] border border-cyan-500/25 text-[11px] font-mono text-cyan-100 placeholder:text-slate-600 outline-none focus:border-amber-400/50 resize-none"
              />
            </div>
          ) : (
            <div className="space-y-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] font-mono">
                  <span className="text-cyan-300">1. Options Tab (OI, Volume, Bid/Ask, IV)</span>
                  <button
                    type="button"
                    onClick={() => handleFileUploadClick('options')}
                    className="flex items-center gap-1 text-cyan-300 hover:underline cursor-pointer"
                  >
                    <Upload className="w-3 h-3" /> CSV
                  </button>
                </div>
                <textarea
                  value={barchartPaste}
                  onChange={(e) => {
                    setBarchartPaste(e.target.value);
                    setUsePastedTable(Boolean(e.target.value.trim() || barchartGreeksPaste.trim()));
                  }}
                  placeholder="Paste Barchart Options tab here..."
                  className="w-full h-24 p-2 rounded-lg bg-[#030b18] border border-cyan-500/25 text-[10px] font-mono text-cyan-100 placeholder:text-slate-600 outline-none resize-none"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] font-mono">
                  <span className="text-purple-300">2. Volatility &amp; Greeks Tab (IV, Δ, Γ, Θ, Vega)</span>
                  <button
                    type="button"
                    onClick={() => handleFileUploadClick('greeks')}
                    className="flex items-center gap-1 text-purple-300 hover:underline cursor-pointer"
                  >
                    <Upload className="w-3 h-3" /> CSV
                  </button>
                </div>
                <textarea
                  value={barchartGreeksPaste}
                  onChange={(e) => {
                    setBarchartGreeksPaste(e.target.value);
                    setUsePastedTable(Boolean(barchartPaste.trim() || e.target.value.trim()));
                  }}
                  placeholder="Paste Barchart Volatility & Greeks tab here..."
                  className="w-full h-24 p-2 rounded-lg bg-[#030b18] border border-purple-500/25 text-[10px] font-mono text-purple-100 placeholder:text-slate-600 outline-none resize-none"
                />
              </div>
            </div>
          )}

          {(parsedSingle || parsedGreeks) && (
            <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/20 text-[11px] space-y-1">
              <div className="flex items-center justify-between font-mono">
                <span className="text-emerald-300">
                  {pasteMode === 'merge'
                    ? `Merged ${mergedBarchartRows.length} rows (${parsedSingle?.rows.length || 0} opt + ${parsedGreeks?.rows.length || 0} greeks)`
                    : `Parsed ${parsedSingle?.rows.length || 0} rows (${parsedSingle?.detectedFormat})`}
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
              {parsedSingle?.warnings.map((w, i) => (
                <div key={`w1-${i}`} className="text-amber-300 text-[10px]">
                  • {w}
                </div>
              ))}
            </div>
          )}

          <div className="p-2.5 rounded-lg bg-amber-500/5 border border-amber-500/25 text-[10px] text-slate-400 space-y-1 mt-auto">
            <div className="flex items-center gap-1 text-amber-300 font-semibold">
              <Info className="w-3 h-3" /> Key Gold Caveats &amp; Model Note
            </div>
            {analysis.caveats.map((c, i) => (
              <div key={i}>• {c}</div>
            ))}
          </div>
        </div>
      </div>

      {/* 6. CLOUD-SYNCED DAILY LOG & OUTCOME SCORECARD */}
      <div className="jarvis-hud-panel rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/20 pb-2">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold tracking-[0.14em] text-cyan-300 uppercase">
              Daily Routine Log &amp; Outcome Scorecard ({savedSnapshots.length} days)
            </span>
            <span className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
              <Cloud className="w-3 h-3" />
              {cloudHydrated && auth.currentUser ? 'Cloud Synced' : 'Local Vault'}
            </span>
          </div>
          {savedSnapshots.length > 0 && (
            <button
              type="button"
              onClick={() => persistSnapshots([])}
              className="text-[11px] text-rose-400 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" /> Clear
            </button>
          )}
        </div>

        {/* Auto-Graded Accuracy Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs font-mono">
          <div className="p-2 rounded-lg bg-[#041124] border border-cyan-500/20 flex items-center justify-between">
            <span className="text-[10px] text-slate-400 uppercase flex items-center gap-1">
              <Award className="w-3 h-3 text-amber-400" /> Overall
            </span>
            <span className="font-bold text-white">
              {scorecard.winRatePct !== null ? `${scorecard.winRatePct}% (${scorecard.wins}/${scorecard.wins + scorecard.losses})` : '—'}
            </span>
          </div>
          <div className="p-2 rounded-lg bg-[#041124] border border-cyan-500/20 flex items-center justify-between">
            <span className="text-[10px] text-slate-400 uppercase">Reversal</span>
            <span className="font-bold text-amber-300">
              {scorecard.reversalTotal > 0 ? `${scorecard.reversalWins}/${scorecard.reversalTotal}` : '—'}
            </span>
          </div>
          <div className="p-2 rounded-lg bg-[#041124] border border-cyan-500/20 flex items-center justify-between">
            <span className="text-[10px] text-slate-400 uppercase">Breakout</span>
            <span className="font-bold text-emerald-300">
              {scorecard.breakoutTotal > 0 ? `${scorecard.breakoutWins}/${scorecard.breakoutTotal}` : '—'}
            </span>
          </div>
          <div className="p-2 rounded-lg bg-[#041124] border border-cyan-500/20 flex items-center justify-between">
            <span className="text-[10px] text-slate-400 uppercase">Vega Rule</span>
            <span className="font-bold text-purple-300">
              {scorecard.vegaRuleTotal > 0 ? `${scorecard.vegaRuleWins}/${scorecard.vegaRuleTotal}` : '—'}
            </span>
          </div>
        </div>

        {savedSnapshots.length > 0 ? (
          <div className="overflow-x-auto max-h-52 overflow-y-auto">
            <table className="w-full text-left text-[11px] font-mono">
              <thead>
                <tr className="text-slate-400 border-b border-cyan-500/15">
                  <th className="py-1.5 px-2">Date</th>
                  <th className="py-1.5 px-2">GC / Spot</th>
                  <th className="py-1.5 px-2">Basis</th>
                  <th className="py-1.5 px-2">GVZ (%ile)</th>
                  <th className="py-1.5 px-2">25Δ Skew</th>
                  <th className="py-1.5 px-2">Net GEX</th>
                  <th className="py-1.5 px-2">Top XAUUSD</th>
                  <th className="py-1.5 px-2">Verdict</th>
                  <th className="py-1.5 px-2 text-right">Next-Day Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cyan-500/10 text-slate-300">
                {savedSnapshots.map((s) => {
                  const g = scorecard.byDate[s.date];
                  return (
                    <tr key={s.date}>
                      <td className="py-1.5 px-2 text-white">{s.date}</td>
                      <td className="py-1.5 px-2">
                        {s.gcPrice.toFixed(0)} / {s.xauSpotPrice.toFixed(0)}
                      </td>
                      <td className="py-1.5 px-2 text-amber-300">{s.basis >= 0 ? `+${s.basis.toFixed(1)}` : s.basis.toFixed(1)}</td>
                      <td className="py-1.5 px-2">{s.gvz !== null ? `${s.gvz.toFixed(1)} (${s.gvzPercentile1Y?.toFixed(0) ?? '--'}%)` : '—'}</td>
                      <td className="py-1.5 px-2">{s.skew25Delta !== null ? `${s.skew25Delta >= 0 ? '+' : ''}${s.skew25Delta.toFixed(2)}%` : '—'}</td>
                      <td className="py-1.5 px-2">
                        {s.netGexTotalM !== null && s.netGexTotalM !== undefined
                          ? `${s.netGexTotalM >= 0 ? '+' : ''}${s.netGexTotalM.toFixed(1)}M`
                          : '—'}
                      </td>
                      <td className="py-1.5 px-2 text-cyan-300">{s.topLevelsSpot.map((v) => v.toFixed(0)).join(' · ')}</td>
                      <td className="py-1.5 px-2 font-bold">{s.verdict}</td>
                      <td className="py-1.5 px-2 text-right" title={g?.note}>
                        {g ? (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              g.outcome === 'WIN'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : g.outcome === 'LOSS'
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-slate-700/60 text-slate-300'
                            }`}
                          >
                            {g.outcome} ({g.spotChange >= 0 ? '+' : ''}{g.spotChange.toFixed(0)})
                          </span>
                        ) : (
                          <span className="text-slate-500">Pending</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-4 text-center text-xs text-slate-500">
            Click <strong className="text-amber-300">Save Today</strong> once per session to sync Basis, Skew, Gamma &amp; Vega to your cloud vault and auto-grade each verdict next session.
          </div>
        )}
      </div>

      {/* EXPORT MODAL: PINE SCRIPT v5 / PYTHON 3 BLACK-76 ANALYZER */}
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
                    ? 'TradingView Pine Script v5 — Gamma×OI, Walls & Expected Move'
                    : 'Python 3 Tool — Actual Loaded Chain & Black-76 GEX Analyzer'}
                </h3>
                <p className="text-xs text-slate-400">
                  {scriptModal === 'pine'
                    ? 'Plots basis-adjusted Top 3 levels, Call/Put Walls, Zero-Gamma Flip, and 1D Expected Move bands.'
                    : 'Embeds your actual analyzed contract rows (no placeholders), computes interpolated 25Δ skew, Flip & Max Pain.'}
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
      {/* MANUAL MODAL: HOW TO READ & SPOT REVERSALS */}
      {isManualOpen && (
        <GoldOptionsManualModal
          analysis={analysis}
          isNewsHazard={isNewsHazard}
          onClose={() => setIsManualOpen(false)}
        />
      )}
    </div>
  );
};
