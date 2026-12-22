/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * MT5 Terminal — Browser <-> Backend <-> MT5 Bridge (Python / EA WebRequest / MetaApi) <-> Broker
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileCode2,
  ListChecks,
  LogIn,
  OctagonX,
  RefreshCw,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../../utils/apiClient.ts';
import { useFinance } from '../../context/FinanceContext.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { Mt5CandleChart, type Mt5ChartCandle } from '../trading/Mt5CandleChart.tsx';
import { getMt5BridgeFile } from '../../utils/mt5BridgeTemplates.ts';

interface Mt5BridgeStatus {
  activeBridge: 'python_mt5' | 'mt5_ea' | 'metaapi' | 'standby';
  connected: boolean;
  lastContactSecondsAgo: number | null;
  metaApiConfigured: boolean;
  metaApiRegion?: string | null;
  metaApiConnectionStatus?: string | null;
  metaApiError?: string | null;
  eaSecretConfigured: boolean;
}

interface Mt5AccountState {
  login: string;
  server: string;
  currency: string;
  balance: number;
  equity: number;
  dailyRealizedPnl: number;
  floatingPnl: number;
  dailyNetPnl: number;
  dailyLossLimitDollars: number;
  dailyLossLocked: boolean;
  tradeMode: 'DEMO' | 'LIVE' | 'UNKNOWN';
  bid: number;
  ask: number;
  spreadPoints: number;
  bridgeSource: string;
}

interface Mt5RiskState {
  symbol: string;
  timeframe: 'M1' | 'M5' | 'M15' | 'M30' | 'H1';
  riskPercent: number;
  dailyLossLimitPercent: number;
  defaultLotSize: number;
  maxOpenPositions: number;
  maxSpreadPoints: number;
  minAdxTrend: number;
  requireHtfTrend: boolean;
  killSwitchActive: boolean;
  killSwitchReason: string | null;
  autoQueueOnSignal: boolean;
  magicNumber: number;
}

interface Mt5Position {
  ticket: number;
  symbol: string;
  type: 'BUY' | 'SELL';
  volume: number;
  openPrice: number;
  currentPrice: number;
  sl: number;
  tp: number;
  profit: number;
  openTime: string;
}

interface Mt5QueuedOrder {
  id: string;
  action: 'BUY' | 'SELL' | 'CLOSE' | 'CLOSE_ALL';
  symbol: string;
  volume: number;
  sl: number;
  tp: number;
  ticket?: number;
  timestamp: number;
}

interface Mt5Indicators {
  fastEmaNow: number;
  slowEmaNow: number;
  rsiNow: number;
  atrNow: number;
  adxNow: number;
  alignment: 'BULLISH' | 'BEARISH';
  crossover: 'BULLISH' | 'BEARISH' | 'NONE';
}

interface Mt5Signal {
  signal: 'BUY' | 'SELL' | 'NONE';
  blockedBy: string | null;
  reason: string;
}

interface Mt5AiCommentary {
  generatedAt: string;
  model: string;
  symbol: string;
  timeframe: string;
  trend: string;
  keyLevels: { support: string[]; resistance: string[] };
  riskNotes: string[];
  summary: string;
  disclaimer: string;
}

interface Mt5AuditEntry {
  id: string;
  timestamp: string;
  category: 'CANDLES' | 'SIGNAL' | 'ORDER' | 'RISK' | 'KILL_SWITCH' | 'AI_COMMENTARY' | 'BRIDGE';
  summary: string;
  symbol?: string;
  action?: string;
  blockedBy?: string | null;
  details?: string;
}

interface Mt5TerminalPayload {
  success: boolean;
  bridge: Mt5BridgeStatus;
  account: Mt5AccountState;
  risk: Mt5RiskState;
  candles: Mt5ChartCandle[];
  candleSource: 'MT5_BRIDGE' | 'SERVER_FEED' | 'NONE';
  indicators: Mt5Indicators | null;
  signal: Mt5Signal;
  positions: Mt5Position[];
  queuedOrders: Mt5QueuedOrder[];
  lastPingAck: {
    orderId: string;
    at: string;
    roundTripMs: number | null;
    message: string;
  } | null;
  lastExecutionResult: {
    orderId: string;
    action: string;
    status: 'OK' | 'ERROR';
    retcode: number;
    ticket: number;
    price: number;
    message: string;
    at: string;
  } | null;
  aiCommentary: Mt5AiCommentary | null;
  auditLog: Mt5AuditEntry[];
}

type TerminalTab = 'terminal' | 'risk' | 'bridge' | 'audit';
type BridgeGuideMode = 'ea' | 'python' | 'metaapi';

const SYMBOL_PRESETS = ['XAUUSD', 'XAUUSDm', 'XAUUSD.m', 'GOLD'];

const BROKER_EA_PRESETS = [
  { id: 'jm-std', label: 'JustMarkets (XAUUSD)', symbol: 'XAUUSD' },
  { id: 'jm-m', label: 'JustMarkets (XAUUSDm)', symbol: 'XAUUSDm' },
  { id: 'jm-dot', label: 'JustMarkets (XAUUSD.m)', symbol: 'XAUUSD.m' },
  { id: 'gold', label: 'GOLD', symbol: 'GOLD' },
] as const;

function csvCell(value: unknown): string {
  const s = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const Mt5TerminalView: React.FC = () => {
  const { setActiveTab } = useFinance();
  const { user, setAuthMode, setIsAuthModalOpen } = useAuth();
  const [tab, setTab] = useState<TerminalTab>('terminal');
  const [bridgeMode, setBridgeMode] = useState<BridgeGuideMode>('ea');
  const [data, setData] = useState<Mt5TerminalPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Order Ticket state
  const [orderLots, setOrderLots] = useState<number>(0.01);
  const [orderSl, setOrderSl] = useState<string>('');
  const [orderTp, setOrderTp] = useState<string>('');
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // AI Commentary state
  const [analyzingAi, setAnalyzingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Risk form state
  const [riskDraft, setRiskDraft] = useState<Partial<Mt5RiskState>>({});
  const [savingRisk, setSavingRisk] = useState(false);
  const [customSymbol, setCustomSymbol] = useState('');

  // Audit filter & EA generator state
  const [auditFilter, setAuditFilter] = useState<string>('ALL');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [downloadingFile, setDownloadingFile] = useState<string | null>(null);
  const [eaSymbol, setEaSymbol] = useState<string>('XAUUSD');
  const [eaSyncSec, setEaSyncSec] = useState<number>(5);
  const [eaTimeframe, setEaTimeframe] = useState<'M1' | 'M5' | 'M15'>('M5');
  const [sendingPing, setSendingPing] = useState<boolean>(false);
  const [testingCloud, setTestingCloud] = useState<boolean>(false);
  const [cloudTestResult, setCloudTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [showEaCode, setShowEaCode] = useState<boolean>(true);
  const [bridgeActionFeedback, setBridgeActionFeedback] = useState<string | null>(null);
  const eaCodeTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const serverOrigin = useMemo(() => {
    if (typeof window === 'undefined') return 'https://your-app-url';
    return window.location.origin;
  }, []);

  const generatedEaFile = useMemo(
    () =>
      getMt5BridgeFile('NjiaFedha_MT5_Bridge.mq5', serverOrigin, {
        symbol: eaSymbol.trim() || 'XAUUSD',
        syncSeconds: eaSyncSec,
        timeframe: eaTimeframe,
        magicNumber: data?.risk.magicNumber || 445566,
      }),
    [serverOrigin, eaSymbol, eaSyncSec, eaTimeframe, data?.risk.magicNumber]
  );

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 5000);
  };

  const loadState = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const resp = await apiFetch('/api/mt5/state');
      const json = await resp.json();
      if (resp.status === 401) {
        setNeedsSignIn(true);
        setError(null);
        return;
      }
      if (!resp.ok || !json?.success) {
        setError(json?.error || `Failed to load MT5 Terminal (HTTP ${resp.status}).`);
        return;
      }
      setNeedsSignIn(false);
      setData(json as Mt5TerminalPayload);
      setError(null);
      setRiskDraft((prev) => (Object.keys(prev).length === 0 ? json.risk : prev));
    } catch {
      setError('Unable to reach MT5 backend service.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadState();
  }, [loadState, user?.uid, user?.provider]);

  useEffect(() => {
    if (needsSignIn) return undefined;
    const timer = window.setInterval(() => loadState(false), 6000);
    return () => window.clearInterval(timer);
  }, [loadState, needsSignIn]);

  const copyTextReliable = async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below for iframe clipboard restrictions
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  };

  const handleCopy = async (key: string, text: string) => {
    const ok = await copyTextReliable(text);
    if (ok) {
      setCopiedKey(key);
      setBridgeActionFeedback('Copied to clipboard.');
      window.setTimeout(() => setCopiedKey(null), 2000);
      window.setTimeout(() => setBridgeActionFeedback(null), 4000);
    } else {
      setBridgeActionFeedback('Select the text manually and press Ctrl+C.');
    }
  };

  const handleDownloadBridgeFile = (fileName: string) => {
    setDownloadingFile(fileName);
    try {
      const file =
        fileName === 'NjiaFedha_MT5_Bridge.mq5'
          ? generatedEaFile
          : getMt5BridgeFile(fileName, serverOrigin);
      if (!file) {
        flashNotice(`Could not generate ${fileName}.`);
        return;
      }
      const blob = new Blob([file.content], { type: file.contentType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.downloadName;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Keep object URL alive briefly so browser finishes starting the download
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      flashNotice(`Started download for ${file.downloadName}.`);
      setBridgeActionFeedback(`Started download for ${file.downloadName}. If blocked by your browser preview, use "Select All" in the code box below and press Ctrl+C.`);
    } catch {
      flashNotice(`Failed to download ${fileName}. Use Copy EA Code or Select All below.`);
      setBridgeActionFeedback('Browser blocked download. Click "Select All" in the code box below and press Ctrl+C.');
    } finally {
      setDownloadingFile(null);
    }
  };

  const handleCopyEaCode = async () => {
    const code = generatedEaFile?.content || '';
    if (!code) {
      flashNotice('EA code is unavailable.');
      return;
    }
    setShowEaCode(true);
    const ok = await copyTextReliable(code);
    if (ok) {
      setCopiedKey('ea-code');
      window.setTimeout(() => setCopiedKey(null), 2000);
      flashNotice('Copied full EA code — paste into MetaEditor and press F7.');
      setBridgeActionFeedback('Copied full NjiaFedha_MT5_Bridge.mq5 code. Open MetaEditor (F4), paste, and press F7.');
    } else {
      // Auto-select textarea so one Ctrl+C works immediately
      window.setTimeout(() => {
        if (eaCodeTextareaRef.current) {
          eaCodeTextareaRef.current.focus();
          eaCodeTextareaRef.current.select();
        }
      }, 50);
      setBridgeActionFeedback('Code is selected in the box below — press Ctrl+C (or Cmd+C) to copy.');
    }
  };

  const handleSelectAllEaCode = () => {
    setShowEaCode(true);
    window.setTimeout(() => {
      if (eaCodeTextareaRef.current) {
        eaCodeTextareaRef.current.focus();
        eaCodeTextareaRef.current.select();
        eaCodeTextareaRef.current.setSelectionRange(0, eaCodeTextareaRef.current.value.length);
      }
    }, 30);
    setBridgeActionFeedback('All EA code selected — press Ctrl+C (or right-click → Copy), then paste into MetaEditor.');
  };

  const handleTestPing = async () => {
    setSendingPing(true);
    try {
      const resp = await apiFetch('/api/mt5/bridge/test-ping', { method: 'POST' });
      const json = await resp.json();
      if (!resp.ok || !json?.success) {
        flashNotice(json?.error || 'Could not queue test ping.');
        return;
      }
      flashNotice('Test PING queued — waiting for your MT5 EA to answer (zero trade risk).');
      loadState(false);
    } catch {
      flashNotice('Failed to send test ping.');
    } finally {
      setSendingPing(false);
    }
  };

  const handleToggleKillSwitch = async (nextActive: boolean, closeAll = false) => {
    try {
      const resp = await apiFetch('/api/mt5/kill-switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          active: nextActive,
          closeAll,
          reason: nextActive ? (closeAll ? 'Kill Switch + Close All triggered' : 'Manual Kill Switch engaged') : null,
        }),
      });
      const json = await resp.json();
      if (!resp.ok || !json?.success) {
        flashNotice(json?.error || 'Could not update Kill Switch.');
        return;
      }
      flashNotice(
        nextActive
          ? closeAll
            ? 'Emergency Kill Switch ON and CLOSE_ALL queued.'
            : 'Emergency Kill Switch ON — new entries blocked.'
          : 'Kill Switch disarmed.'
      );
      loadState(false);
    } catch {
      flashNotice('Network error toggling Kill Switch.');
    }
  };

  const handlePlaceOrder = async (action: 'BUY' | 'SELL' | 'CLOSE' | 'CLOSE_ALL', ticket?: number) => {
    setSubmittingOrder(true);
    try {
      const resp = await apiFetch('/api/mt5/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          symbol: data?.risk.symbol || 'XAUUSD',
          volume: orderLots,
          sl: orderSl ? Number(orderSl) : undefined,
          tp: orderTp ? Number(orderTp) : undefined,
          ticket,
        }),
      });
      const json = await resp.json();
      if (!resp.ok || !json?.success) {
        flashNotice(json?.error || `Order rejected (HTTP ${resp.status}).`);
        return;
      }
      flashNotice(json.message || `Queued ${action} order.`);
      loadState(false);
    } catch {
      flashNotice('Failed to submit order to backend.');
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handleRunAiAnalysis = async () => {
    setAnalyzingAi(true);
    setAiError(null);
    try {
      const resp = await apiFetch('/api/mt5/ai-analysis', { method: 'POST' });
      const json = await resp.json();
      if (!resp.ok || !json?.success) {
        setAiError(json?.error || `AI analysis failed (HTTP ${resp.status}).`);
        return;
      }
      setData((prev) => (prev ? { ...prev, aiCommentary: json.commentary } : prev));
      flashNotice('AI commentary updated (read-only).');
      loadState(false);
    } catch {
      setAiError('Unable to reach server AI analysis route.');
    } finally {
      setAnalyzingAi(false);
    }
  };

  const handleTestMetaApiCloud = async () => {
    setTestingCloud(true);
    setCloudTestResult(null);
    try {
      const resp = await apiFetch('/api/mt5/metaapi/test', { method: 'POST' });
      const json = await resp.json();
      if (!resp.ok || !json?.success) {
        const msg = json?.error || `Cloud connection test failed (HTTP ${resp.status}).`;
        setCloudTestResult({ ok: false, message: msg });
        flashNotice(msg);
        return;
      }
      setCloudTestResult({ ok: true, message: json.message || 'Cloud MT5 connected.' });
      flashNotice('MetaApi Cloud connected — trades execute straight to your MT5 phone app!');
      loadState(false);
    } catch {
      const msg = 'Unable to reach backend MetaApi test endpoint.';
      setCloudTestResult({ ok: false, message: msg });
      flashNotice(msg);
    } finally {
      setTestingCloud(false);
    }
  };

  const handleSaveRisk = async (patch?: Partial<Mt5RiskState>) => {
    setSavingRisk(true);
    try {
      const payload = patch ?? riskDraft;
      const resp = await apiFetch('/api/mt5/risk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await resp.json();
      if (!resp.ok || !json?.success) {
        flashNotice(json?.error || 'Could not save risk rules.');
        return;
      }
      setRiskDraft(json.risk);
      flashNotice('Risk settings saved on server.');
      loadState(false);
    } catch {
      flashNotice('Failed to update risk rules.');
    } finally {
      setSavingRisk(false);
    }
  };

  const handleExportCsv = () => {
    const rows = data?.auditLog || [];
    const header = ['Timestamp', 'Category', 'Symbol', 'Action', 'BlockedBy', 'Summary', 'Details'];
    const lines = [
      header.map(csvCell).join(','),
      ...rows.map((r) =>
        [r.timestamp, r.category, r.symbol || '', r.action || '', r.blockedBy || '', r.summary, r.details || '']
          .map(csvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mt5-terminal-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const bridgeLabel =
    data?.bridge.activeBridge === 'python_mt5'
      ? 'Python MT5 Bridge Live'
      : data?.bridge.activeBridge === 'mt5_ea'
      ? 'Desktop MT5 EA Live'
      : data?.bridge.activeBridge === 'metaapi'
      ? 'MetaApi Cloud Connected'
      : 'Standby (Connect Bridge)';

  const bridgeColor = data?.bridge.connected
    ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'
    : 'text-amber-300 border-amber-500/40 bg-amber-500/10';

  const lossPctUsed = useMemo(() => {
    if (!data?.account.dailyLossLimitDollars || data.account.dailyLossLimitDollars <= 0) return 0;
    const lossOnly = Math.max(0, -data.account.dailyNetPnl);
    return Math.min(100, Math.round((lossOnly / data.account.dailyLossLimitDollars) * 100));
  }, [data]);

  const filteredAudit = useMemo(() => {
    const entries = data?.auditLog || [];
    if (auditFilter === 'ALL') return entries;
    return entries.filter((e) => e.category === auditFilter);
  }, [data, auditFilter]);

  const envSetupSnippet = `setx MT5_BRIDGE_URL "${serverOrigin}"\nsetx EA_BRIDGE_SECRET "YOUR_SERVER_SECRET"\nsetx MT5_SYMBOL "${data?.risk.symbol || 'XAUUSD'}"\npip install -r requirements.txt\npython mt5_python_bridge.py`;

  if (loading && !data) {
    return (
      <div className="min-h-[340px] flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-xs font-mono text-slate-400">
          <RefreshCw className="w-4 h-4 animate-spin text-[#0df2c9]" />
          <span>Connecting to MT5 Terminal backend...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-10">
      {/* Header Bar */}
      <div className="rounded-2xl bg-[#0b1220] border border-[#172642] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <Terminal className="w-5 h-5 text-[#0df2c9]" />
            <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight">MT5 Terminal</h1>
            <span className={`px-2 py-0.5 rounded border text-[11px] font-mono ${bridgeColor}`}>
              {bridgeLabel}
              {data?.bridge.lastContactSecondsAgo != null ? ` · ${data.bridge.lastContactSecondsAgo}s` : ''}
            </span>
            {data?.account.tradeMode && data.account.tradeMode !== 'UNKNOWN' && (
              <span
                className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold ${
                  data.account.tradeMode === 'DEMO'
                    ? 'text-cyan-300 border-cyan-500/40 bg-cyan-500/10'
                    : 'text-rose-300 border-rose-500/40 bg-rose-500/10'
                }`}
              >
                {data.account.tradeMode}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 font-mono">
            Browser &rarr; Backend &rarr; MT5 Bridge (Python / EA / MetaApi) &rarr; Broker &middot; Secrets stay strictly on server
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('gold-scalper')}
            className="px-3 py-2 rounded-lg bg-[#080f1d] hover:bg-[#101c32] border border-[#1b2c48] text-xs font-medium text-slate-300 cursor-pointer"
          >
            Open Gold Scalper Bot
          </button>
          <button
            type="button"
            onClick={() => loadState(true)}
            disabled={refreshing}
            className="px-3 py-2 rounded-lg bg-[#080f1d] hover:bg-[#101c32] border border-[#1b2c48] text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {data?.risk.killSwitchActive ? (
            <button
              type="button"
              onClick={() => handleToggleKillSwitch(false)}
              className="px-3.5 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/60 text-emerald-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              Disarm Kill Switch
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleToggleKillSwitch(true, false)}
              className="px-3.5 py-2 rounded-lg bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/60 text-rose-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <OctagonX className="w-4 h-4" />
              Kill Switch
            </button>
          )}
        </div>
      </div>

      {/* Banners */}
      {data?.risk.killSwitchActive && (
        <div className="rounded-xl bg-rose-950/50 border border-rose-500/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-200">
          <div className="flex items-center gap-2 font-medium">
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              Emergency Kill Switch is ON. All new entries and auto-queued orders are locked.
              {data.risk.killSwitchReason ? ` (${data.risk.killSwitchReason})` : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleToggleKillSwitch(true, true)}
            className="px-3 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
          >
            Queue Close All
          </button>
        </div>
      )}

      {needsSignIn && (
        <div className="rounded-xl bg-amber-950/35 border border-amber-500/50 px-4 py-3 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2 max-w-2xl">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
            <span>
              <strong>Sign in with Google or Email</strong> to connect live MT5 orders, risk rules, and AI commentary (Guest / local vault mode cannot call protected backend trading routes). You can still download or copy <code className="font-mono text-amber-200">NjiaFedha_MT5_Bridge.mq5</code> under <strong>Bridge Setup</strong> right now.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setAuthMode('login');
              setIsAuthModalOpen(true);
            }}
            className="px-3.5 py-2 rounded-lg bg-[#0df2c9] hover:bg-[#0bd8b3] text-[#04101f] text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            Sign In Now
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-rose-950/40 border border-rose-500/40 px-4 py-2.5 text-xs text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="rounded-xl bg-teal-950/40 border border-teal-500/40 px-4 py-2.5 text-xs text-[#0df2c9]">
          {notice}
        </div>
      )}

      {/* Top Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-[#0b1220] border border-[#172642] p-3.5">
          <div className="text-[11px] font-mono uppercase text-slate-400">Account Equity</div>
          <div className="text-lg sm:text-xl font-bold font-mono text-white mt-1">
            ${(data?.account.equity ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] font-mono text-slate-400 mt-0.5 truncate">
            Bal ${(data?.account.balance ?? 0).toFixed(2)}
            {data?.account.login ? ` · #${data.account.login}` : ' · Unlinked'}
          </div>
        </div>

        <div className="rounded-xl bg-[#0b1220] border border-[#172642] p-3.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase text-slate-400">
            <span>Daily P/L vs Limit</span>
            <span className={data?.account.dailyLossLocked ? 'text-rose-400' : 'text-slate-300'}>
              {lossPctUsed}%
            </span>
          </div>
          <div
            className={`text-lg sm:text-xl font-bold font-mono mt-1 ${
              (data?.account.dailyNetPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {(data?.account.dailyNetPnl ?? 0) >= 0 ? '+' : ''}${(data?.account.dailyNetPnl ?? 0).toFixed(2)}
          </div>
          <div className="mt-1.5 h-1.5 rounded-full bg-[#132038] overflow-hidden">
            <div
              className={`h-full transition-all ${lossPctUsed >= 85 ? 'bg-rose-500' : lossPctUsed >= 50 ? 'bg-amber-400' : 'bg-[#0df2c9]'}`}
              style={{ width: `${lossPctUsed}%` }}
            />
          </div>
          <div className="text-[10px] font-mono text-slate-400 mt-1">
            Cap -${(data?.account.dailyLossLimitDollars ?? 0).toFixed(2)} ({data?.risk.dailyLossLimitPercent ?? 3}%)
          </div>
        </div>

        <div className="rounded-xl bg-[#0b1220] border border-[#172642] p-3.5">
          <div className="text-[11px] font-mono uppercase text-slate-400">{data?.risk.symbol || 'XAUUSD'} Quote</div>
          <div className="text-lg sm:text-xl font-bold font-mono text-white mt-1">
            {(data?.account.bid ?? 0) > 0 ? data!.account.bid.toFixed(2) : '—'}
          </div>
          <div className="text-[11px] font-mono text-slate-400 mt-0.5">
            Ask {(data?.account.ask ?? 0) > 0 ? data!.account.ask.toFixed(2) : '—'} · Sprd {data?.account.spreadPoints ?? 0} pts
          </div>
        </div>

        <div className="rounded-xl bg-[#0b1220] border border-[#172642] p-3.5">
          <div className="text-[11px] font-mono uppercase text-slate-400">Rule Engine Signal</div>
          <div
            className={`text-lg sm:text-xl font-bold font-mono mt-1 ${
              data?.signal.signal === 'BUY'
                ? 'text-emerald-400'
                : data?.signal.signal === 'SELL'
                ? 'text-rose-400'
                : 'text-slate-300'
            }`}
          >
            {data?.signal.signal === 'NONE' ? 'WAIT' : data?.signal.signal || 'WAIT'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 truncate" title={data?.signal.reason}>
            {data?.signal.blockedBy ? `${data.signal.blockedBy}` : data?.signal.reason || 'Rule-based only'}
          </div>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#172642] pb-2">
        {(
          [
            { id: 'terminal', label: 'Terminal & Chart', icon: Activity },
            { id: 'risk', label: 'Risk & Kill Switch', icon: ShieldAlert },
            { id: 'bridge', label: 'Bridge Setup (Python / EA / MetaApi)', icon: FileCode2 },
            { id: 'audit', label: `Audit Log (${data?.auditLog.length ?? 0})`, icon: ScrollText },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#10243a] text-[#0df2c9] border border-teal-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent hover:bg-[#0d1626]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: TERMINAL & CHART */}
      {tab === 'terminal' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-8 space-y-3">
              <Mt5CandleChart
                candles={data?.candles || []}
                positions={data?.positions || []}
                symbol={data?.risk.symbol || 'XAUUSD'}
                timeframe={data?.risk.timeframe || 'M5'}
                sourceLabel={
                  data?.candleSource === 'MT5_BRIDGE'
                    ? 'Source: Live MT5 Bridge Candles'
                    : data?.candleSource === 'SERVER_FEED'
                    ? 'Source: Live Market Preview (bridge offline)'
                    : 'No candles received yet'
                }
                height={390}
              />

              {/* Rule-based indicator bar */}
              {data?.indicators && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-mono">
                  <div className="rounded-xl bg-[#0b1220] border border-[#172642] p-2.5">
                    <div className="text-[10px] text-slate-400">EMA 8 / 21</div>
                    <div className="text-white font-semibold mt-0.5">
                      {data.indicators.fastEmaNow.toFixed(1)} / {data.indicators.slowEmaNow.toFixed(1)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#0b1220] border border-[#172642] p-2.5">
                    <div className="text-[10px] text-slate-400">RSI (14)</div>
                    <div className="text-white font-semibold mt-0.5">{data.indicators.rsiNow.toFixed(1)}</div>
                  </div>
                  <div className="rounded-xl bg-[#0b1220] border border-[#172642] p-2.5">
                    <div className="text-[10px] text-slate-400">ATR (14)</div>
                    <div className="text-white font-semibold mt-0.5">${data.indicators.atrNow.toFixed(2)}</div>
                  </div>
                  <div className="rounded-xl bg-[#0b1220] border border-[#172642] p-2.5">
                    <div className="text-[10px] text-slate-400">ADX (14)</div>
                    <div
                      className={`font-semibold mt-0.5 ${
                        data.indicators.adxNow >= (data.risk.minAdxTrend || 18) ? 'text-emerald-400' : 'text-amber-300'
                      }`}
                    >
                      {data.indicators.adxNow.toFixed(1)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#0b1220] border border-[#172642] p-2.5">
                    <div className="text-[10px] text-slate-400">Alignment</div>
                    <div
                      className={`font-semibold mt-0.5 ${
                        data.indicators.alignment === 'BULLISH' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {data.indicators.alignment}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Right Rail: Order Ticket + AI Commentary */}
            <div className="xl:col-span-4 space-y-4">
              {/* Order Ticket */}
              <div className="rounded-2xl bg-[#0b1220] border border-[#172642] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-white">Order Ticket</h2>
                  <span className="text-[11px] font-mono text-slate-400">
                    Open {data?.positions.length ?? 0}/{data?.risk.maxOpenPositions ?? 2}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-mono text-slate-400 mb-1">Lots</label>
                    <input
                      type="number"
                      min={0.01}
                      max={10}
                      step={0.01}
                      value={orderLots}
                      onChange={(e) => setOrderLots(Math.max(0.01, Number(e.target.value) || 0.01))}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#060c18] border border-[#1b2c48] text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-slate-400 mb-1">SL (opt)</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="Auto/0"
                      value={orderSl}
                      onChange={(e) => setOrderSl(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#060c18] border border-[#1b2c48] text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono text-slate-400 mb-1">TP (opt)</label>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="Auto/0"
                      value={orderTp}
                      onChange={(e) => setOrderTp(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#060c18] border border-[#1b2c48] text-xs font-mono text-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={submittingOrder || Boolean(data?.risk.killSwitchActive) || Boolean(data?.account.dailyLossLocked)}
                    onClick={() => handlePlaceOrder('SELL')}
                    className="py-2.5 px-3 rounded-lg bg-rose-950/60 hover:bg-rose-900/60 border border-rose-500/60 text-left transition-colors cursor-pointer disabled:opacity-40"
                  >
                    <div className="text-[10px] font-bold text-rose-300">SELL · BID</div>
                    <div className="text-sm font-bold font-mono text-white">
                      {(data?.account.bid ?? 0) > 0 ? data!.account.bid.toFixed(2) : 'Market'}
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={submittingOrder || Boolean(data?.risk.killSwitchActive) || Boolean(data?.account.dailyLossLocked)}
                    onClick={() => handlePlaceOrder('BUY')}
                    className="py-2.5 px-3 rounded-lg bg-emerald-950/60 hover:bg-emerald-900/60 border border-emerald-500/60 text-left transition-colors cursor-pointer disabled:opacity-40"
                  >
                    <div className="text-[10px] font-bold text-emerald-300">BUY · ASK</div>
                    <div className="text-sm font-bold font-mono text-white">
                      {(data?.account.ask ?? 0) > 0 ? data!.account.ask.toFixed(2) : 'Market'}
                    </div>
                  </button>
                </div>

                <p className="text-[11px] text-slate-400">
                  Orders queue on the backend for your connected MT5 EA (or Python bridge) to execute under risk rules ({data?.risk.riskPercent ?? 0.5}%/trade).
                </p>

                {data?.lastExecutionResult && (
                  <div
                    className={`rounded-lg border px-2.5 py-2 text-[11px] font-mono ${
                      data.lastExecutionResult.status === 'OK'
                        ? 'bg-emerald-950/35 border-emerald-500/40 text-emerald-300'
                        : 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                    }`}
                  >
                    <div className="font-bold">
                      Last MT5 Reply ({data.lastExecutionResult.action} {data.lastExecutionResult.status})
                    </div>
                    <div className="mt-0.5 text-[10px] opacity-90">{data.lastExecutionResult.message}</div>
                  </div>
                )}
              </div>

              {/* AI Commentary Card (STRICTLY READ-ONLY) */}
              <div className="rounded-2xl bg-[#0b1220] border border-[#172642] p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-[#0df2c9]" />
                      <h2 className="text-sm font-bold text-white">AI Market Commentary</h2>
                    </div>
                    <p className="text-[10px] font-mono text-amber-300 mt-0.5">
                      Read-only context — never triggers trades
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleRunAiAnalysis}
                    disabled={analyzingAi}
                    className="px-2.5 py-1.5 rounded-lg bg-[#10243a] hover:bg-[#163452] border border-teal-500/40 text-[#0df2c9] text-[11px] font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {analyzingAi ? 'Analyzing...' : 'Analyze'}
                  </button>
                </div>

                {aiError && (
                  <div className="rounded-lg bg-rose-950/40 border border-rose-500/40 p-2.5 text-[11px] text-rose-300">
                    {aiError}
                  </div>
                )}

                {data?.aiCommentary ? (
                  <div className="space-y-2.5 text-xs">
                    <div className="flex items-center justify-between border-b border-[#142036] pb-2">
                      <span className="text-slate-400">Trend</span>
                      <span className="font-semibold text-white">{data.aiCommentary.trend}</span>
                    </div>
                    <p className="text-slate-300 leading-relaxed">{data.aiCommentary.summary}</p>
                    <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                      <div className="rounded-lg bg-[#060c18] border border-[#142036] p-2">
                        <div className="text-emerald-400 font-semibold mb-1">Support</div>
                        {data.aiCommentary.keyLevels.support.map((lvl, i) => (
                          <div key={i} className="text-slate-300">{lvl}</div>
                        ))}
                      </div>
                      <div className="rounded-lg bg-[#060c18] border border-[#142036] p-2">
                        <div className="text-rose-400 font-semibold mb-1">Resistance</div>
                        {data.aiCommentary.keyLevels.resistance.map((lvl, i) => (
                          <div key={i} className="text-slate-300">{lvl}</div>
                        ))}
                      </div>
                    </div>
                    {data.aiCommentary.riskNotes.length > 0 && (
                      <div className="space-y-1 text-[11px] text-slate-400">
                        <div className="font-semibold text-amber-300">Risk Notes</div>
                        <ul className="list-disc pl-4 space-y-0.5">
                          {data.aiCommentary.riskNotes.map((n, i) => (
                            <li key={i}>{n}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div className="text-[10px] text-slate-500 font-mono">
                      Updated {new Date(data.aiCommentary.generatedAt).toLocaleTimeString()} · AI can be wrong.
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">
                    Click <strong className="text-slate-200">Analyze</strong> to send recent candle and indicator summaries to the server model for trend, key levels, and risk notes.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Open Positions & Pending Order Queue */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 rounded-2xl bg-[#0b1220] border border-[#172642] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#142036] flex items-center justify-between">
                <h2 className="text-sm font-bold text-white">Open MT5 Positions ({data?.positions.length ?? 0})</h2>
                {(data?.positions.length ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => handlePlaceOrder('CLOSE_ALL')}
                    className="px-2.5 py-1 rounded bg-rose-950/60 hover:bg-rose-900/60 border border-rose-500/40 text-rose-300 text-[11px] font-semibold cursor-pointer"
                  >
                    Close All
                  </button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-[#060c18] text-slate-400 text-[10px] uppercase">
                    <tr>
                      <th className="px-3 py-2">Ticket</th>
                      <th className="px-3 py-2">Symbol</th>
                      <th className="px-3 py-2">Side</th>
                      <th className="px-3 py-2">Lots</th>
                      <th className="px-3 py-2">Open</th>
                      <th className="px-3 py-2">SL / TP</th>
                      <th className="px-3 py-2 text-right">P/L</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#142036]">
                    {(data?.positions || []).length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-slate-400 font-sans text-xs">
                          No open MT5 positions synced yet.
                        </td>
                      </tr>
                    ) : (
                      data!.positions.map((pos) => (
                        <tr key={pos.ticket} className="hover:bg-[#0f182a]">
                          <td className="px-3 py-2.5 text-slate-300">#{pos.ticket}</td>
                          <td className="px-3 py-2.5 text-white font-semibold">{pos.symbol}</td>
                          <td className={`px-3 py-2.5 font-bold ${pos.type === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {pos.type}
                          </td>
                          <td className="px-3 py-2.5 text-slate-200">{pos.volume.toFixed(2)}</td>
                          <td className="px-3 py-2.5 text-slate-200">{pos.openPrice.toFixed(2)}</td>
                          <td className="px-3 py-2.5 text-slate-400">
                            {pos.sl > 0 ? pos.sl.toFixed(2) : '-'} / {pos.tp > 0 ? pos.tp.toFixed(2) : '-'}
                          </td>
                          <td className={`px-3 py-2.5 text-right font-bold ${pos.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {pos.profit >= 0 ? '+' : ''}${pos.profit.toFixed(2)}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handlePlaceOrder('CLOSE', pos.ticket)}
                              className="px-2 py-1 rounded bg-[#152238] hover:bg-rose-900/50 text-slate-200 text-[10px] cursor-pointer"
                            >
                              Close
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl bg-[#0b1220] border border-[#172642] p-4 space-y-2.5">
              <h2 className="text-sm font-bold text-white">Queued Bridge Orders ({data?.queuedOrders.length ?? 0})</h2>
              {(data?.queuedOrders || []).length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">Queue empty. Orders wait here until your bridge polls.</p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {data!.queuedOrders.map((ord) => (
                    <div key={ord.id} className="rounded-lg bg-[#060c18] border border-[#142036] p-2.5 text-xs font-mono">
                      <div className="flex items-center justify-between">
                        <span className={ord.action === 'BUY' ? 'text-emerald-400 font-bold' : ord.action === 'SELL' ? 'text-rose-400 font-bold' : 'text-amber-300 font-bold'}>
                          {ord.action} {ord.symbol}
                        </span>
                        <span className="text-slate-400">{ord.volume > 0 ? `${ord.volume.toFixed(2)} lots` : ''}</span>
                      </div>
                      <div className="text-[10px] text-slate-500 mt-1">
                        {ord.id} · {new Date(ord.timestamp).toLocaleTimeString()}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: RISK & KILL SWITCH */}
      {tab === 'risk' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 rounded-2xl bg-[#0b1220] border border-[#172642] p-5 space-y-4">
            <h2 className="text-base font-bold text-white">Rule-Based Risk Limits &amp; Symbol Mapping</h2>
            <div className="space-y-2">
              <label className="block text-xs text-slate-400">Broker Gold Symbol (check MT5 Market Watch)</label>
              <div className="flex flex-wrap items-center gap-2">
                {SYMBOL_PRESETS.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => setRiskDraft((prev) => ({ ...prev, symbol: sym }))}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono border cursor-pointer ${
                      (riskDraft.symbol ?? data?.risk.symbol) === sym
                        ? 'bg-[#10243a] border-teal-500/50 text-[#0df2c9]'
                        : 'bg-[#060c18] border-[#1b2c48] text-slate-300'
                    }`}
                  >
                    {sym}
                  </button>
                ))}
                <input
                  type="text"
                  placeholder="Custom symbol"
                  value={customSymbol}
                  onChange={(e) => setCustomSymbol(e.target.value.toUpperCase())}
                  onBlur={() => {
                    if (customSymbol.trim()) setRiskDraft((prev) => ({ ...prev, symbol: customSymbol.trim() }));
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-[#060c18] border border-[#1b2c48] text-xs font-mono text-white w-32"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-400">Risk per trade (%)</span>
                <input
                  type="number"
                  step={0.1}
                  min={0.1}
                  max={5}
                  value={riskDraft.riskPercent ?? data?.risk.riskPercent ?? 0.5}
                  onChange={(e) => setRiskDraft((p) => ({ ...p, riskPercent: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#060c18] border border-[#1b2c48] font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Daily loss limit (%)</span>
                <input
                  type="number"
                  step={0.5}
                  min={0.5}
                  max={15}
                  value={riskDraft.dailyLossLimitPercent ?? data?.risk.dailyLossLimitPercent ?? 3}
                  onChange={(e) => setRiskDraft((p) => ({ ...p, dailyLossLimitPercent: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#060c18] border border-[#1b2c48] font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Default lot size</span>
                <input
                  type="number"
                  step={0.01}
                  min={0.01}
                  max={10}
                  value={riskDraft.defaultLotSize ?? data?.risk.defaultLotSize ?? 0.01}
                  onChange={(e) => setRiskDraft((p) => ({ ...p, defaultLotSize: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#060c18] border border-[#1b2c48] font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Max open positions</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={riskDraft.maxOpenPositions ?? data?.risk.maxOpenPositions ?? 2}
                  onChange={(e) => setRiskDraft((p) => ({ ...p, maxOpenPositions: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#060c18] border border-[#1b2c48] font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Max spread (pts)</span>
                <input
                  type="number"
                  min={5}
                  max={200}
                  value={riskDraft.maxSpreadPoints ?? data?.risk.maxSpreadPoints ?? 45}
                  onChange={(e) => setRiskDraft((p) => ({ ...p, maxSpreadPoints: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#060c18] border border-[#1b2c48] font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400">Min ADX trend</span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={riskDraft.minAdxTrend ?? data?.risk.minAdxTrend ?? 18}
                  onChange={(e) => setRiskDraft((p) => ({ ...p, minAdxTrend: Number(e.target.value) }))}
                  className="w-full px-3 py-2 rounded-lg bg-[#060c18] border border-[#1b2c48] font-mono text-white"
                />
              </label>
            </div>

            <div className="flex items-center justify-between rounded-xl bg-[#060c18] border border-[#142036] p-3">
              <div>
                <div className="text-xs font-semibold text-white">Auto-queue orders on rule-based signal</div>
                <div className="text-[11px] text-slate-400">Off by default. Never uses AI commentary as a trigger.</div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setRiskDraft((p) => ({
                    ...p,
                    autoQueueOnSignal: !(p.autoQueueOnSignal ?? data?.risk.autoQueueOnSignal),
                  }))
                }
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                  (riskDraft.autoQueueOnSignal ?? data?.risk.autoQueueOnSignal)
                    ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                    : 'bg-[#0b1220] border-[#1b2c48] text-slate-300'
                }`}
              >
                {(riskDraft.autoQueueOnSignal ?? data?.risk.autoQueueOnSignal) ? 'ON' : 'OFF'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => handleSaveRisk()}
              disabled={savingRisk}
              className="px-4 py-2 rounded-lg bg-[#0df2c9] hover:bg-[#0bd8b3] text-[#04101f] text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {savingRisk ? 'Saving...' : 'Save Risk Rules'}
            </button>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-2xl bg-[#0b1220] border border-rose-500/30 p-5 space-y-3">
              <div className="flex items-center gap-2 text-rose-300">
                <OctagonX className="w-5 h-5" />
                <h2 className="text-base font-bold">Emergency Kill Switch</h2>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Immediately halts auto-queuing, clears pending orders, and blocks all new manual entries on the backend until explicitly disarmed.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleToggleKillSwitch(true, false)}
                  className="px-3.5 py-2 rounded-lg bg-rose-600/25 hover:bg-rose-600/40 border border-rose-500/60 text-rose-200 text-xs font-bold cursor-pointer"
                >
                  Lock New Orders
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleKillSwitch(true, true)}
                  className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                >
                  Lock &amp; Close All
                </button>
                {data?.risk.killSwitchActive && (
                  <button
                    type="button"
                    onClick={() => handleToggleKillSwitch(false)}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600/20 border border-emerald-500/50 text-emerald-300 text-xs font-bold cursor-pointer"
                  >
                    Disarm
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-[#0b1220] border border-[#172642] p-5 space-y-3">
              <div className="flex items-center gap-2 text-[#0df2c9]">
                <ListChecks className="w-4 h-4" />
                <h3 className="text-sm font-bold text-white">Before Any Real Money</h3>
              </div>
              <ul className="space-y-2 text-xs text-slate-300 list-disc pl-4">
                <li>Run on an MT5 demo account for several weeks first.</li>
                <li>Compare every entry and exit in the Audit Log against your demo account history (spreads and slippage on gold can erase a thin edge).</li>
                <li>Keep broker passwords and API keys strictly in environment variables — never in the website code.</li>
                <li>Treat AI commentary as context only; it can be confidently wrong.</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: BRIDGE SETUP */}
      {tab === 'bridge' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(
              [
                {
                  id: 'metaapi',
                  title: 'MetaApi Cloud (MT5 Phone)',
                  badge: 'PHONE · NO PC',
                  desc: 'Executes directly on JustMarkets cloud MT5 so trades open & close straight on your MT5 phone app with no PC needed.',
                },
                {
                  id: 'ea',
                  title: 'Built-In MT5 EA Bridge',
                  badge: 'FREE · PC / VPS',
                  desc: 'Runs in desktop MT5 (or VPS). Every trade it executes also appears instantly in your MT5 phone app.',
                },
                {
                  id: 'python',
                  title: 'Python MetaTrader5 Script',
                  badge: 'FREE · WINDOWS',
                  desc: 'Optional Windows script using MetaTrader5 pip package.',
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setBridgeMode(opt.id)}
                className={`text-left rounded-2xl p-4 border transition-colors cursor-pointer ${
                  bridgeMode === opt.id
                    ? 'bg-[#0e1f33] border-teal-500/50 text-white'
                    : 'bg-[#0b1220] border-[#172642] text-slate-300 hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-bold">{opt.title}</div>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold shrink-0 ${
                      opt.id === 'metaapi'
                        ? 'bg-cyan-500/20 text-[#0df2c9]'
                        : opt.id === 'ea'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-700/50 text-slate-300'
                    }`}
                  >
                    {opt.badge}
                  </span>
                </div>
                <div className="text-xs text-slate-400 mt-1">{opt.desc}</div>
              </button>
            ))}
          </div>

          {!data?.bridge.eaSecretConfigured && bridgeMode !== 'metaapi' && (
            <div className="rounded-xl bg-amber-950/35 border border-amber-500/40 px-4 py-3 text-xs text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
              <span>
                Step 1: Set <code className="font-mono text-amber-100">EA_BRIDGE_SECRET</code> in <strong>Settings &gt; Secrets</strong> so your JustMarkets MT5 EA can authenticate securely with this website.
              </span>
            </div>
          )}

          {bridgeMode === 'ea' && (
            <div className="space-y-4">
              {/* Live 3-Step Connection Checklist & Safe Round-Trip Test */}
              <div className="rounded-2xl bg-[#0b1220] border border-[#172642] p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="rounded-xl bg-[#060c18] border border-[#142036] p-3">
                  <div className="text-[10px] font-mono uppercase text-slate-400">1. Server Auth Secret</div>
                  <div className={`text-xs font-bold mt-1 ${data?.bridge.eaSecretConfigured ? 'text-emerald-400' : 'text-amber-300'}`}>
                    {data?.bridge.eaSecretConfigured ? 'Ready (EA_BRIDGE_SECRET set)' : 'Action Needed: Add Secret'}
                  </div>
                </div>
                <div className="rounded-xl bg-[#060c18] border border-[#142036] p-3">
                  <div className="text-[10px] font-mono uppercase text-slate-400">2. MT5 EA Heartbeat</div>
                  <div className={`text-xs font-bold mt-1 ${data?.bridge.connected ? 'text-emerald-400' : 'text-slate-300'}`}>
                    {data?.bridge.connected
                      ? `Live · ${data.account.server || 'MT5 Connected'}${data.account.login ? ` (#${data.account.login})` : ''}`
                      : 'Waiting for EA heartbeat...'}
                  </div>
                </div>
                <div className="rounded-xl bg-[#060c18] border border-[#142036] p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] font-mono uppercase text-slate-400">3. Round-Trip Test</div>
                    <div className={`text-xs font-bold mt-1 truncate ${data?.lastPingAck ? 'text-emerald-400' : 'text-slate-300'}`}>
                      {data?.lastPingAck
                        ? `Verified${data.lastPingAck.roundTripMs !== null ? ` (${(data.lastPingAck.roundTripMs / 1000).toFixed(1)}s)` : ''}`
                        : 'Zero-risk check'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={sendingPing}
                    onClick={handleTestPing}
                    className="px-2.5 py-1.5 rounded-lg bg-[#10243a] hover:bg-[#163452] border border-teal-500/40 text-[#0df2c9] text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {sendingPing ? 'Sending...' : 'Test Ping'}
                  </button>
                </div>
              </div>

              {/* Broker Preset Customizer + One-Click Download / Copy */}
              <div className="rounded-2xl bg-[#0b1220] border border-[#172642] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-white">Free Built-In MT5 EA Generator (JustMarkets &amp; Any MT5)</h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Pick your broker gold symbol, download the pre-configured EA, compile once in MT5 (F7), and trade straight from this website — zero fees, zero Python needed.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleCopyEaCode}
                      className="px-3 py-2 rounded-lg bg-[#080f1d] hover:bg-[#121f36] border border-[#1b2c48] text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedKey === 'ea-code' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'ea-code' ? 'Copied EA Code' : 'Copy EA Code'}
                    </button>
                    <button
                      type="button"
                      disabled={downloadingFile === 'NjiaFedha_MT5_Bridge.mq5'}
                      onClick={() => handleDownloadBridgeFile('NjiaFedha_MT5_Bridge.mq5')}
                      className="px-3.5 py-2 rounded-lg bg-[#0df2c9] hover:bg-[#0bd8b3] text-[#04101f] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download .mq5 EA
                    </button>
                  </div>
                </div>

                {/* Preset row */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
                  <div className="lg:col-span-6 space-y-1.5">
                    <label className="text-slate-400 block">Broker Gold Symbol (check MT5 Market Watch)</label>
                    <div className="flex flex-wrap gap-1.5">
                      {BROKER_EA_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setEaSymbol(preset.symbol)}
                          className={`px-2.5 py-1.5 rounded-lg font-mono text-[11px] border cursor-pointer ${
                            eaSymbol === preset.symbol
                              ? 'bg-[#10243a] border-teal-500/50 text-[#0df2c9]'
                              : 'bg-[#060c18] border-[#1b2c48] text-slate-300'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="lg:col-span-2 space-y-1.5">
                    <span className="text-slate-400 block">Custom Symbol</span>
                    <input
                      type="text"
                      value={eaSymbol}
                      onChange={(e) => setEaSymbol(e.target.value.toUpperCase().replace(/[^A-Z0-9._-]/g, ''))}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#060c18] border border-[#1b2c48] font-mono text-white"
                    />
                  </label>
                  <label className="lg:col-span-2 space-y-1.5">
                    <span className="text-slate-400 block">Poll Speed</span>
                    <select
                      value={eaSyncSec}
                      onChange={(e) => setEaSyncSec(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#060c18] border border-[#1b2c48] font-mono text-white"
                    >
                      <option value={3}>Every 3s</option>
                      <option value={5}>Every 5s</option>
                      <option value={10}>Every 10s</option>
                    </select>
                  </label>
                  <label className="lg:col-span-2 space-y-1.5">
                    <span className="text-slate-400 block">Candle TF</span>
                    <select
                      value={eaTimeframe}
                      onChange={(e) => setEaTimeframe(e.target.value as 'M1' | 'M5' | 'M15')}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#060c18] border border-[#1b2c48] font-mono text-white"
                    >
                      <option value="M1">M1</option>
                      <option value="M5">M5</option>
                      <option value="M15">M15</option>
                    </select>
                  </label>
                </div>

                {/* Copyable URL for MT5 WebRequest allowlist */}
                <div className="space-y-1">
                  <div className="text-[11px] text-slate-400">
                    Paste this exact URL in MT5: <strong>Tools &rarr; Options &rarr; Expert Advisors &rarr; Allow WebRequest for listed URL</strong>
                  </div>
                  <div className="rounded-xl bg-[#060c18] border border-[#142036] p-3 flex items-center justify-between gap-2">
                    <code className="text-xs font-mono text-[#0df2c9] truncate">{serverOrigin}</code>
                    <button
                      type="button"
                      onClick={() => handleCopy('ea-url', serverOrigin)}
                      className="px-2.5 py-1 rounded bg-[#102036] text-[11px] font-mono text-slate-200 flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'ea-url' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'ea-url' ? 'Copied' : 'Copy URL'}
                    </button>
                  </div>
                </div>

                <ol className="list-decimal pl-5 text-xs text-slate-300 space-y-1.5">
                  <li>Log in to your <strong>JustMarkets Demo</strong> account in MetaTrader 5 and turn <strong>Algo Trading</strong> green.</li>
                  <li>Add the URL above under <strong>Tools &rarr; Options &rarr; Expert Advisors &rarr; Allow WebRequest for listed URL</strong>.</li>
                  <li>In MT5: <strong>File &rarr; Open Data Folder &rarr; MQL5 &rarr; Experts</strong>, drop <code className="font-mono text-slate-100">NjiaFedha_MT5_Bridge.mq5</code> in (or paste the code below into a new EA in MetaEditor <strong>F4</strong>), and press <strong>F7</strong> to compile.</li>
                  <li>Drag <strong>NjiaFedha_MT5_Bridge</strong> onto your <code className="font-mono text-[#0df2c9]">{eaSymbol}</code> chart, enter your <code className="font-mono">EA_BRIDGE_SECRET</code> in the <strong>BridgeSecret</strong> field, click OK, then click <strong>Test Ping</strong> above.</li>
                </ol>

                {bridgeActionFeedback && (
                  <div className="rounded-lg bg-teal-950/40 border border-teal-500/40 px-3 py-2 text-xs text-[#0df2c9]">
                    {bridgeActionFeedback}
                  </div>
                )}

                {/* Always-accessible inline EA code box (works even if preview blocks downloads/clipboard) */}
                <div className="rounded-xl bg-[#060c18] border border-[#142036] overflow-hidden">
                  <div className="px-3 py-2 border-b border-[#142036] flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-mono font-semibold text-slate-300">
                      NjiaFedha_MT5_Bridge.mq5 (Ready for {eaSymbol})
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSelectAllEaCode}
                        className="px-2.5 py-1 rounded bg-[#102036] hover:bg-[#163050] text-[11px] font-mono text-[#0df2c9] cursor-pointer"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowEaCode((v) => !v)}
                        className="px-2.5 py-1 rounded bg-[#102036] hover:bg-[#163050] text-[11px] font-mono text-slate-300 cursor-pointer"
                      >
                        {showEaCode ? 'Hide Code' : 'Show Code'}
                      </button>
                    </div>
                  </div>
                  {showEaCode && (
                    <textarea
                      ref={eaCodeTextareaRef}
                      readOnly
                      value={generatedEaFile?.content || ''}
                      onFocus={(e) => e.currentTarget.select()}
                      spellCheck={false}
                      aria-label="NjiaFedha_MT5_Bridge.mq5 source code"
                      className="w-full h-64 p-3 bg-[#040811] text-[11px] font-mono text-teal-100 leading-relaxed resize-y focus:outline-none"
                    />
                  )}
                </div>

                {data?.lastExecutionResult && (
                  <div
                    className={`rounded-xl border px-3.5 py-2.5 text-xs font-mono ${
                      data.lastExecutionResult.status === 'OK'
                        ? 'bg-emerald-950/35 border-emerald-500/40 text-emerald-300'
                        : 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                    }`}
                  >
                    Last MT5 Execution ({data.lastExecutionResult.action} {data.lastExecutionResult.status}): {data.lastExecutionResult.message}
                  </div>
                )}
              </div>
            </div>
          )}

          {bridgeMode === 'python' && (
            <div className="rounded-2xl bg-[#0b1220] border border-[#172642] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-white">Python MetaTrader5 Bridge Setup (Windows)</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Posts live M5 candles to <code className="font-mono text-[#0df2c9]">/api/mt5/candles</code> and syncs positions &amp; queued orders via <code className="font-mono text-[#0df2c9]">/api/mt5/bridge/heartbeat</code>.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={downloadingFile === 'mt5_python_bridge.py'}
                    onClick={() => handleDownloadBridgeFile('mt5_python_bridge.py')}
                    className="px-3.5 py-2 rounded-lg bg-[#0df2c9] hover:bg-[#0bd8b3] text-[#04101f] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download mt5_python_bridge.py
                  </button>
                  <button
                    type="button"
                    disabled={downloadingFile === 'requirements.txt'}
                    onClick={() => handleDownloadBridgeFile('requirements.txt')}
                    className="px-3 py-2 rounded-lg bg-[#080f1d] hover:bg-[#121f36] border border-[#1b2c48] text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    requirements.txt
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-[#060c18] border border-[#142036] p-3.5 relative">
                <button
                  type="button"
                  onClick={() => handleCopy('py-env', envSetupSnippet)}
                  className="absolute right-3 top-3 px-2 py-1 rounded bg-[#102036] text-[11px] font-mono text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'py-env' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'py-env' ? 'Copied' : 'Copy'}
                </button>
                <pre className="text-xs font-mono text-teal-200 overflow-x-auto whitespace-pre-wrap pr-16">{envSetupSnippet}</pre>
              </div>
              <p className="text-xs text-slate-400">
                Keep MetaTrader 5 open, logged into your demo account, with <strong>Algo Trading</strong> enabled and your broker&apos;s gold symbol visible in Market Watch.
              </p>
            </div>
          )}

          {bridgeMode === 'metaapi' && (
            <div className="space-y-4">
              {/* Mobile MT5 reality note + Live Cloud Checklist */}
              <div className="rounded-2xl bg-[#0b1220] border border-cyan-500/30 p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 max-w-2xl">
                    <h2 className="text-base font-bold text-white flex items-center gap-2">
                      <Smartphone className="w-4 h-4 text-[#0df2c9]" />
                      MT5 Phone Execution via Cloud Bridge (No PC Needed)
                    </h2>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      MetaQuotes does not allow websites to connect directly into the MT5 mobile app (mobile MT5 has no Expert Advisors or external API). By connecting your <strong>JustMarkets Demo/Live</strong> account through <strong>MetaApi Cloud</strong>, this website&apos;s backend executes real orders on your broker server and every open/close appears <strong>immediately on your MT5 phone app</strong> — even when your laptop is off.
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded text-[11px] font-mono border shrink-0 ${
                      data?.bridge.metaApiConfigured && !data?.bridge.metaApiError
                        ? 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'
                        : data?.bridge.metaApiConfigured && data?.bridge.metaApiError
                        ? 'text-rose-300 border-rose-500/40 bg-rose-500/10'
                        : 'text-amber-300 border-amber-500/40 bg-amber-500/10'
                    }`}
                  >
                    {data?.bridge.metaApiConfigured
                      ? data.bridge.metaApiError
                        ? 'Connection Error'
                        : data.bridge.activeBridge === 'metaapi'
                        ? 'Active · Live Cloud'
                        : 'Configured'
                      : 'Action Needed: Add Secrets'}
                  </span>
                </div>

                {/* Live 3-Step Checklist */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="rounded-xl bg-[#060c18] border border-[#142036] p-3">
                    <div className="text-[10px] font-mono uppercase text-slate-400">1. Server Secrets</div>
                    <div className={`text-xs font-bold mt-1 ${data?.bridge.metaApiConfigured ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {data?.bridge.metaApiConfigured ? 'Ready (Token & Account ID set)' : 'Add METAAPI_TOKEN & ID'}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#060c18] border border-[#142036] p-3">
                    <div className="text-[10px] font-mono uppercase text-slate-400">2. Cloud MT5 Account</div>
                    <div
                      className={`text-xs font-bold mt-1 truncate ${
                        data?.bridge.activeBridge === 'metaapi' && data?.bridge.metaApiConnectionStatus === 'CONNECTED'
                          ? 'text-emerald-400'
                          : 'text-slate-300'
                      }`}
                    >
                      {data?.bridge.activeBridge === 'metaapi' && data.account.server
                        ? `${data.account.server} (#${data.account.login || '?'})${data.bridge.metaApiRegion ? ` · ${data.bridge.metaApiRegion}` : ''}`
                        : data?.bridge.metaApiConfigured
                        ? 'Click Test to verify account'
                        : 'Waiting for credentials...'}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#060c18] border border-[#142036] p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] font-mono uppercase text-slate-400">3. Zero-Risk Check</div>
                      <div
                        className={`text-xs font-bold mt-1 truncate ${
                          cloudTestResult?.ok
                            ? 'text-emerald-400'
                            : cloudTestResult && !cloudTestResult.ok
                            ? 'text-rose-300'
                            : 'text-slate-300'
                        }`}
                      >
                        {cloudTestResult
                          ? cloudTestResult.ok
                            ? 'Verified · Phone Ready'
                            : 'Check details below'
                          : 'Reads balance only'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={testingCloud || !data?.bridge.metaApiConfigured}
                      onClick={handleTestMetaApiCloud}
                      className="px-2.5 py-1.5 rounded-lg bg-[#0df2c9] hover:bg-[#0bd8b3] disabled:opacity-40 text-[#04101f] text-[11px] font-bold shrink-0 cursor-pointer"
                    >
                      {testingCloud ? 'Testing...' : 'Test Cloud'}
                    </button>
                  </div>
                </div>

                {(cloudTestResult || data?.bridge.metaApiError) && (
                  <div
                    className={`rounded-xl px-3.5 py-2.5 text-xs border ${
                      cloudTestResult?.ok
                        ? 'bg-emerald-950/35 border-emerald-500/40 text-emerald-200'
                        : 'bg-rose-950/35 border-rose-500/40 text-rose-200'
                    }`}
                  >
                    {cloudTestResult?.message || data?.bridge.metaApiError}
                  </div>
                )}

                <ol className="list-decimal pl-5 text-xs text-slate-300 space-y-1.5">
                  <li>Create an account at <strong>app.metaapi.cloud</strong> (check their current pricing/trial and JustMarkets server support first).</li>
                  <li>Inside MetaApi, add your <strong>JustMarkets Demo</strong> MT5 account (choose MT5, enter your broker server name and trading login there — never share your password in chat or browser code).</li>
                  <li>Copy your <strong>API Token</strong> and <strong>Account ID</strong> into AI Studio <strong>Settings &gt; Secrets</strong> as <code className="font-mono text-[#0df2c9]">METAAPI_TOKEN</code> and <code className="font-mono text-[#0df2c9]">METAAPI_ACCOUNT_ID</code> (optional: <code className="font-mono text-slate-200">METAAPI_REGION</code>, otherwise auto-detected).</li>
                  <li>Refresh this page, click <strong>Test Cloud</strong> above, and then use <strong>BUY / SELL / CLOSE</strong> on the Terminal tab — every trade executes live on JustMarkets and pops up immediately on your <strong>MT5 phone app</strong>.</li>
                </ol>

                <p className="text-[11px] text-slate-400">
                  Prefer 100% free with zero third-party fees? Switch to <strong>Built-In MT5 EA Bridge</strong> above and run it on a PC/VPS — every trade opened there also appears instantaneously on your MT5 phone app logged into the same account.
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: AUDIT LOG */}
      {tab === 'audit' && (
        <div className="rounded-2xl bg-[#0b1220] border border-[#172642] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#142036] flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {['ALL', 'CANDLES', 'SIGNAL', 'ORDER', 'RISK', 'KILL_SWITCH', 'AI_COMMENTARY', 'BRIDGE'].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setAuditFilter(cat)}
                  className={`px-2.5 py-1 rounded text-[10px] font-mono font-bold border cursor-pointer ${
                    auditFilter === cat
                      ? 'bg-[#10243a] border-teal-500/40 text-[#0df2c9]'
                      : 'bg-[#060c18] border-[#1b2c48] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportCsv}
                className="px-3 py-1.5 rounded-lg bg-[#080f1d] hover:bg-[#121f36] border border-[#1b2c48] text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
              {data?.auditLog.length === 0 && (
                <Trash2 className="w-3.5 h-3.5 text-slate-600" />
              )}
            </div>
          </div>

          <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-[#060c18] text-slate-400 text-[10px] uppercase sticky top-0">
                <tr>
                  <th className="px-3 py-2">Time</th>
                  <th className="px-3 py-2">Category</th>
                  <th className="px-3 py-2">Symbol</th>
                  <th className="px-3 py-2">Summary</th>
                  <th className="px-3 py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#142036]">
                {filteredAudit.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-400 font-sans text-xs">
                      No matching audit log events.
                    </td>
                  </tr>
                ) : (
                  filteredAudit.map((entry) => (
                    <tr key={entry.id} className="hover:bg-[#0f182a]">
                      <td className="px-3 py-2 text-slate-500 whitespace-nowrap">
                        {new Date(entry.timestamp).toLocaleTimeString()}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            entry.category === 'KILL_SWITCH'
                              ? 'bg-rose-500/20 text-rose-300'
                              : entry.category === 'ORDER'
                              ? 'bg-cyan-500/20 text-cyan-300'
                              : entry.category === 'AI_COMMENTARY'
                              ? 'bg-purple-500/20 text-purple-300'
                              : entry.category === 'SIGNAL'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-slate-700/40 text-slate-300'
                          }`}
                        >
                          {entry.category}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-slate-300">{entry.symbol || '-'}</td>
                      <td className="px-3 py-2 text-slate-200 font-sans">{entry.summary}</td>
                      <td className="px-3 py-2 text-slate-400 font-sans text-[11px]">{entry.details || '-'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
