import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Code2,
  Sparkles,
  Play,
  Upload,
  Trash2,
  Eye,
  EyeOff,
  Check,
  AlertTriangle,
  SlidersHorizontal,
  Wand2,
  Plus,
  Gauge,
  Radar,
  Bell,
  Cloud,
  Send,
  Zap,
  RefreshCw,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../../lib/firebase.ts';
import { pushTradingCloudStateNow, PINE_BRIDGE_HYDRATED_EVENT } from '../../utils/tradingCloudSync.ts';
import { Candle, Timeframe } from '../../utils/stockCandles.ts';
import {
  ActivePineScript,
  PINE_PRESET_TEMPLATES,
  PineOptimizationCandidate,
  compileAndRunPineScript,
  optimizePineScriptParameters,
} from '../../utils/pineScriptEngine.ts';
import {
  DEFAULT_SCANNER_WATCHLIST,
  PINE_BRIDGE_UPDATED_EVENT,
  PineBridgeConfig,
  PineScannerHit,
  executePineSignalToPaper,
  loadPineBridgeConfig,
  savePineBridgeConfig,
  scanWatchlistWithPineScripts,
} from '../../utils/pineSignalBridge.ts';
import { playAlertChime } from './PriceAlertsModal.tsx';

interface PineScriptStudioProps {
  ticker: string;
  timeframe: Timeframe;
  candles: Candle[];
  activeScripts: ActivePineScript[];
  onInjectScript: (script: ActivePineScript) => void;
  onToggleScript: (id: string) => void;
  onRemoveScript: (id: string) => void;
  onUpdateScriptOverrides: (id: string, overrides: Record<string, number | boolean | string>) => void;
  onSelectTicker?: (ticker: string) => void;
  scannerHits?: PineScannerHit[];
  onScannerHitsChange?: (hits: PineScannerHit[]) => void;
}

const AI_QUICK_PROMPTS = [
  'EMA 9/21 pullback strategy with RSI filter and 2x ATR stop',
  'SuperTrend + ADX trend continuation with Buy/Sell arrows',
  'Bollinger Bands squeeze breakout strategy with TP/SL',
  'Stochastic + RSI double oversold oscillator sub-pane',
];

const WATCHLIST_CANDIDATES = [
  'XAU/USD',
  'EUR/USD',
  'GBP/JPY',
  'GBP/USD',
  'USD/JPY',
  'USD/CHF',
  'AUD/USD',
  'NAS100',
  'US500',
  'US30',
  'XAG/USD',
  'USD/KES',
  'BTC/USD',
  'ETH/USD',
];

export const PineScriptStudio: React.FC<PineScriptStudioProps> = ({
  ticker,
  timeframe,
  candles,
  activeScripts,
  onInjectScript,
  onToggleScript,
  onRemoveScript,
  onUpdateScriptOverrides,
  onSelectTicker,
  scannerHits: externalScannerHits,
  onScannerHitsChange,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [editingScriptId, setEditingScriptId] = useState<string | null>(
    activeScripts[0]?.id || null
  );
  const [scriptName, setScriptName] = useState<string>(
    activeScripts[0]?.name || PINE_PRESET_TEMPLATES[0].name
  );
  const [code, setCode] = useState<string>(
    activeScripts[0]?.code || PINE_PRESET_TEMPLATES[0].code
  );
  const [sourceTag, setSourceTag] = useState<ActivePineScript['source']>(
    activeScripts[0]?.source || 'preset'
  );
  const [draftOverrides, setDraftOverrides] = useState<Record<string, number | boolean | string>>(
    activeScripts[0]?.inputOverrides || {}
  );
  const [aiExplanation, setAiExplanation] = useState<string>(
    activeScripts[0]?.explanation || ''
  );

  // AI Builder state
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiMode, setAiMode] = useState<'auto' | 'indicator' | 'strategy'>('auto');
  const [modifyCurrentWithAi, setModifyCurrentWithAi] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Parameter Optimizer (#2)
  const [optResults, setOptResults] = useState<PineOptimizationCandidate[]>([]);
  const [isOptimizing, setIsOptimizing] = useState(false);

  // Auto-Scanner (#1), Paper Bridge (#3) & Cloud Sync (#5)
  const [bridgeConfig, setBridgeConfig] = useState<PineBridgeConfig>(() => loadPineBridgeConfig());
  const [internalScannerHits, setInternalScannerHits] = useState<PineScannerHit[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [lastScanTime, setLastScanTime] = useState<string | null>(null);
  const [cloudUid, setCloudUid] = useState<string | null>(() => auth.currentUser?.uid || null);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);

  const scannerHits = externalScannerHits ?? internalScannerHits;
  const setScannerHits = (hits: PineScannerHit[]) => {
    setInternalScannerHits(hits);
    onScannerHitsChange?.(hits);
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setCloudUid(user?.uid || null);
    });
    const reloadBridge = () => setBridgeConfig(loadPineBridgeConfig());
    window.addEventListener(PINE_BRIDGE_UPDATED_EVENT, reloadBridge);
    window.addEventListener(PINE_BRIDGE_HYDRATED_EVENT, reloadBridge);
    return () => {
      unsub();
      window.removeEventListener(PINE_BRIDGE_UPDATED_EVENT, reloadBridge);
      window.removeEventListener(PINE_BRIDGE_HYDRATED_EVENT, reloadBridge);
    };
  }, []);

  const livePreview = useMemo(() => {
    return compileAndRunPineScript(code, candles, draftOverrides);
  }, [code, candles, draftOverrides]);

  const showNotice = (msg: string) => {
    setStatusNotice(msg);
    setTimeout(() => setStatusNotice(null), 3500);
  };

  const handleLoadPreset = (presetId: string) => {
    const preset = PINE_PRESET_TEMPLATES.find((p) => p.id === presetId);
    if (!preset) return;
    setEditingScriptId(null);
    setScriptName(preset.name);
    setCode(preset.code);
    setSourceTag('preset');
    setDraftOverrides({});
    setOptResults([]);
    setAiExplanation(preset.description);
    setAiError(null);
  };

  const handleSelectActiveScript = (script: ActivePineScript) => {
    setEditingScriptId(script.id);
    setScriptName(script.name);
    setCode(script.code);
    setSourceTag(script.source);
    setDraftOverrides(script.inputOverrides || {});
    setOptResults([]);
    setAiExplanation(script.explanation || '');
    setAiError(null);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (!content.trim()) return;
      const baseName = file.name.replace(/\.(pine|txt)$/i, '') || 'Uploaded Pine Script';
      setEditingScriptId(null);
      setScriptName(baseName);
      setCode(content);
      setSourceTag('file');
      setDraftOverrides({});
      setOptResults([]);
      setAiExplanation(`Loaded from file ${file.name}`);
      showNotice(`Loaded ${file.name}`);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleInject = (
    overrideName?: string,
    overrideCode?: string,
    overrideSource?: ActivePineScript['source'],
    overrideExplanation?: string
  ) => {
    const targetCode = overrideCode ?? code;
    const evalCheck = compileAndRunPineScript(targetCode, candles, draftOverrides);
    if (!evalCheck.ok) {
      setAiError(
        `Cannot inject: Line ${evalCheck.errors[0]?.line || 1} — ${evalCheck.errors[0]?.message}`
      );
      return;
    }

    const finalTitle =
      (overrideName ?? scriptName).trim() || evalCheck.meta.title || 'Custom Pine Script';
    const id = editingScriptId || `pine_${Date.now()}`;

    onInjectScript({
      id,
      name: finalTitle,
      code: targetCode,
      enabled: true,
      source: overrideSource ?? sourceTag,
      inputOverrides: Object.keys(draftOverrides).length > 0 ? draftOverrides : undefined,
      explanation: overrideExplanation ?? aiExplanation,
      updatedAt: Date.now(),
    });
    setEditingScriptId(id);
    setAiError(null);
    showNotice(`Injected "${finalTitle}" onto ${ticker} chart`);
  };

  const parsePineResponseSafely = async (resp: Response): Promise<Record<string, unknown>> => {
    const raw = await resp.text();
    const trimmed = raw.trim();
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    if (!trimmed || trimmed.startsWith('<') || contentType.includes('text/html')) {
      throw new Error(`Pine Script AI server reset momentarily (${resp.status || 'network'}). Please try again.`);
    }
    try {
      return JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      const lower = trimmed.toLowerCase();
      if (resp.status === 504 || lower.includes('timeout') || lower.includes('timed out')) {
        throw new Error('Pine Script AI request timed out. Please try again.');
      }
      if (resp.status >= 500 || lower.includes('function_invocation_failed') || lower.includes('server error')) {
        throw new Error('Pine Script AI encountered a temporary server error. Please try again.');
      }
      throw new Error(`Pine Script AI received an unexpected response (${resp.status}). Please try again.`);
    }
  };

  const handleAiGenerate = async (autoInject: boolean) => {
    if (!aiPrompt.trim() || aiPrompt.trim().length < 4) {
      setAiError('Describe what indicator or strategy you want AI to build.');
      return;
    }
    setIsGenerating(true);
    setAiError(null);
    try {
      const payload = JSON.stringify({
        prompt: aiPrompt.trim(),
        mode: aiMode,
        ticker,
        timeframe,
        currentCode: modifyCurrentWithAi ? code : undefined,
      });

      let resp: Response | null = null;
      let data: Record<string, unknown> = {};
      const maxAttempts = 2;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 24000);
        try {
          resp = await fetch('/api/pine/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }

        const isTransientRetryable =
          resp.status === 500 || resp.status === 502 || resp.status === 503 || resp.status === 504;
        if (attempt < maxAttempts - 1 && isTransientRetryable) {
          // Only retry automatically if response wasn't an explicit missing-key configuration 503
          const peekText = await resp.text().catch(() => '');
          let peekJson: Record<string, unknown> = {};
          try {
            peekJson = peekText ? (JSON.parse(peekText) as Record<string, unknown>) : {};
          } catch {
            peekJson = {};
          }
          if (peekJson?.code === 'GEMINI_KEY_MISSING') {
            data = peekJson;
            break;
          }
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }

        data = await parsePineResponseSafely(resp);
        break;
      }

      if (!resp || !resp.ok) {
        const msg = typeof data?.error === 'string' && data.error.trim()
          ? data.error
          : `AI request failed (${resp?.status || 'network'})`;
        throw new Error(msg);
      }

      const generatedCode = String(data.pineCode || '').trim();
      if (!generatedCode) {
        throw new Error('AI returned empty Pine Script code. Please try again.');
      }
      const generatedName = String(data.name || 'AI Pine Script');
      const generatedExplanation = String(data.explanation || '');

      setEditingScriptId(modifyCurrentWithAi ? editingScriptId : null);
      setScriptName(generatedName);
      setCode(generatedCode);
      setSourceTag('ai');
      setDraftOverrides({});
      setOptResults([]);
      setAiExplanation(generatedExplanation);

      if (autoInject) {
        const evalCheck = compileAndRunPineScript(generatedCode, candles, {});
        if (!evalCheck.ok) {
          setAiError(
            `AI generated code has a syntax issue at Line ${evalCheck.errors[0]?.line}: ${evalCheck.errors[0]?.message}. Review it in the editor below.`
          );
          return;
        }
        const id = modifyCurrentWithAi && editingScriptId ? editingScriptId : `pine_${Date.now()}`;
        onInjectScript({
          id,
          name: generatedName,
          code: generatedCode,
          enabled: true,
          source: 'ai',
          explanation: generatedExplanation,
          updatedAt: Date.now(),
        });
        setEditingScriptId(id);
        showNotice(`AI built & injected "${generatedName}" onto ${ticker} chart`);
      } else {
        showNotice(`AI generated "${generatedName}" — review or click Inject on Chart`);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setAiError('Pine Script AI timed out waiting for the server. Please try again.');
      } else {
        setAiError(err instanceof Error ? err.message : 'Failed to generate Pine Script.');
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleInputChange = (key: string, value: number | boolean | string) => {
    const next = { ...draftOverrides, [key]: value };
    setDraftOverrides(next);
    if (editingScriptId && activeScripts.some((s) => s.id === editingScriptId)) {
      onUpdateScriptOverrides(editingScriptId, next);
    }
  };

  const handleRunOptimizer = () => {
    setIsOptimizing(true);
    setTimeout(() => {
      const ranked = optimizePineScriptParameters(code, candles, draftOverrides, 36);
      setOptResults(ranked);
      setIsOptimizing(false);
      if (ranked.length === 0) {
        showNotice('Optimizer requires a strategy script with >= 20 bars.');
      } else {
        showNotice(`Tested ${ranked.length} top parameter profiles on ${ticker}`);
      }
    }, 10);
  };

  const handleApplyOptimizedCandidate = (candidate: PineOptimizationCandidate) => {
    setDraftOverrides(candidate.overrides);
    if (editingScriptId && activeScripts.some((s) => s.id === editingScriptId)) {
      onUpdateScriptOverrides(editingScriptId, candidate.overrides);
      showNotice(`Applied rank #${candidate.rank} parameters to chart`);
    } else {
      handleInject(scriptName, code, sourceTag, aiExplanation);
    }
  };

  const handleManualScan = async () => {
    const enabledCount = activeScripts.filter((s) => s.enabled).length;
    if (enabledCount === 0) {
      showNotice('Inject or enable at least 1 Pine script first to scan the watchlist.');
      return;
    }
    setIsScanning(true);
    try {
      const hits = await scanWatchlistWithPineScripts({
        watchlist: bridgeConfig.watchlist,
        scripts: activeScripts,
        timeframe,
      });
      setScannerHits(hits);
      setLastScanTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      if (hits.some((h) => h.isFreshBar) && bridgeConfig.autoAlertEnabled) {
        playAlertChime();
      }
      showNotice(
        hits.length > 0
          ? `Scanner found ${hits.length} Pine signal(s) across ${bridgeConfig.watchlist.length} assets`
          : `Scanned ${bridgeConfig.watchlist.length} assets — no recent setups`
      );
    } finally {
      setIsScanning(false);
    }
  };

  const handleSendLatestToPaper = () => {
    if (!livePreview.ok || !livePreview.latestSignal || livePreview.latestSignal.action === 'EXIT') {
      showNotice('No active BUY/SELL signal on this script yet.');
      return;
    }
    const res = executePineSignalToPaper({
      ticker,
      timeframe,
      candles,
      scriptId: editingScriptId || 'pine_preview',
      scriptName: scriptName || livePreview.meta.title,
      signal: livePreview.latestSignal,
      forceManual: true,
    });
    showNotice(
      res.opened
        ? `Opened Paper ${livePreview.latestSignal.action} on ${ticker}`
        : res.reason || 'Paper order skipped'
    );
  };

  const handleManualCloudSync = async () => {
    if (!cloudUid) {
      showNotice('Sign in to your account to enable cross-device Firestore Cloud Sync.');
      return;
    }
    setIsSyncingCloud(true);
    try {
      await pushTradingCloudStateNow(cloudUid);
      showNotice('Synced Pine scripts, chart drawings & bridge config to Cloud');
    } catch {
      showNotice('Cloud sync failed — saved locally');
    } finally {
      setIsSyncingCloud(false);
    }
  };

  const toggleWatchlistTicker = (sym: string) => {
    const exists = bridgeConfig.watchlist.includes(sym);
    const nextList = exists
      ? bridgeConfig.watchlist.filter((t) => t !== sym)
      : [...bridgeConfig.watchlist, sym].slice(0, 20);
    const updated = savePineBridgeConfig({
      ...bridgeConfig,
      watchlist: nextList.length > 0 ? nextList : DEFAULT_SCANNER_WATCHLIST,
    });
    setBridgeConfig(updated);
  };

  const lineCount = code.split('\n').length;

  return (
    <div className="rounded-2xl bg-[#080e18] border border-[#162540] p-4 sm:p-5 space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#142036]">
        <div>
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-[#0df2c9]" />
            <h3 className="text-sm font-bold text-white">Pine Script Studio &amp; AI Builder</h3>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Load TradingView Pine v4/v5 scripts or ask AI to build indicators &amp; strategies on{' '}
            <span className="font-mono text-slate-200">{ticker}</span>{' '}
            <span aria-hidden="true">·</span>{' '}
            <span className="font-mono text-teal-300">{timeframe}</span>{' '}
            <span aria-hidden="true">·</span>{' '}
            <span className="font-mono tabular-nums">{candles.length} bars</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {statusNotice && (
            <span className="inline-flex items-center gap-1.5 text-xs font-mono text-[#0df2c9]">
              <Check className="w-3.5 h-3.5" />
              {statusNotice}
            </span>
          )}

          <button
            type="button"
            onClick={handleManualCloudSync}
            disabled={isSyncingCloud}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
              cloudUid
                ? 'bg-[#0c1a2e] hover:bg-[#132642] border-teal-500/35 text-teal-300'
                : 'bg-[#0d1626] border-[#1c2e4c] text-slate-400 hover:text-slate-200'
            }`}
            title={cloudUid ? 'Push scripts & chart drawings to Firestore now' : 'Sign in to sync across devices'}
          >
            <Cloud className="w-3.5 h-3.5" />
            <span>{isSyncingCloud ? 'Syncing...' : cloudUid ? 'Cloud Synced' : 'Local Only'}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pine,.txt"
            onChange={handleFileUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1626] hover:bg-[#14223b] border border-[#1c2e4c] text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-teal-400" />
            <span>Load .pine File</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditingScriptId(null);
              setScriptName('Custom Pine Indicator');
              setSourceTag('custom');
              setDraftOverrides({});
              setOptResults([]);
              setAiExplanation('');
              setCode(`//@version=5
indicator("My Custom EMA", shorttitle="MyEMA", overlay=true)
len = input.int(20, "EMA Length", minval=2, maxval=200)
emaLine = ta.ema(close, len)
plot(emaLine, title="EMA", color=#0df2c9, linewidth=2)`);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d1626] hover:bg-[#14223b] border border-[#1c2e4c] text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 text-slate-400" />
            <span>New Script</span>
          </button>
        </div>
      </div>

      {/* Section 1: AI Pine Script Builder */}
      <div className="rounded-xl bg-[#060b14] border border-[#182947] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-teal-300">
            <Sparkles className="w-3.5 h-3.5 text-[#0df2c9]" />
            <span>Ask AI to Build &amp; Inject Pine Script</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={modifyCurrentWithAi}
                onChange={(e) => setModifyCurrentWithAi(e.target.checked)}
                className="rounded border-[#24395e] bg-[#0a1220] accent-[#0df2c9]"
              />
              <span>Modify code in editor</span>
            </label>

            <div className="flex items-center rounded-lg bg-[#0a111f] border border-[#1a2b46] p-0.5 text-[11px] font-mono">
              {(['auto', 'indicator', 'strategy'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setAiMode(m)}
                  className={`px-2 py-0.5 rounded capitalize transition-colors cursor-pointer ${
                    aiMode === m
                      ? 'bg-teal-500/20 text-[#0df2c9] font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isGenerating) {
                e.preventDefault();
                handleAiGenerate(true);
              }
            }}
            placeholder="e.g. Build an EMA 9/21 pullback strategy with RSI > 50 filter, 1.8x ATR stop and Buy/Sell arrows..."
            className="flex-1 px-3 py-2 rounded-lg bg-[#0b1322] border border-[#1b2e4d] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#0df2c9]"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => handleAiGenerate(false)}
              className="px-3 py-2 rounded-lg bg-[#0f1b2e] hover:bg-[#172844] border border-[#22395e] text-xs font-semibold text-slate-200 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isGenerating ? 'Building...' : 'Generate Code'}
            </button>
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => handleAiGenerate(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0df2c9] hover:bg-[#19ffd6] text-slate-950 text-xs font-bold disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>{isGenerating ? 'Generating...' : 'Build & Inject'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-slate-500 mr-1">Ideas:</span>
          {AI_QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setAiPrompt(q)}
              className="px-2 py-0.5 rounded bg-[#0c1424] hover:bg-[#13213a] border border-[#1a2b46] text-slate-300 hover:text-white transition-colors cursor-pointer text-left"
            >
              {q}
            </button>
          ))}
        </div>

        {aiError && (
          <div className="flex items-start gap-2 p-2.5 rounded-lg bg-rose-950/40 border border-rose-500/40 text-xs text-rose-300">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{aiError}</span>
          </div>
        )}
      </div>

      {/* Section 2: Editor + Optimizer + Active Scripts & Strategy Metrics */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left/Main: Code Editor + Parameter Tuner + Parameter Optimizer */}
        <div className="xl:col-span-8 space-y-3">
          {/* Template Selector & Script Name */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <input
                type="text"
                value={scriptName}
                onChange={(e) => setScriptName(e.target.value)}
                placeholder="Script display name"
                className="flex-1 px-3 py-1.5 rounded-lg bg-[#060b14] border border-[#1a2b46] text-xs font-semibold text-white focus:outline-none focus:border-[#0df2c9]"
              />
              <span className="text-[11px] font-mono text-slate-400 whitespace-nowrap">
                {livePreview.meta.type === 'strategy' ? 'Strategy' : 'Indicator'}{' '}
                <span aria-hidden="true">·</span>{' '}
                {livePreview.meta.overlay ? 'Overlay' : 'Sub-pane'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <select
                aria-label="Load Pine Script template"
                value=""
                onChange={(e) => {
                  if (e.target.value) handleLoadPreset(e.target.value);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#0b1322] border border-[#1b2e4d] text-xs text-slate-200 focus:outline-none focus:border-[#0df2c9] cursor-pointer"
              >
                <option value="">Load Preset Template...</option>
                {PINE_PRESET_TEMPLATES.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    [{tpl.category}] {tpl.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => handleInject()}
                disabled={!livePreview.ok}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>
                  {editingScriptId && activeScripts.some((s) => s.id === editingScriptId)
                    ? 'Update on Chart'
                    : 'Inject on Chart'}
                </span>
              </button>
            </div>
          </div>

          {aiExplanation && (
            <div className="text-xs text-slate-300 bg-[#060b14] border border-[#15243e] rounded-lg px-3 py-2">
              {aiExplanation}
            </div>
          )}

          {/* Code Editor */}
          <div className="rounded-xl overflow-hidden border border-[#1a2b46] bg-[#050912]">
            <div className="flex items-center justify-between px-3 py-1.5 bg-[#0a1220] border-b border-[#162540] text-[11px] font-mono text-slate-400">
              <span>Pine Script v{livePreview.meta.version}</span>
              <span>
                {lineCount} lines <span aria-hidden="true">·</span>{' '}
                {livePreview.ok ? (
                  <span className="text-emerald-400">
                    Compiled ({livePreview.plots.length} plots, {livePreview.markers.length} markers)
                  </span>
                ) : (
                  <span className="text-rose-400">{livePreview.errors.length} error(s)</span>
                )}
              </span>
            </div>
            <textarea
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              rows={12}
              className="w-full p-3 bg-[#050912] text-slate-100 font-mono text-xs leading-relaxed focus:outline-none resize-y"
              placeholder="//@version=5&#10;indicator('My Indicator', overlay=true)"
            />
          </div>

          {/* Compiler Errors / Warnings */}
          {!livePreview.ok && livePreview.errors.length > 0 && (
            <div className="p-2.5 rounded-lg bg-rose-950/35 border border-rose-500/40 space-y-1 text-xs font-mono text-rose-300">
              {livePreview.errors.map((err, i) => (
                <div key={i}>
                  Line {err.line}: {err.message}
                </div>
              ))}
            </div>
          )}

          {livePreview.ok && livePreview.warnings.length > 0 && (
            <div className="p-2 rounded-lg bg-amber-950/25 border border-amber-500/30 text-[11px] font-mono text-amber-300">
              {livePreview.warnings.join(' · ')}
            </div>
          )}

          {/* Interactive input.* Parameter Tuner & 1-Click Optimizer (#2) */}
          {livePreview.inputs.length > 0 && (
            <div className="rounded-xl bg-[#060b14] border border-[#162540] p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#0df2c9]" />
                  <span>Script Inputs (Live Tuning)</span>
                </div>

                {livePreview.strategyMetrics && (
                  <button
                    type="button"
                    onClick={handleRunOptimizer}
                    disabled={isOptimizing || !livePreview.ok}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0d1c33] hover:bg-[#142b4d] border border-teal-500/40 text-[11px] font-bold text-[#0df2c9] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <Gauge className="w-3.5 h-3.5" />
                    <span>{isOptimizing ? 'Sweeping...' : '1-Click Optimize Params'}</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {livePreview.inputs.map((inp) => {
                  const curVal =
                    draftOverrides[inp.key] !== undefined
                      ? draftOverrides[inp.key]
                      : inp.defaultValue;

                  if (inp.inputType === 'bool') {
                    return (
                      <label
                        key={inp.key}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#0b1322] border border-[#192946] text-xs text-slate-200 cursor-pointer"
                      >
                        <span className="truncate">{inp.title}</span>
                        <input
                          type="checkbox"
                          checked={Boolean(curVal)}
                          onChange={(e) => handleInputChange(inp.key, e.target.checked)}
                          className="accent-[#0df2c9]"
                        />
                      </label>
                    );
                  }

                  if (inp.inputType === 'source') {
                    return (
                      <div key={inp.key} className="space-y-1">
                        <label className="text-[11px] text-slate-400 block truncate">
                          {inp.title}
                        </label>
                        <select
                          value={String(curVal)}
                          onChange={(e) => handleInputChange(inp.key, e.target.value)}
                          className="w-full px-2 py-1 rounded-lg bg-[#0b1322] border border-[#192946] text-xs font-mono text-white"
                        >
                          {['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'].map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  }

                  if (inp.inputType === 'string') {
                    return (
                      <div key={inp.key} className="space-y-1">
                        <label className="text-[11px] text-slate-400 block truncate">
                          {inp.title}
                        </label>
                        <input
                          type="text"
                          value={String(curVal)}
                          onChange={(e) => handleInputChange(inp.key, e.target.value)}
                          className="w-full px-2 py-1 rounded-lg bg-[#0b1322] border border-[#192946] text-xs font-mono text-white"
                        />
                      </div>
                    );
                  }

                  return (
                    <div key={inp.key} className="space-y-1">
                      <label className="text-[11px] text-slate-400 block truncate">
                        {inp.title}
                      </label>
                      <input
                        type="number"
                        value={Number(curVal)}
                        min={inp.min}
                        max={inp.max}
                        step={inp.step ?? (inp.inputType === 'float' ? 0.1 : 1)}
                        onChange={(e) => {
                          const parsed =
                            inp.inputType === 'int'
                              ? parseInt(e.target.value, 10)
                              : parseFloat(e.target.value);
                          if (Number.isFinite(parsed)) {
                            handleInputChange(inp.key, parsed);
                          }
                        }}
                        className="w-full px-2 py-1 rounded-lg bg-[#0b1322] border border-[#192946] text-xs font-mono tabular-nums text-white"
                      />
                    </div>
                  );
                })}
              </div>

              {/* Optimizer Ranked Candidates */}
              {optResults.length > 0 && (
                <div className="pt-2 border-t border-[#162540] space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-teal-300">
                      Top Optimized Parameter Sets on {ticker} ({timeframe})
                    </span>
                    <button
                      type="button"
                      onClick={() => setOptResults([])}
                      className="text-slate-500 hover:text-slate-300 cursor-pointer"
                    >
                      Hide
                    </button>
                  </div>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {optResults.map((cand) => (
                      <div
                        key={cand.rank}
                        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#0b1322] border border-[#192946] text-[11px] font-mono tabular-nums"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-[#0df2c9]">#{cand.rank}</span>
                          <span className={cand.netProfitPct >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                            {cand.netProfitPct >= 0 ? '+' : ''}
                            {cand.netProfitPct.toFixed(2)}%
                          </span>
                          <span className="text-slate-300">Win {cand.winRatePct.toFixed(0)}%</span>
                          <span className="text-teal-300">PF {cand.profitFactor.toFixed(2)}</span>
                          <span className="text-rose-300">DD -{cand.maxDrawdownPct.toFixed(1)}%</span>
                          <span className="text-slate-400">({cand.totalTrades}t)</span>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="text-slate-400 font-sans">
                            {Object.entries(cand.overrides)
                              .map(([k, v]) => `${k}=${v}`)
                              .join(', ')}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleApplyOptimizedCandidate(cand)}
                            className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-500/40 text-emerald-300 font-sans font-bold cursor-pointer"
                          >
                            Apply
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Active Chart Scripts + Paper Auto-Bridge (#3) + Live Strategy Metrics */}
        <div className="xl:col-span-4 space-y-4">
          {/* Active Scripts List */}
          <div className="rounded-xl bg-[#060b14] border border-[#162540] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white">Active on Chart</span>
              <span className="text-[11px] font-mono tabular-nums text-slate-400">
                {activeScripts.filter((s) => s.enabled).length} / {activeScripts.length} active
              </span>
            </div>

            {activeScripts.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-500">
                No Pine scripts injected yet. Pick a template, upload a .pine file, or use AI above.
              </div>
            ) : (
              <div className="space-y-1.5">
                {activeScripts.map((s) => {
                  const isEditing = editingScriptId === s.id;
                  return (
                    <div
                      key={s.id}
                      className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs transition-colors ${
                        isEditing
                          ? 'bg-[#0e1b2f] border-[#0df2c9]/45'
                          : 'bg-[#0b1322] border-[#192946]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectActiveScript(s)}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="font-semibold text-white truncate">{s.name}</div>
                        <div className="text-[10px] font-mono text-slate-400 capitalize">
                          {s.source} <span aria-hidden="true">·</span>{' '}
                          {s.enabled ? 'Visible' : 'Hidden'}
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleScript(s.id)}
                          className="p-1 rounded hover:bg-[#162742] text-slate-300 cursor-pointer"
                          title={s.enabled ? 'Hide from chart' : 'Show on chart'}
                        >
                          {s.enabled ? (
                            <Eye className="w-3.5 h-3.5 text-[#0df2c9]" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onRemoveScript(s.id);
                            if (editingScriptId === s.id) setEditingScriptId(null);
                          }}
                          className="p-1 rounded hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 cursor-pointer"
                          title="Remove script"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Pine-to-Paper Terminal Auto-Execution Bridge (#3) */}
          <div className="rounded-xl bg-[#060b14] border border-[#162540] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                <Zap className="w-3.5 h-3.5 text-[#0df2c9]" />
                <span>Pine-to-Paper Bridge</span>
              </div>
              <button
                type="button"
                onClick={() =>
                  setBridgeConfig(
                    savePineBridgeConfig({
                      ...bridgeConfig,
                      autoPaperEnabled: !bridgeConfig.autoPaperEnabled,
                    })
                  )
                }
                className={`px-2.5 py-0.5 rounded text-[11px] font-mono font-bold transition-colors cursor-pointer ${
                  bridgeConfig.autoPaperEnabled
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/45'
                    : 'bg-[#0b1322] text-slate-400 border border-[#1c2e4c]'
                }`}
              >
                {bridgeConfig.autoPaperEnabled ? 'AUTO ON' : 'MANUAL'}
              </button>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Automatically mirrors fresh Pine BUY/SELL bar signals into your Paper Trading Desk with 1% risk sizing &amp; SL/TP protection.
            </p>
            {livePreview.ok && livePreview.latestSignal && livePreview.latestSignal.action !== 'EXIT' && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-mono text-slate-300">
                  Latest:{' '}
                  <strong
                    className={
                      livePreview.latestSignal.action === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                    }
                  >
                    {livePreview.latestSignal.action}
                  </strong>{' '}
                  @ {livePreview.latestSignal.price}
                </span>
                <button
                  type="button"
                  onClick={handleSendLatestToPaper}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0df2c9] hover:bg-[#19ffd6] text-slate-950 text-[11px] font-bold cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  <span>Send to Paper</span>
                </button>
              </div>
            )}
          </div>

          {/* Strategy Backtest Telemetry Preview */}
          {livePreview.ok && livePreview.strategyMetrics && (
            <div className="rounded-xl bg-[#060b14] border border-[#162540] p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white">Strategy Simulation ({ticker})</span>
                <span className="text-[11px] font-mono text-slate-400">{timeframe}</span>
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-xs">
                <div className="p-2 rounded-lg bg-[#0b1322] border border-[#192946]">
                  <span className="text-[10px] text-slate-400 block">Net Return</span>
                  <strong
                    className={
                      livePreview.strategyMetrics.netProfitPct >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }
                  >
                    {livePreview.strategyMetrics.netProfitPct >= 0 ? '+' : ''}
                    {livePreview.strategyMetrics.netProfitPct.toFixed(2)}%
                  </strong>
                </div>
                <div className="p-2 rounded-lg bg-[#0b1322] border border-[#192946]">
                  <span className="text-[10px] text-slate-400 block">Win Rate</span>
                  <strong className="text-white">
                    {livePreview.strategyMetrics.winRatePct.toFixed(1)}%{' '}
                    <span className="text-[10px] text-slate-400">
                      ({livePreview.strategyMetrics.wins}/{livePreview.strategyMetrics.totalTrades})
                    </span>
                  </strong>
                </div>
                <div className="p-2 rounded-lg bg-[#0b1322] border border-[#192946]">
                  <span className="text-[10px] text-slate-400 block">Profit Factor</span>
                  <strong className="text-[#0df2c9]">
                    {livePreview.strategyMetrics.profitFactor.toFixed(2)}
                  </strong>
                </div>
                <div className="p-2 rounded-lg bg-[#0b1322] border border-[#192946]">
                  <span className="text-[10px] text-slate-400 block">Max Drawdown</span>
                  <strong className="text-rose-300">
                    -{livePreview.strategyMetrics.maxDrawdownPct.toFixed(2)}%
                  </strong>
                </div>
              </div>

              {livePreview.strategyMetrics.trades.length > 0 && (
                <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                  <div className="text-[10px] font-mono uppercase text-slate-500">
                    Recent Simulated Trades
                  </div>
                  {livePreview.strategyMetrics.trades.slice(0, 8).map((tr, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between text-[11px] font-mono tabular-nums py-1 border-b border-[#121e33] last:border-0"
                    >
                      <span
                        className={
                          tr.side === 'LONG' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'
                        }
                      >
                        {tr.side} · {tr.exitReason}
                      </span>
                      <span className={tr.pnlPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                        {tr.pnlPct >= 0 ? '+' : ''}
                        {tr.pnlPct.toFixed(2)}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Section 3: Pine Strategy Auto-Scanner & Live Alerts (#1) */}
      <div className="rounded-xl bg-[#060b14] border border-[#162540] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              <Radar className="w-4 h-4 text-[#0df2c9]" />
              <span>Pine Strategy Watchlist Auto-Scanner &amp; Live Alerts</span>
              {lastScanTime && (
                <span className="text-[10px] font-mono text-slate-400 font-normal">
                  Last scan {lastScanTime}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Evaluates your active Pine scripts across {bridgeConfig.watchlist.length} watchlist pairs on {timeframe} bars.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setBridgeConfig(
                  savePineBridgeConfig({
                    ...bridgeConfig,
                    autoAlertEnabled: !bridgeConfig.autoAlertEnabled,
                  })
                )
              }
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                bridgeConfig.autoAlertEnabled
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  : 'bg-[#0b1322] border-[#1c2e4c] text-slate-400'
              }`}
            >
              <Bell className="w-3 h-3" />
              <span>{bridgeConfig.autoAlertEnabled ? 'Chime & Alerts On' : 'Alerts Muted'}</span>
            </button>

            <button
              type="button"
              disabled={isScanning}
              onClick={handleManualScan}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#0df2c9] hover:bg-[#19ffd6] text-slate-950 text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
              <span>{isScanning ? 'Scanning...' : 'Scan Watchlist Now'}</span>
            </button>
          </div>
        </div>

        {/* Watchlist Asset Selector */}
        <div className="flex flex-wrap items-center gap-1.5">
          {WATCHLIST_CANDIDATES.map((sym) => {
            const active = bridgeConfig.watchlist.includes(sym);
            return (
              <button
                key={sym}
                type="button"
                onClick={() => toggleWatchlistTicker(sym)}
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-500/15 border-teal-500/40 text-[#0df2c9]'
                    : 'bg-[#0b1322] border-[#192946] text-slate-400 hover:text-white'
                }`}
              >
                {sym}
              </button>
            );
          })}
        </div>

        {/* Scanner Hits List */}
        {scannerHits.length === 0 ? (
          <div className="py-3 text-xs text-slate-500 font-mono">
            Click &ldquo;Scan Watchlist Now&rdquo; (with at least 1 script injected) to detect live Pine entries across your selected pairs.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {scannerHits.map((hit) => (
              <div
                key={hit.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0b1322] border border-[#192946] text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-mono">
                    <span className="font-bold text-white">{hit.ticker}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                        hit.action === 'BUY'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {hit.action}
                    </span>
                    <span className="text-slate-300 tabular-nums">{hit.price}</span>
                    {hit.isFreshBar && (
                      <span className="text-[10px] text-[#0df2c9] font-semibold">LIVE BAR</span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate mt-0.5">
                    {hit.scriptName} · SL {hit.stopLoss} · TP {hit.takeProfit} ({hit.detectedAt})
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {onSelectTicker && (
                    <button
                      type="button"
                      onClick={() => onSelectTicker(hit.ticker)}
                      className="px-2 py-1 rounded bg-[#112038] hover:bg-[#193054] border border-[#22395e] text-[10px] font-semibold text-slate-200 cursor-pointer"
                    >
                      Chart
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      executePineSignalToPaper({
                        ticker: hit.ticker,
                        timeframe: hit.timeframe,
                        candles,
                        scriptId: hit.scriptId,
                        scriptName: hit.scriptName,
                        signal: {
                          time: hit.barTime,
                          barIndex: candles.length - 1,
                          action: hit.action,
                          text: hit.text,
                          price: hit.price,
                          stopPrice: hit.stopLoss,
                          limitPrice: hit.takeProfit,
                          isCurrentOpenBar: true,
                        },
                        forceManual: true,
                      });
                      showNotice(`Paper ${hit.action} placed on ${hit.ticker}`);
                    }}
                    className="px-2 py-1 rounded bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-500/40 text-[10px] font-bold text-emerald-300 cursor-pointer"
                  >
                    Paper
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
