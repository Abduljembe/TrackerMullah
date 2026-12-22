/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Gold Scalper Bot (MT5 Specialist)
 * Dedicated XAU/USD algorithmic scalping workstation synchronized with live TradingView quotes & OHLCV bars.
 */

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Flame,
  Zap,
  Play,
  Square,
  ShieldCheck,
  TrendingUp,
  TrendingDown,
  Activity,
  Layers,
  Clock,
  SlidersHorizontal,
  Copy,
  Check,
  Download,
  AlertTriangle,
  RefreshCw,
  Server,
  CheckCircle2,
  Info,
  BarChart2,
  Radio,
  ExternalLink,
  Target,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  RotateCcw,
  History,
  Trash2,
  Sparkles,
} from 'lucide-react';
import {
  useTradingViewQuotes,
  lookupTradingViewQuote,
  forceRefreshTradingViewQuotes,
} from '../../utils/tradingViewSync.ts';
import { getMarketSession } from '../../utils/marketHours.ts';
import { MAX_RISK_REWARD } from '../../utils/signalEngine.ts';
import { useNewsGuard } from '../../utils/newsGuard.ts';
import { BotLiveChart } from '../trading/BotLiveChart.tsx';
import { apiFetch } from '../../utils/apiClient.ts';
import {
  GOLD_SCALPER_HYDRATED_EVENT,
  scheduleTradingCloudPush,
} from '../../utils/tradingCloudSync.ts';
import {
  DEFAULT_GOLD_STRATEGY_PARAMS,
  GoldStrategyParams,
  GoldPosition,
  ClosedGoldTrade,
  GoldOhlcBar,
  GoldBacktestResult,
  GoldOptimizationResult,
  computeGoldIndicators,
  computeHtfTrendAlignment,
  evaluateGoldEntrySignal,
  evaluateBasketClose,
  calculateOpenGoldRiskDollars,
  calculateGoldLotSize,
  buildGoldOrderLevels,
  evaluateGoldPositionTick,
  getUtcBarRemainingSeconds,
  runGoldHistoricalBacktest,
  optimizeGoldStrategyParams,
  isGoldKillzoneUtc,
  roundGoldPrice,
} from '../../utils/goldScalperEngine.ts';

// =========================================================================
// TRADINGVIEW GOLD CHART ADVANCED EMBED
// =========================================================================
interface TradingViewGoldChartProps {
  symbol?: string;
  interval?: string;
  height?: number | string;
}

const TradingViewGoldChart: React.FC<TradingViewGoldChartProps> = ({
  symbol = 'OANDA:XAUUSD',
  interval = '1',
  height = 500,
}) => {
  const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
  const pageUri = typeof window !== 'undefined' ? window.location.href : '';
  const widgetConfig = {
    autosize: true,
    symbol,
    interval,
    timezone: 'Etc/UTC',
    theme: 'dark',
    style: '1',
    locale: 'en',
    enable_publishing: false,
    allow_symbol_change: false,
    hide_top_toolbar: false,
    hide_legend: false,
    save_image: true,
    calendar: false,
    hide_volume: false,
    studies: ['STD;EMA', 'STD;EMA', 'STD;RSI', 'STD;Average_True_Range'],
    support_host: 'https://www.tradingview.com',
    backgroundColor: 'rgba(7, 11, 20, 1)',
    gridColor: 'rgba(20, 32, 54, 0.4)',
    utm_source: host,
    utm_medium: 'widget',
    utm_campaign: 'advanced-chart',
    ...(pageUri ? { 'page-uri': pageUri } : {}),
  };
  const iframeSrc = `https://www.tradingview-widget.com/embed-widget/advanced-chart/?locale=en#${encodeURIComponent(
    JSON.stringify(widgetConfig)
  )}`;

  return (
    <div className="w-full relative rounded-lg overflow-hidden border border-slate-800" style={{ height }}>
      <iframe
        key={`${symbol}_${interval}`}
        src={iframeSrc}
        title={`${symbol} TradingView Chart`}
        className="w-full h-full border-0 block"
        scrolling="no"
      />
    </div>
  );
};

// =========================================================================
// BROKER ACCOUNT MODEL
// =========================================================================
export interface BrokerAccount {
  brokerName: string;
  server: string;
  loginId: string;
  accountType: 'LIVE' | 'DEMO' | 'PROP_FIRM';
  currency: 'USD' | 'EUR' | 'GBP' | 'KES';
  balance: number;
  equity: number;
  margin: number;
  freeMargin: number;
  marginLevel: number;
  connectedAt: string;
  pingMs: number;
  bridge?: 'oanda' | 'metaapi' | 'mt5_ea' | 'paper';
}

const PARAMS_STORAGE_KEY = 'njia_gold_scalper_params_v4';
const HISTORY_STORAGE_KEY = 'njia_gold_scalper_history_v1';
const POSITIONS_STORAGE_KEY = 'njia_gold_scalper_positions_v1';

const TV_TO_HISTORY_TF: Record<string, string> = {
  '1': '1m',
  '5': '5m',
  '15': '15m',
  '60': '1H',
  '240': '4H',
  D: '1D',
};

const TV_TO_MQL5_TF: Record<string, string> = {
  '1': 'PERIOD_M1',
  '5': 'PERIOD_M5',
  '15': 'PERIOD_M15',
  '60': 'PERIOD_H1',
  '240': 'PERIOD_H4',
  D: 'PERIOD_D1',
};

const GOLD_BOT_RUNNING_KEY = 'njia_gold_scalper_running_v1';

function readStoredGoldBotRunning(): boolean {
  try {
    return localStorage.getItem(GOLD_BOT_RUNNING_KEY) === '1';
  } catch {
    return false;
  }
}

function writeStoredGoldBotRunning(running: boolean): void {
  try {
    if (running) localStorage.setItem(GOLD_BOT_RUNNING_KEY, '1');
    else localStorage.removeItem(GOLD_BOT_RUNNING_KEY);
  } catch {
    // ignore storage errors
  }
}

let sessionGoldBotRunning = readStoredGoldBotRunning();

export const GoldScalperView: React.FC = () => {
  // -------------------------------------------------------------------------
  // 1. BROKER CONNECTION & 24/7 SERVER DAEMON STATE
  // -------------------------------------------------------------------------
  const [broker, setBroker] = useState<BrokerAccount | null>(() => {
    try {
      const saved = localStorage.getItem('njia_gold_scalper_broker');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.loginId && parsed.loginId !== '8491024') {
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    return null;
  });

  const [isConnectModalOpen, setIsConnectModalOpen] = useState(false);
  const [connectMethod, setConnectMethod] = useState<'oanda' | 'metaapi' | 'mt5_ea' | 'paper'>('oanda');
  const [paperVaultBalance, setPaperVaultBalance] = useState<number>(10000);
  const [mt5LoginInput, setMt5LoginInput] = useState<string>('');
  const [mt5BalInput, setMt5BalInput] = useState<number>(5000);
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [isSyncingBalance, setIsSyncingBalance] = useState(false);

  const [daemonState, setDaemonState] = useState<{
    activeBridge: 'oanda' | 'metaapi' | 'mt5_ea' | 'paper';
    oandaConfigured: boolean;
    oandaEnv: 'live' | 'practice';
    metaApiConfigured: boolean;
    mt5DesktopActive: boolean;
    brokerEnvironment: string;
    ticksProcessed: number;
    serverRunning: boolean;
  }>({
    activeBridge: 'paper',
    oandaConfigured: false,
    oandaEnv: 'practice',
    metaApiConfigured: false,
    mt5DesktopActive: false,
    brokerEnvironment: '24/7 Server Paper',
    ticksProcessed: 0,
    serverRunning: false,
  });

  useEffect(() => {
    if (broker) {
      localStorage.setItem('njia_gold_scalper_broker', JSON.stringify(broker));
    } else {
      localStorage.removeItem('njia_gold_scalper_broker');
    }
  }, [broker]);

  // -------------------------------------------------------------------------
  // 2. STRATEGY PARAMETERS (Persisted in localStorage + Firestore) & UI STATE
  // -------------------------------------------------------------------------
  const [strategyParams, setStrategyParams] = useState<GoldStrategyParams>(() => {
    try {
      const saved = localStorage.getItem(PARAMS_STORAGE_KEY);
      if (saved) {
        return { ...DEFAULT_GOLD_STRATEGY_PARAMS, ...JSON.parse(saved) };
      }
    } catch {
      // ignore
    }
    return DEFAULT_GOLD_STRATEGY_PARAMS;
  });

  const paramsMountedRef = useRef(false);
  useEffect(() => {
    try {
      localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(strategyParams));
      if (paramsMountedRef.current) {
        scheduleTradingCloudPush();
      } else {
        paramsMountedRef.current = true;
      }
    } catch {
      // ignore
    }
  }, [strategyParams]);

  // Debounced sync of strategyParams to the 24/7 Server Gold Daemon
  useEffect(() => {
    const t = setTimeout(() => {
      apiFetch('/api/ea/gold-daemon/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ params: strategyParams }),
      }).catch(() => {});
    }, 600);
    return () => clearTimeout(t);
  }, [strategyParams]);

  const [isBotRunning, setIsBotRunning] = useState<boolean>(() => sessionGoldBotRunning);
  const [audioFeedback, setAudioFeedback] = useState<boolean>(true);
  const [isParamsOpen, setIsParamsOpen] = useState(false);
  const [isCodeModalOpen, setIsCodeModalOpen] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [deskTab, setDeskTab] = useState<'positions' | 'journal' | 'backtest'>('positions');
  const [hudViewTab, setHudViewTab] = useState<'command' | 'chart' | 'journal' | 'backtest'>('command');
  const [isSyncingFeed, setIsSyncingFeed] = useState(false);
  const [dailyLossTripped, setDailyLossTripped] = useState(false);
  const [optResult, setOptResult] = useState<GoldOptimizationResult | null>(null);

  // Chart controls
  const [chartViewMode, setChartViewMode] = useState<'tradingview' | 'execution'>('tradingview');
  const [tvInterval, setTvInterval] = useState<string>('1');
  const [isChartFullscreen, setIsChartFullscreen] = useState<boolean>(false);

  // Event log feed
  const [eaLogs, setEaLogs] = useState<
    Array<{ id: string; time: string; text: string; type: 'info' | 'trade' | 'alert' | 'profit' }>
  >(() => [
    {
      id: 'init-1',
      time: new Date().toLocaleTimeString(),
      text: '[INIT] GOLD SCALPER EA - MT5 v4.40 Pro Cycle loaded in STANDBY on OANDA:XAUUSD (Magic: 445566)',
      type: 'info',
    },
    {
      id: 'init-2',
      time: new Date().toLocaleTimeString(),
      text: '[ENGINE] Hydrating real TradingView XAU/USD OHLCV bars for EMA 9/21, RSI 14, and ATR 14...',
      type: 'info',
    },
  ]);

  const addLog = useCallback((text: string, type: 'info' | 'trade' | 'alert' | 'profit') => {
    const newEntry = {
      id: `gold-log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      time: new Date().toLocaleTimeString(),
      text,
      type,
    };
    setEaLogs((prev) => [newEntry, ...prev.slice(0, 59)]);
  }, []);

  // -------------------------------------------------------------------------
  // 3. LIVE TRADINGVIEW QUOTE, REAL OHLCV HISTORY & NEWS GUARD
  // -------------------------------------------------------------------------
  const liveTvQuotes = useTradingViewQuotes(500, 'XAU/USD');
  const newsGuard = useNewsGuard('XAU/USD', 30);

  const [ohlcvBars, setOhlcvBars] = useState<GoldOhlcBar[]>([]);
  const [m5OhlcvBars, setM5OhlcvBars] = useState<GoldOhlcBar[]>([]);
  const [isLoadingBars, setIsLoadingBars] = useState<boolean>(false);

  const normalizeCandles = (candles: any[]): GoldOhlcBar[] =>
    candles
      .map((c: any) => ({
        time: typeof c.time === 'number' ? c.time : undefined,
        timeLabel: typeof c.timeLabel === 'string' ? c.timeLabel : undefined,
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        volume: Number(c.volume || 0),
      }))
      .filter(
        (b: GoldOhlcBar) =>
          Number.isFinite(b.open) &&
          Number.isFinite(b.high) &&
          Number.isFinite(b.low) &&
          Number.isFinite(b.close) &&
          b.close > 0
      );

  const fetchGoldHistory = useCallback(
    async (force = false) => {
      const apiTf = TV_TO_HISTORY_TF[tvInterval] || '1m';
      setIsLoadingBars(true);
      try {
        const mainPromise = fetch(
          `/api/stocks/history?ticker=XAU/USD&timeframe=${encodeURIComponent(apiTf)}${force ? '&force=1' : ''}`,
          { cache: force ? 'no-store' : 'default' }
        );
        const m5Promise =
          apiTf === '5m'
            ? null
            : fetch(
                `/api/stocks/history?ticker=XAU/USD&timeframe=5m${force ? '&force=1' : ''}`,
                { cache: force ? 'no-store' : 'default' }
              );

        const [mainRes, m5Res] = await Promise.all([mainPromise, m5Promise]);

        if (mainRes.ok) {
          const data = await mainRes.json();
          if (Array.isArray(data?.candles) && data.candles.length > 0) {
            const normalized = normalizeCandles(data.candles);
            if (normalized.length > 0) {
              setOhlcvBars(normalized);
              if (apiTf === '5m') setM5OhlcvBars(normalized);
            }
          }
        }

        if (m5Res && m5Res.ok) {
          const m5Data = await m5Res.json();
          if (Array.isArray(m5Data?.candles) && m5Data.candles.length > 0) {
            const normM5 = normalizeCandles(m5Data.candles);
            if (normM5.length > 0) setM5OhlcvBars(normM5);
          }
        }
      } catch {
        // silent fallback
      } finally {
        setIsLoadingBars(false);
      }
    },
    [tvInterval]
  );

  useEffect(() => {
    fetchGoldHistory(false);
    const intervalMs = tvInterval === '1' ? 15000 : 30000;
    const timer = setInterval(() => fetchGoldHistory(false), intervalMs);
    return () => clearInterval(timer);
  }, [fetchGoldHistory, tvInterval]);

  const [sseGoldQuote, setSseGoldQuote] = useState<{
    price: number;
    bid: number;
    ask: number;
    spreadPoints: number;
    source: string;
    ts: number;
  } | null>(null);

  // Sub-second SSE XAU/USD stream (OANDA streaming + TV WS ticks)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/gold/stream');
    es.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg && typeof msg.price === 'number' && msg.price > 0) {
          setSseGoldQuote({
            price: msg.price,
            bid: typeof msg.bid === 'number' && msg.bid > 0 ? msg.bid : msg.price - 0.1,
            ask: typeof msg.ask === 'number' && msg.ask >= (msg.bid || 0) ? msg.ask : msg.price + 0.1,
            spreadPoints: typeof msg.spreadPoints === 'number' ? msg.spreadPoints : 20,
            source: String(msg.source || 'LIVE_FEED'),
            ts: Date.now(),
          });
        }
      } catch {
        // ignore malformed tick
      }
    };
    return () => {
      es.close();
    };
  }, []);

  const tvGold = useMemo(() => lookupTradingViewQuote(liveTvQuotes, 'XAU/USD'), [liveTvQuotes]);
  const goldMarketSession = useMemo(() => getMarketSession('METALS'), [tvGold?.price, sseGoldQuote?.price]);

  const sseIsFresh = Boolean(sseGoldQuote && sseGoldQuote.price > 0 && Date.now() - sseGoldQuote.ts < 8000);

  const goldPrice = useMemo(() => {
    if (sseIsFresh && sseGoldQuote) return roundGoldPrice(sseGoldQuote.price, 3);
    if (tvGold && tvGold.price > 0) return roundGoldPrice(tvGold.price, 3);
    if (ohlcvBars.length > 0) return roundGoldPrice(ohlcvBars[ohlcvBars.length - 1].close, 3);
    return 3620.0;
  }, [sseIsFresh, sseGoldQuote, tvGold, ohlcvBars]);

  const { bidPrice, askPrice, spreadDollars, spreadPoints, spreadSource } = useMemo(() => {
    if (sseIsFresh && sseGoldQuote && sseGoldQuote.bid > 0 && sseGoldQuote.ask >= sseGoldQuote.bid) {
      const bid = roundGoldPrice(sseGoldQuote.bid, 3);
      const ask = roundGoldPrice(sseGoldQuote.ask, 3);
      const diff = Math.max(0.01, Number((ask - bid).toFixed(3)));
      return {
        bidPrice: bid,
        askPrice: ask,
        spreadDollars: diff,
        spreadPoints: Math.max(1, Math.round(diff * 100)),
        spreadSource: sseGoldQuote.source === 'OANDA_STREAM' ? ('OANDA STREAM' as const) : ('SSE LIVE' as const),
      };
    }
    if (
      tvGold &&
      typeof tvGold.bid === 'number' &&
      typeof tvGold.ask === 'number' &&
      tvGold.bid > 0 &&
      tvGold.ask >= tvGold.bid
    ) {
      const bid = roundGoldPrice(tvGold.bid, 3);
      const ask = roundGoldPrice(tvGold.ask, 3);
      const diff = Math.max(0.01, Number((ask - bid).toFixed(3)));
      return {
        bidPrice: bid,
        askPrice: ask,
        spreadDollars: diff,
        spreadPoints: Math.max(1, Math.round(diff * 100)),
        spreadSource: 'TV LIVE' as const,
      };
    }
    const utcHour = new Date().getUTCHours();
    const estPts = isGoldKillzoneUtc(utcHour) ? 18 : 26;
    const halfSpread = (estPts * 0.01) / 2;
    return {
      bidPrice: roundGoldPrice(goldPrice - halfSpread, 3),
      askPrice: roundGoldPrice(goldPrice + halfSpread, 3),
      spreadDollars: Number((estPts * 0.01).toFixed(3)),
      spreadPoints: estPts,
      spreadSource: 'EST' as const,
    };
  }, [sseIsFresh, sseGoldQuote, tvGold, goldPrice]);

  // Update the live forming bar with live TradingView tick price so indicators react immediately
  const liveBars = useMemo(() => {
    if (ohlcvBars.length === 0) return [];
    const copy = [...ohlcvBars];
    const last = copy[copy.length - 1];
    if (goldPrice > 0) {
      copy[copy.length - 1] = {
        ...last,
        close: goldPrice,
        high: Math.max(last.high, goldPrice),
        low: Math.min(last.low, goldPrice),
      };
    }
    return copy;
  }, [ohlcvBars, goldPrice]);

  const liveM5Bars = useMemo(() => {
    if (m5OhlcvBars.length === 0) return [];
    const copy = [...m5OhlcvBars];
    const last = copy[copy.length - 1];
    if (goldPrice > 0) {
      copy[copy.length - 1] = {
        ...last,
        close: goldPrice,
        high: Math.max(last.high, goldPrice),
        low: Math.min(last.low, goldPrice),
      };
    }
    return copy;
  }, [m5OhlcvBars, goldPrice]);

  const indicators = useMemo(
    () => computeGoldIndicators(liveBars, strategyParams, goldPrice),
    [liveBars, strategyParams, goldPrice]
  );

  const htfAlignment = useMemo(
    () => computeHtfTrendAlignment(liveM5Bars, strategyParams.fastEMA, strategyParams.slowEMA),
    [liveM5Bars, strategyParams.fastEMA, strategyParams.slowEMA]
  );

  const handleSyncQuote = async () => {
    setIsSyncingFeed(true);
    try {
      await Promise.all([forceRefreshTradingViewQuotes('XAU/USD'), fetchGoldHistory(true)]);
      addLog(`[SYNC] TradingView OANDA:XAUUSD quote ($${goldPrice.toFixed(3)}) & ${TV_TO_HISTORY_TF[tvInterval] || '1m'} bars synced.`, 'info');
    } finally {
      setIsSyncingFeed(false);
    }
  };

  // -------------------------------------------------------------------------
  // 4. POSITIONS, CLOSED TRADE JOURNAL, BACKTEST & MT5 SYNC
  // -------------------------------------------------------------------------
  const [positions, setPositions] = useState<GoldPosition[]>(() => {
    try {
      const raw = localStorage.getItem(POSITIONS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [closedTrades, setClosedTrades] = useState<ClosedGoldTrade[]>(() => {
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  const historyMountedRef = useRef(false);
  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(closedTrades.slice(0, 150)));
      if (historyMountedRef.current) {
        scheduleTradingCloudPush();
      } else {
        historyMountedRef.current = true;
      }
    } catch {
      // ignore
    }
  }, [closedTrades]);

  const positionsMountedRef = useRef(false);
  useEffect(() => {
    try {
      localStorage.setItem(POSITIONS_STORAGE_KEY, JSON.stringify(positions.slice(0, 30)));
      if (positionsMountedRef.current) {
        scheduleTradingCloudPush();
      } else {
        positionsMountedRef.current = true;
      }
    } catch {
      // ignore
    }
  }, [positions]);

  // Hydrate Gold Scalper state when Firestore cloud snapshot loads/updates across devices
  useEffect(() => {
    const onCloudHydrated = () => {
      try {
        const rawParams = localStorage.getItem(PARAMS_STORAGE_KEY);
        if (rawParams) {
          setStrategyParams({ ...DEFAULT_GOLD_STRATEGY_PARAMS, ...JSON.parse(rawParams) });
        }
        const rawTrades = localStorage.getItem(HISTORY_STORAGE_KEY);
        if (rawTrades) {
          const parsed = JSON.parse(rawTrades);
          if (Array.isArray(parsed)) setClosedTrades(parsed);
        }
        const rawPos = localStorage.getItem(POSITIONS_STORAGE_KEY);
        if (rawPos) {
          const parsedPos = JSON.parse(rawPos);
          if (Array.isArray(parsedPos)) setPositions(parsedPos);
        }
      } catch {
        // ignore hydration parse error
      }
    };
    window.addEventListener(GOLD_SCALPER_HYDRATED_EVENT, onCloudHydrated);
    return () => window.removeEventListener(GOLD_SCALPER_HYDRATED_EVENT, onCloudHydrated);
  }, []);

  const [isMt5TerminalActive, setIsMt5TerminalActive] = useState<boolean>(false);
  const [lastMt5ContactAgo, setLastMt5ContactAgo] = useState<number | null>(null);
  const [isMt5GuideOpen, setIsMt5GuideOpen] = useState<boolean>(false);
  const [isDispatchingOrder, setIsDispatchingOrder] = useState<boolean>(false);
  const [tradeLot, setTradeLot] = useState<number>(0.01);
  const [tradeSlPoints, setTradeSlPoints] = useState<number>(strategyParams.stopLossATR);
  const [tradeTpPoints, setTradeTpPoints] = useState<number>(strategyParams.takeProfitATR);

  // Sync manual SL/TP multipliers when user updates strategy inputs
  useEffect(() => {
    setTradeSlPoints(strategyParams.stopLossATR);
    setTradeTpPoints(strategyParams.takeProfitATR);
  }, [strategyParams.stopLossATR, strategyParams.takeProfitATR]);

  const [barTimerSeconds, setBarTimerSeconds] = useState<number>(() =>
    getUtcBarRemainingSeconds(TV_TO_HISTORY_TF[tvInterval] || '1m')
  );
  const [lastEntryMs, setLastEntryMs] = useState<number>(0);
  const [cooldownRemaining, setCooldownRemaining] = useState<number>(0);
  const [breakerUntilMs, setBreakerUntilMs] = useState<number>(0);
  const [breakerAckTradeId, setBreakerAckTradeId] = useState<string | null>(null);

  // Keep refs fresh for deterministic 500ms tick execution loop without stale closures
  const positionsRef = useRef<GoldPosition[]>(positions);
  positionsRef.current = positions;
  const bidRef = useRef(bidPrice);
  bidRef.current = bidPrice;
  const askRef = useRef(askPrice);
  askRef.current = askPrice;
  const spreadPtsRef = useRef(spreadPoints);
  spreadPtsRef.current = spreadPoints;
  const paramsRef = useRef(strategyParams);
  paramsRef.current = strategyParams;
  const brokerRef = useRef(broker);
  brokerRef.current = broker;
  const indicatorsRef = useRef(indicators);
  indicatorsRef.current = indicators;
  const htfAlignmentRef = useRef(htfAlignment);
  htfAlignmentRef.current = htfAlignment;
  const newsGuardRef = useRef(newsGuard);
  newsGuardRef.current = newsGuard;
  const isBotRunningRef = useRef(isBotRunning);
  isBotRunningRef.current = isBotRunning;
  const lastEntryMsRef = useRef(lastEntryMs);
  lastEntryMsRef.current = lastEntryMs;
  const breakerUntilMsRef = useRef(breakerUntilMs);
  breakerUntilMsRef.current = breakerUntilMs;
  const basketClosingRef = useRef(false);
  const basketPeakNetRef = useRef<number>(0);
  const isMt5ActiveRef = useRef(isMt5TerminalActive);
  isMt5ActiveRef.current = isMt5TerminalActive;
  const daemonStateRef = useRef(daemonState);
  daemonStateRef.current = daemonState;
  const manualControlTimestampRef = useRef<number>(0);
  const localRunIntentRef = useRef<boolean>(sessionGoldBotRunning);
  const lastServerRearmAttemptRef = useRef<number>(0);
  const seenServerLogIdsRef = useRef<Set<string>>(new Set());

  const applyDaemonSnapshot = useCallback((data: any) => {
    if (!data || !data.success) return;

    const bridge = (data.activeBridge || 'paper') as 'oanda' | 'metaapi' | 'mt5_ea' | 'paper';
    setDaemonState({
      activeBridge: bridge,
      oandaConfigured: Boolean(data.oandaConfigured),
      oandaEnv: data.oandaEnv === 'live' ? 'live' : 'practice',
      metaApiConfigured: Boolean(data.metaApiConfigured),
      mt5DesktopActive: Boolean(data.mt5DesktopActive),
      brokerEnvironment: String(data.brokerEnvironment || '24/7 Server Paper'),
      ticksProcessed: Number(data.ticksProcessed) || 0,
      serverRunning: Boolean(data.isRunning),
    });

    setIsMt5TerminalActive(Boolean(data.mt5DesktopActive));
    if (data.dailyLossTripped) {
      setDailyLossTripped(true);
      localRunIntentRef.current = false;
      sessionGoldBotRunning = false;
      isBotRunningRef.current = false;
      writeStoredGoldBotRunning(false);
      setIsBotRunning(false);
    } else if (Date.now() - manualControlTimestampRef.current > 3000 && typeof data.isRunning === 'boolean') {
      if (data.isRunning) {
        // Server daemon is genuinely armed — mirror active state
        localRunIntentRef.current = true;
        sessionGoldBotRunning = true;
        isBotRunningRef.current = true;
        writeStoredGoldBotRunning(true);
        setIsBotRunning(true);
      } else if (!localRunIntentRef.current) {
        // Only reflect standby if the user has NOT explicitly clicked Start
        sessionGoldBotRunning = false;
        isBotRunningRef.current = false;
        setIsBotRunning(false);
      } else if (Date.now() - lastServerRearmAttemptRef.current > 30_000) {
        // User explicitly clicked Start, but server is in standby (e.g. cold restart) — keep running locally and gently try re-arming server
        lastServerRearmAttemptRef.current = Date.now();
        apiFetch('/api/ea/gold-daemon/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'START', params: paramsRef.current }),
        })
          .then((res) => {
            if (res.status === 401) {
              // Avoid spamming 401s while signed out; local engine keeps running
              lastServerRearmAttemptRef.current = Number.MAX_SAFE_INTEGER;
            }
          })
          .catch(() => {});
      }
    }

    // Bind/refresh broker telemetry automatically for live server bridges or when 24/7 daemon owns account
    if (bridge === 'oanda' || bridge === 'metaapi') {
      const bal = Number(data.balance) || 0;
      const eq = Number(data.equity) || bal;
      setBroker((prev) => ({
        brokerName:
          bridge === 'oanda'
            ? `OANDA v20 (${data.oandaEnv === 'live' ? 'LIVE' : 'PRACTICE'})`
            : String(data.brokerEnvironment || 'MetaApi Cloud MT5'),
        server: bridge === 'oanda' ? (data.oandaEnv === 'live' ? 'api-fxtrade.oanda.com' : 'api-fxpractice.oanda.com') : 'MetaApi Cloud Gateway',
        loginId: prev?.loginId && prev.loginId !== 'SERVER-VAULT' ? prev.loginId : bridge === 'oanda' ? 'OANDA-API' : 'METAAPI-MT5',
        accountType: bridge === 'oanda' && data.oandaEnv === 'practice' ? 'DEMO' : 'LIVE',
        currency: (data.currency || 'USD') as 'USD' | 'EUR' | 'GBP' | 'KES',
        balance: bal,
        equity: eq,
        margin: prev?.margin || 0,
        freeMargin: eq,
        marginLevel: prev?.marginLevel || 0,
        connectedAt: prev?.connectedAt || new Date().toLocaleTimeString(),
        pingMs: bridge === 'oanda' ? 18 : 28,
        bridge,
      }));
    } else if (data.isRunning || bridge === 'mt5_ea') {
      // Update balance/equity if server daemon or MT5 EA is authoritative
      setBroker((prev) =>
        prev
          ? {
              ...prev,
              balance: typeof data.balance === 'number' && (bridge !== 'paper' || prev.bridge === 'paper') ? data.balance : prev.balance,
              equity: typeof data.equity === 'number' && (bridge !== 'paper' || prev.bridge === 'paper') ? data.equity : prev.equity,
              bridge,
            }
          : null
      );
    }

    // Adopt server daemon authoritative positions whenever a real broker bridge or 24/7 server engine is active
    if (Array.isArray(data.positions) && (bridge !== 'paper' || data.isRunning)) {
      setPositions(data.positions);
    }

    // Merge server daemon closed trades into local + Firestore trade journal
    if (Array.isArray(data.closedTrades) && data.closedTrades.length > 0) {
      setClosedTrades((prev) => {
        const seen = new Set(prev.map((t) => t.id));
        const additions = (data.closedTrades as ClosedGoldTrade[]).filter((t) => t?.id && !seen.has(t.id));
        if (additions.length === 0) return prev;
        return [...additions, ...prev].slice(0, 150);
      });
    }

    // Pipe unseen server daemon log lines into live EA telemetry log
    if (Array.isArray(data.logs) && data.logs.length > 0) {
      const freshLogs = [...data.logs].reverse().filter((l: any) => {
        if (!l?.id || seenServerLogIdsRef.current.has(l.id)) return false;
        seenServerLogIdsRef.current.add(l.id);
        return true;
      });
      if (freshLogs.length > 0) {
        setEaLogs((prev) => [...freshLogs.reverse(), ...prev].slice(0, 60));
      }
    }
  }, []);

  const refreshDaemonStatus = useCallback(async () => {
    try {
      const [daemonRes, posRes] = await Promise.all([
        fetch('/api/ea/gold-daemon/status'),
        fetch('/api/ea/positions'),
      ]);
      if (posRes.ok) {
        const posData = await posRes.json();
        if (posData?.success) {
          setIsMt5TerminalActive(Boolean(posData.isMt5Active));
          setLastMt5ContactAgo(posData.lastContactSecondsAgo ?? null);
        }
      }
      if (daemonRes.ok) {
        const daemonData = await daemonRes.json();
        applyDaemonSnapshot(daemonData);
      }
    } catch {
      // silent
    }
  }, [applyDaemonSnapshot]);

  // Poll 24/7 Gold Server Daemon & Desktop MT5 WebRequest heartbeat cleanly
  useEffect(() => {
    refreshDaemonStatus();
    const interval = setInterval(refreshDaemonStatus, 1500);
    return () => clearInterval(interval);
  }, [refreshDaemonStatus]);

  // Audio feedback helper
  const playAlertTone = useCallback(
    (type: 'order' | 'profit' | 'start') => {
      if (!audioFeedback) return;
      try {
        const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        if (type === 'profit') {
          osc.frequency.setValueAtTime(587.33, ctx.currentTime);
          osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.18);
        } else if (type === 'order') {
          osc.frequency.setValueAtTime(440, ctx.currentTime);
          osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.08);
        } else {
          osc.frequency.setValueAtTime(329.63, ctx.currentTime);
          osc.frequency.setValueAtTime(440, ctx.currentTime + 0.1);
        }

        gain.gain.setValueAtTime(0.07, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.26);
        osc.start();
        osc.stop(ctx.currentTime + 0.28);
      } catch {
        // ignore audio errors
      }
    },
    [audioFeedback]
  );

  // Floating & Daily P/L calculations
  const basketProfit = useMemo(
    () => Number(positions.reduce((acc, p) => acc + p.profit, 0).toFixed(2)),
    [positions]
  );

  const openRiskDollars = useMemo(() => calculateOpenGoldRiskDollars(positions), [positions]);

  const journalStats = useMemo(() => {
    const total = closedTrades.length;
    const wins = closedTrades.filter((t) => t.profit > 0);
    const losses = closedTrades.filter((t) => t.profit < 0);
    const grossProfit = wins.reduce((s, t) => s + t.profit, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.profit, 0));
    const netClosed = Number(closedTrades.reduce((s, t) => s + t.profit, 0).toFixed(2));
    return {
      total,
      wins: wins.length,
      losses: losses.length,
      winRate: total > 0 ? Number(((wins.length / total) * 100).toFixed(1)) : 0,
      profitFactor: grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 9.99 : 0,
      netClosed,
    };
  }, [closedTrades]);

  const dailyRealizedPnl = journalStats.netClosed;
  const dailyRealizedPnlRef = useRef(dailyRealizedPnl);
  dailyRealizedPnlRef.current = dailyRealizedPnl;
  const dailyNetPnl = Number((dailyRealizedPnl + basketProfit).toFixed(2));
  const dailyNetPnlRef = useRef(dailyNetPnl);
  dailyNetPnlRef.current = dailyNetPnl;

  const consecutiveLosses = useMemo(() => {
    let streak = 0;
    for (const t of closedTrades) {
      if (breakerAckTradeId && t.id === breakerAckTradeId) break;
      if (t.profit < 0) streak += 1;
      else break;
    }
    return streak;
  }, [closedTrades, breakerAckTradeId]);

  const consecutiveLossesRef = useRef(consecutiveLosses);
  consecutiveLossesRef.current = consecutiveLosses;

  // Trigger cooldown pause if consecutive losses hit threshold
  useEffect(() => {
    if (
      strategyParams.maxConsecutiveLosses > 0 &&
      consecutiveLosses >= strategyParams.maxConsecutiveLosses &&
      breakerUntilMs === 0 &&
      closedTrades.length > 0
    ) {
      const pauseMs = Math.max(1, strategyParams.circuitBreakerMinutes) * 60 * 1000;
      setBreakerUntilMs(Date.now() + pauseMs);
      addLog(
        `[CIRCUIT BREAKER] ${consecutiveLosses} consecutive losses reached. Pausing new entries for ${strategyParams.circuitBreakerMinutes}m.`,
        'alert'
      );
    } else if (consecutiveLosses < strategyParams.maxConsecutiveLosses && breakerUntilMs > 0) {
      setBreakerUntilMs(0);
    }
  }, [
    consecutiveLosses,
    strategyParams.maxConsecutiveLosses,
    strategyParams.circuitBreakerMinutes,
    breakerUntilMs,
    closedTrades.length,
    addLog,
  ]);

  const basketEval = useMemo(() => {
    const liveEquity = broker ? broker.balance + basketProfit : 10000;
    if (positions.length === 0) {
      basketPeakNetRef.current = 0;
    }
    const earliestOpenMs = positions.reduce(
      (min, p) => Math.min(min, typeof p.openedAtMs === 'number' ? p.openedAtMs : Date.now()),
      Date.now()
    );
    const cycleAgeMinutes = positions.length > 0 ? Math.max(0, (Date.now() - earliestOpenMs) / 60000) : 0;
    const evalRes = evaluateBasketClose(positions, liveEquity, strategyParams, {
      peakNetProfit: basketPeakNetRef.current,
      cycleAgeMinutes,
      htfAlignment,
    });
    basketPeakNetRef.current = positions.length > 0 ? evalRes.peakNetProfit : 0;
    return evalRes;
  }, [positions, broker, basketProfit, strategyParams, htfAlignment]);

  const targetBasketDollars = basketEval.targetDollars;
  const allTradesGreenCount = useMemo(
    () =>
      positions.filter((p) => p.profit - p.volume * (strategyParams.commissionPerLotDollars || 0) > 0).length,
    [positions, strategyParams.commissionPerLotDollars]
  );

  const basketProgressPercent = useMemo(() => {
    if (targetBasketDollars <= 0) return 0;
    return Math.min(100, Math.max(0, Number(((basketProfit / targetBasketDollars) * 100).toFixed(0))));
  }, [basketProfit, targetBasketDollars]);

  const liveCycleLotPreview = useMemo(() => {
    const liveEquity = broker ? broker.balance + basketProfit : 10000;
    const stopDist = Math.max(0.5, indicators.atrNow * strategyParams.stopLossATR);
    return calculateGoldLotSize({
      equity: liveEquity,
      riskPercent: strategyParams.riskPercent,
      portfolioRiskCapPercent: strategyParams.portfolioRiskCapPercent,
      openRiskDollars,
      stopDistDollars: stopDist,
      lotSizingMode: strategyParams.lotSizingMode,
      baseLotSize: strategyParams.baseLotSize,
      profitStepDollars: strategyParams.profitStepDollars,
      realizedProfitDollars: Math.max(0, dailyRealizedPnl),
      maxLot: strategyParams.maxLotSize,
    });
  }, [broker, basketProfit, indicators.atrNow, strategyParams, openRiskDollars, dailyRealizedPnl]);

  const circuitBreakerRemainingSec =
    breakerUntilMs > Date.now() ? Math.ceil((breakerUntilMs - Date.now()) / 1000) : 0;

  // Live signal diagnostics for UI transparency
  const signalStatus = useMemo(
    () =>
      evaluateGoldEntrySignal({
        indicators,
        params: strategyParams,
        isMarketOpen: goldMarketSession.isOpen,
        spreadPoints,
        secondsSinceLastEntry:
          lastEntryMs > 0 ? (Date.now() - lastEntryMs) / 1000 : strategyParams.cooldownSeconds + 1,
        openPositionsCount: positions.length,
        openRiskDollars,
        accountEquity: broker ? broker.balance + basketProfit : 10000,
        dailyNetPnl,
        utcHour: new Date().getUTCHours(),
        isNewsBlocked: newsGuard.isHazardWindow && newsGuard.severity === 'HIGH_PAUSE',
        newsTitle: newsGuard.activeHazard?.title,
        htfAlignment,
        consecutiveLosses,
        circuitBreakerRemainingSec,
      }),
    [
      indicators,
      strategyParams,
      goldMarketSession.isOpen,
      spreadPoints,
      lastEntryMs,
      positions.length,
      openRiskDollars,
      broker,
      basketProfit,
      dailyNetPnl,
      newsGuard,
      htfAlignment,
      consecutiveLosses,
      circuitBreakerRemainingSec,
    ]
  );

  // Historical Backtest Simulator on live fetched OHLCV bars
  const backtestResult: GoldBacktestResult = useMemo(() => {
    const startBal = broker?.balance && broker.balance > 0 ? broker.balance : 10000;
    return runGoldHistoricalBacktest(liveBars, strategyParams, startBal);
  }, [liveBars, strategyParams, broker?.balance]);

  // Close all open positions (Basket liquidation or manual close)
  const handleCloseAllPositions = useCallback(
    async (reason?: string) => {
      const snapshot = positionsRef.current;
      if (snapshot.length === 0 || basketClosingRef.current) return;
      basketClosingRef.current = true;

      const serverOwned =
        daemonStateRef.current.activeBridge !== 'paper' ||
        daemonStateRef.current.serverRunning;

      if (serverOwned) {
        try {
          const res = await apiFetch('/api/ea/gold-daemon/close', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ticket: 'ALL', reason: reason || 'MANUAL_CLOSE' }),
          });
          if (res.ok) {
            const data = await res.json();
            if (data?.snapshot) applyDaemonSnapshot(data.snapshot);
            playAlertTone((data?.netPnl ?? 0) >= 0 ? 'profit' : 'order');
            setTimeout(() => {
              basketClosingRef.current = false;
            }, 400);
            return;
          }
        } catch {
          // fallback below only if local
        }
      }

      apiFetch('/api/ea/close-all', { method: 'POST' }).catch(() => {});

      const closeTime = new Date().toLocaleTimeString();
      const bookedProfit = Number(snapshot.reduce((sum, p) => sum + p.profit, 0).toFixed(2));

      const newlyClosed: ClosedGoldTrade[] = snapshot.map((pos) => ({
        id: `closed-${pos.ticket}-${Date.now()}`,
        ticket: pos.ticket,
        symbol: pos.symbol,
        type: pos.type,
        volume: pos.volume,
        openPrice: pos.openPrice,
        closePrice: pos.currentPrice,
        sl: pos.sl,
        tp: pos.tp,
        profit: pos.profit,
        exitReason: reason && !reason.toLowerCase().includes('manual') ? 'BASKET_CLOSE' : 'MANUAL_CLOSE',
        openTime: pos.openTime,
        closeTime,
      }));

      setClosedTrades((prev) => [...newlyClosed, ...prev].slice(0, 150));
      setBroker((prev) => {
        if (!prev) return null;
        const newBal = Number((prev.balance + bookedProfit).toFixed(2));
        return { ...prev, balance: newBal, equity: newBal, margin: 0, freeMargin: newBal, marginLevel: 0 };
      });
      setPositions([]);
      basketPeakNetRef.current = 0;
      playAlertTone(bookedProfit >= 0 ? 'profit' : 'order');
      addLog(
        `[BASKET CLOSE] ${reason || 'Manual Close All'} -> Realized ${
          bookedProfit >= 0 ? `+$${bookedProfit.toFixed(2)}` : `-$${Math.abs(bookedProfit).toFixed(2)}`
        } across ${snapshot.length} trade(s).`,
        bookedProfit >= 0 ? 'profit' : 'alert'
      );

      setTimeout(() => {
        basketClosingRef.current = false;
      }, 400);
    },
    [addLog, playAlertTone, applyDaemonSnapshot]
  );

  // Check Basket Profit Target immediately for offline browser-only fallback mode
  useEffect(() => {
    const serverOwned =
      daemonState.activeBridge !== 'paper' ||
      daemonState.serverRunning;
    if (serverOwned) return;
    if (!isBotRunning || !broker || positions.length === 0 || basketClosingRef.current) return;
    if (basketEval.shouldClose) {
      handleCloseAllPositions(basketEval.reason);
    }
  }, [basketEval, positions.length, isBotRunning, broker, handleCloseAllPositions, daemonState.activeBridge, daemonState.serverRunning]);

  // Evaluate Entry Signal & Execute Cycle Entries (browser fallback when server daemon is not authoritative)
  const lastAutoScanMsRef = useRef<number>(0);

  const evaluateBarCloseSignal = useCallback(
    (logIfBlocked = false) => {
      const serverOwned =
        daemonStateRef.current.activeBridge !== 'paper' ||
        daemonStateRef.current.serverRunning;
      if (serverOwned) return;

      const p = paramsRef.current;
      const b = brokerRef.current;
      const ind = indicatorsRef.current;
      if (!isBotRunningRef.current) return;
      if (!b) {
        if (logIfBlocked) {
          addLog('[BROKER REQUIRED] Connect a Broker / MT5 / Bridge account to execute automated entries.', 'alert');
        }
        return;
      }

      const currentOpen = positionsRef.current;
      const liveEquity = b.balance + currentOpen.reduce((s, pos) => s + pos.profit, 0);
      const openRisk = calculateOpenGoldRiskDollars(currentOpen);
      const secSinceEntry =
        lastEntryMsRef.current > 0 ? (Date.now() - lastEntryMsRef.current) / 1000 : p.cooldownSeconds + 1;
      const ng = newsGuardRef.current;
      const breakerRem =
        breakerUntilMsRef.current > Date.now()
          ? Math.ceil((breakerUntilMsRef.current - Date.now()) / 1000)
          : 0;

      const evalRes = evaluateGoldEntrySignal({
        indicators: ind,
        params: p,
        isMarketOpen: getMarketSession('METALS').isOpen,
        spreadPoints: spreadPtsRef.current,
        secondsSinceLastEntry: secSinceEntry,
        openPositionsCount: currentOpen.length,
        openRiskDollars: openRisk,
        accountEquity: liveEquity,
        dailyNetPnl: dailyNetPnlRef.current,
        utcHour: new Date().getUTCHours(),
        isNewsBlocked: ng.isHazardWindow && ng.severity === 'HIGH_PAUSE',
        newsTitle: ng.activeHazard?.title,
        htfAlignment: htfAlignmentRef.current,
        consecutiveLosses: consecutiveLossesRef.current,
        circuitBreakerRemainingSec: breakerRem,
      });

      if (evalRes.blockedBy === 'DAILY_LOSS_CAP') {
        localRunIntentRef.current = false;
        sessionGoldBotRunning = false;
        isBotRunningRef.current = false;
        writeStoredGoldBotRunning(false);
        setIsBotRunning(false);
        setDailyLossTripped(true);
        addLog(`[PROP GUARD] ${evalRes.reason} Bot paused automatically.`, 'alert');
        return;
      }

      if (evalRes.signal === 'NONE') {
        if (logIfBlocked || (evalRes.blockedBy && evalRes.blockedBy !== 'NO_CROSSOVER' && evalRes.blockedBy !== 'CYCLE_LOCKED')) {
          addLog(`[FILTER] ${evalRes.reason}`, 'info');
        }
        return;
      }

    const type = evalRes.signal;
    const levels = buildGoldOrderLevels({
      type,
      bid: bidRef.current,
      ask: askRef.current,
      atr: ind.atrNow,
      stopLossATR: p.stopLossATR,
      takeProfitATR: p.takeProfitATR,
      decimals: 3,
    });

    const slotsAvailable = Math.max(0, Math.min(p.maxEntriesPerSignal, p.maxPositionsPerSymbol - currentOpen.length));
    let runningOpenRisk = openRisk;
    const openedPositions: GoldPosition[] = [];

    for (let i = 0; i < slotsAvailable; i++) {
      const sizing = calculateGoldLotSize({
        equity: liveEquity,
        riskPercent: p.riskPercent,
        portfolioRiskCapPercent: p.portfolioRiskCapPercent,
        openRiskDollars: runningOpenRisk,
        stopDistDollars: levels.stopDist,
        lotSizingMode: p.lotSizingMode,
        baseLotSize: p.baseLotSize,
        profitStepDollars: p.profitStepDollars,
        realizedProfitDollars: Math.max(0, dailyRealizedPnlRef.current),
        maxLot: p.maxLotSize,
      });
      if (sizing.lot <= 0) {
        addLog('[RISK CAP] Remaining portfolio risk budget exhausted.', 'alert');
        break;
      }

      const ticket = 940000 + ((Date.now() + i) % 80000);
      const pos: GoldPosition = {
        ticket,
        symbol: p.goldSymbol || 'XAUUSD',
        type,
        volume: sizing.lot,
        openPrice: levels.entryPrice,
        currentPrice: levels.entryPrice,
        sl: levels.sl,
        tp: levels.tp,
        trailingSl: levels.sl,
        profit: 0,
        openTime: new Date().toLocaleTimeString(),
        openedAtMs: Date.now(),
        breakEvenMoved: false,
      };
      openedPositions.push(pos);
      runningOpenRisk += sizing.tradeRiskDollars;

      apiFetch('/api/ea/queue-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: type,
          symbol: p.goldSymbol || 'XAUUSD',
          volume: sizing.lot,
          openPrice: levels.entryPrice,
          sl: levels.sl,
          tp: levels.tp,
          magic: p.magicNumber,
          ticket,
        }),
      }).catch(() => {});
    }

    if (openedPositions.length > 0) {
      const nowMs = Date.now();
      lastEntryMsRef.current = nowMs;
      setLastEntryMs(nowMs);
      setPositions((prev) => [...openedPositions, ...prev]);
      playAlertTone('order');
      addLog(
        `[SIGNAL] ${type} x${openedPositions.length} (${openedPositions[0].volume.toFixed(2)} lots) @ $${levels.entryPrice.toFixed(
          3
        )} | SL $${levels.sl.toFixed(3)} · TP $${levels.tp.toFixed(3)} — ${evalRes.reason}`,
        'trade'
      );
    }
  }, [addLog, playAlertTone]);

  // -------------------------------------------------------------------------
  // 5. DETERMINISTIC 500MS HFT TICKER & LOCAL FALLBACK ENGINE LOOP
  // -------------------------------------------------------------------------
  const prevTimerRef = useRef<number>(getUtcBarRemainingSeconds(TV_TO_HISTORY_TF[tvInterval] || '1m'));

  useEffect(() => {
    const tickInterval = setInterval(() => {
      const apiTf = TV_TO_HISTORY_TF[tvInterval] || '1m';
      const remainingSec = getUtcBarRemainingSeconds(apiTf);
      setBarTimerSeconds(remainingSec);

      // Update cooldown readout cleanly
      const cdTarget = paramsRef.current.cooldownSeconds;
      if (lastEntryMsRef.current > 0) {
        const elapsed = (Date.now() - lastEntryMsRef.current) / 1000;
        setCooldownRemaining(elapsed < cdTarget ? Math.ceil(cdTarget - elapsed) : 0);
      } else {
        setCooldownRemaining(0);
      }

      const session = getMarketSession('METALS');
      if (!session.isOpen) return;

      const serverOwned =
        daemonStateRef.current.activeBridge !== 'paper' ||
        daemonStateRef.current.serverRunning;

      // Detect UTC bar rollover (timer wraps back up)
      if (remainingSec > prevTimerRef.current) {
        fetchGoldHistory(false);
        if (!serverOwned) evaluateBarCloseSignal(false);
        lastAutoScanMsRef.current = Date.now();
      } else if (
        !serverOwned &&
        isBotRunningRef.current &&
        paramsRef.current.entryMode === 'TREND_OR_CROSSOVER' &&
        positionsRef.current.length === 0 &&
        Date.now() - lastAutoScanMsRef.current >= 2000
      ) {
        // High-frequency cycle mode: evaluate every 2s when flat instead of waiting 60s for candle close
        lastAutoScanMsRef.current = Date.now();
        evaluateBarCloseSignal(false);
      }
      prevTimerRef.current = remainingSec;

      if (serverOwned) return;

      // Update open positions cleanly at 500ms HFT tick speed only in offline browser-only fallback mode
      const currentPositions = positionsRef.current;
      if (currentPositions.length > 0 && !isMt5ActiveRef.current) {
        const bid = bidRef.current;
        const ask = askRef.current;
        const atr = indicatorsRef.current.atrNow;
        const p = paramsRef.current;

        const nextPositions: GoldPosition[] = [];
        const closedBatch: ClosedGoldTrade[] = [];
        let realizedSum = 0;

        for (const pos of currentPositions) {
          const tickRes = evaluateGoldPositionTick(pos, bid, ask, atr, p, 3);
          if (tickRes.closed) {
            realizedSum += tickRes.closed.profit;
            closedBatch.push({
              id: `closed-${pos.ticket}-${Date.now()}`,
              ticket: pos.ticket,
              symbol: pos.symbol,
              type: pos.type,
              volume: pos.volume,
              openPrice: pos.openPrice,
              closePrice: tickRes.closed.closePrice,
              sl: pos.sl,
              tp: pos.tp,
              profit: tickRes.closed.profit,
              exitReason: tickRes.closed.exitReason,
              openTime: pos.openTime,
              closeTime: new Date().toLocaleTimeString(),
            });

            apiFetch('/api/ea/queue-order', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'CLOSE', symbol: pos.symbol, ticket: pos.ticket }),
            }).catch(() => {});

            const tag =
              tickRes.closed.exitReason === 'TP_HIT'
                ? '[TP HARVESTED]'
                : tickRes.closed.exitReason === 'TRAILING_SL'
                ? '[TRAILING STOP]'
                : tickRes.closed.exitReason === 'BREAK_EVEN'
                ? '[BREAK-EVEN EXIT]'
                : '[SL TRIGGERED]';

            addLog(
              `${tag} Ticket #${pos.ticket} closed @ $${tickRes.closed.closePrice.toFixed(3)} (${
                tickRes.closed.profit >= 0
                  ? `+$${tickRes.closed.profit.toFixed(2)}`
                  : `-$${Math.abs(tickRes.closed.profit).toFixed(2)}`
              })`,
              tickRes.closed.profit >= 0 ? 'profit' : 'alert'
            );
          } else {
            nextPositions.push(tickRes.updatedPosition);
          }
        }

        setPositions(nextPositions);

        if (closedBatch.length > 0) {
          setClosedTrades((prev) => [...closedBatch, ...prev].slice(0, 150));
          setBroker((b) =>
            b
              ? {
                  ...b,
                  balance: Number((b.balance + realizedSum).toFixed(2)),
                  equity: Number((b.balance + realizedSum).toFixed(2)),
                }
              : null
          );
          if (realizedSum > 0) playAlertTone('profit');
        }
      }
    }, 500);

    return () => clearInterval(tickInterval);
  }, [tvInterval, fetchGoldHistory, evaluateBarCloseSignal, addLog, playAlertTone]);

  // Manual One-Click Order Execution (routed through 24/7 server daemon / live broker bridge)
  const handleExecuteTrade = async (action: 'BUY' | 'SELL', lotOverride?: number) => {
    if (!goldMarketSession.isOpen) {
      addLog(`[MARKET CLOSED] XAU/USD is currently closed (${goldMarketSession.nextSessionText}).`, 'alert');
      return;
    }
    setIsDispatchingOrder(true);
    const lot = Number(Math.max(0.01, lotOverride || tradeLot || 0.01).toFixed(2));
    const levels = buildGoldOrderLevels({
      type: action,
      bid: bidPrice,
      ask: askPrice,
      atr: indicators.atrNow,
      stopLossATR: tradeSlPoints,
      takeProfitATR: tradeTpPoints,
      decimals: 3,
    });

    try {
      const res = await apiFetch('/api/ea/gold-daemon/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: action,
          lots: lot,
          sl: levels.sl,
          tp: levels.tp,
        }),
      });

      if (res.status === 401) {
        addLog('[AUTH REQUIRED] Sign in to execute orders via the 24/7 server engine or connected broker.', 'alert');
        return;
      }

      const data = await res.json();
      if (res.ok && data.success) {
        const nowMs = Date.now();
        lastEntryMsRef.current = nowMs;
        setLastEntryMs(nowMs);
        if (data.snapshot) applyDaemonSnapshot(data.snapshot);
        playAlertTone('order');
        if (!broker) {
          setBroker({
            brokerName: data.snapshot?.brokerEnvironment || '24/7 Server Paper Vault',
            server: 'Node Autonomous Daemon',
            loginId: 'SERVER-VAULT',
            accountType: 'DEMO',
            currency: 'USD',
            balance: Number(data.snapshot?.balance) || 10000,
            equity: Number(data.snapshot?.equity) || 10000,
            margin: 0,
            freeMargin: Number(data.snapshot?.equity) || 10000,
            marginLevel: 0,
            connectedAt: new Date().toLocaleTimeString(),
            pingMs: 4,
            bridge: data.snapshot?.activeBridge || 'paper',
          });
        }
      } else {
        addLog(`[ORDER REJECTED] ${data?.error || 'Broker rejected order.'}`, 'alert');
      }
    } catch (err: any) {
      addLog(`[EXECUTION ERROR] ${err.message || 'Network failure'}`, 'alert');
    } finally {
      setIsDispatchingOrder(false);
    }
  };

  // Close single position (routed through 24/7 server daemon / live broker bridge)
  const handleClosePosition = async (ticket: number) => {
    const target = positions.find((p) => p.ticket === ticket);
    if (!target) return;

    const serverOwned =
      daemonStateRef.current.activeBridge !== 'paper' ||
      daemonStateRef.current.serverRunning;

    if (serverOwned) {
      try {
        const res = await apiFetch('/api/ea/gold-daemon/close', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ticket, reason: 'MANUAL_CLOSE' }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.snapshot) applyDaemonSnapshot(data.snapshot);
          playAlertTone((data?.netPnl ?? 0) >= 0 ? 'profit' : 'order');
          return;
        }
      } catch {
        // fallback below
      }
    }

    apiFetch('/api/ea/queue-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CLOSE', symbol: target.symbol, ticket }),
    }).catch(() => {});

    const closedRecord: ClosedGoldTrade = {
      id: `closed-${target.ticket}-${Date.now()}`,
      ticket: target.ticket,
      symbol: target.symbol,
      type: target.type,
      volume: target.volume,
      openPrice: target.openPrice,
      closePrice: target.currentPrice,
      sl: target.sl,
      tp: target.tp,
      profit: target.profit,
      exitReason: 'MANUAL_CLOSE',
      openTime: target.openTime,
      closeTime: new Date().toLocaleTimeString(),
    };

    setClosedTrades((prev) => [closedRecord, ...prev].slice(0, 150));
    setBroker((prev) => {
      if (!prev) return null;
      const newBal = Number((prev.balance + target.profit).toFixed(2));
      return {
        ...prev,
        balance: newBal,
        equity: Number((newBal + (basketProfit - target.profit)).toFixed(2)),
      };
    });
    setPositions((prev) => prev.filter((p) => p.ticket !== ticket));
    addLog(
      `[MANUAL CLOSE] Ticket #${ticket} closed @ $${target.currentPrice.toFixed(3)} (${
        target.profit >= 0 ? `+$${target.profit.toFixed(2)}` : `-$${Math.abs(target.profit).toFixed(2)}`
      })`,
      target.profit >= 0 ? 'profit' : 'info'
    );
  };

  // Real Broker / Bridge Activation Handshake (zero raw password/key forms in browser)
  const handleConnectBroker = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnectError(null);
    setIsConnecting(true);

    try {
      if (connectMethod === 'oanda' || connectMethod === 'metaapi') {
        const res = await apiFetch('/api/broker/status');
        const data = await res.json();
        await refreshDaemonStatus();

        if (!res.ok) {
          setConnectError(data?.error || 'Sign in required to inspect live broker bridge status.');
          setIsConnecting(false);
          return;
        }

        const isConfigured = connectMethod === 'oanda' ? data.oandaConfigured : data.metaApiConfigured;
        if (!isConfigured) {
          setConnectError(
            connectMethod === 'oanda'
              ? 'OANDA Server Secrets not detected. Add OANDA_API_KEY, OANDA_ACCOUNT_ID, and OANDA_ENV in your server secrets, then click Verify.'
              : 'MetaApi Cloud Secrets not detected. Add METAAPI_TOKEN and METAAPI_ACCOUNT_ID in your server secrets, then click Verify.'
          );
          setIsConnecting(false);
          return;
        }

        if (data.errorDetail) {
          setConnectError(data.errorDetail);
          setIsConnecting(false);
          return;
        }

        const summary = data.accountSummary;
        const newAcc: BrokerAccount = {
          brokerName:
            connectMethod === 'oanda'
              ? `OANDA v20 (${String(data.oandaEnv || 'practice').toUpperCase()})`
              : String(summary?.environment || 'MetaApi Cloud MT5'),
          server: connectMethod === 'oanda' ? 'OANDA v20 REST + Stream' : 'MetaApi Cloud Gateway',
          loginId: summary?.maskedAccount || (connectMethod === 'oanda' ? 'OANDA-API' : 'METAAPI-MT5'),
          accountType: connectMethod === 'oanda' && data.oandaEnv === 'practice' ? 'DEMO' : 'LIVE',
          currency: (summary?.currency || 'USD') as 'USD' | 'EUR' | 'GBP' | 'KES',
          balance: Number(summary?.balance) || 0,
          equity: Number(summary?.equity || summary?.balance) || 0,
          margin: Number(summary?.marginUsed) || 0,
          freeMargin: Number(summary?.equity || summary?.balance) || 0,
          marginLevel: 0,
          connectedAt: new Date().toLocaleTimeString(),
          pingMs: connectMethod === 'oanda' ? 18 : 28,
          bridge: connectMethod,
        };
        setBroker(newAcc);
        setIsConnecting(false);
        setIsConnectModalOpen(false);
        playAlertTone('profit');
        addLog(`[BRIDGE LIVE] Verified ${newAcc.brokerName} (${newAcc.loginId}) · Equity: $${newAcc.equity.toFixed(2)}`, 'profit');
        return;
      }

      if (connectMethod === 'mt5_ea') {
        const cleanLogin = mt5LoginInput.trim() || 'MT5-Desktop';
        const bal = Math.max(10, Number(mt5BalInput) || 5000);
        const bridgeAccount: BrokerAccount = {
          brokerName: 'Desktop MetaTrader 5 EA',
          server: daemonState.mt5DesktopActive ? 'WebRequest Heartbeat LIVE' : 'WebRequest Ready (Attach .mq5)',
          loginId: cleanLogin,
          accountType: 'LIVE',
          currency: 'USD',
          balance: bal,
          equity: bal,
          margin: 0,
          freeMargin: bal,
          marginLevel: 0,
          connectedAt: new Date().toLocaleTimeString(),
          pingMs: 3,
          bridge: 'mt5_ea',
        };
        setBroker(bridgeAccount);
        setIsConnecting(false);
        setIsConnectModalOpen(false);
        playAlertTone('profit');
        addLog(`[MT5 BRIDGE] Desktop MT5 WebRequest Bridge armed (#${cleanLogin}). Attach Gold_Scalper_EA_MT5.mq5 in MetaTrader 5.`, 'profit');
        return;
      }

      // 24/7 Server Paper Vault
      const startBal = Math.max(50, Math.min(1000000, Number(paperVaultBalance) || 10000));
      const snapRes = await apiFetch('/api/ea/gold-daemon/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ params: strategyParams }),
      });
      const snapData = snapRes.ok ? await snapRes.json() : null;
      if (snapData) applyDaemonSnapshot(snapData);

      const vaultAccount: BrokerAccount = {
        brokerName: '24/7 Server Paper Vault',
        server: 'Node Autonomous Engine',
        loginId: 'SERVER-VAULT',
        accountType: 'DEMO',
        currency: 'USD',
        balance: typeof snapData?.balance === 'number' ? snapData.balance : startBal,
        equity: typeof snapData?.equity === 'number' ? snapData.equity : startBal,
        margin: 0,
        freeMargin: typeof snapData?.equity === 'number' ? snapData.equity : startBal,
        marginLevel: 0,
        connectedAt: new Date().toLocaleTimeString(),
        pingMs: 2,
        bridge: snapRes.ok ? 'paper' : undefined,
      };
      setBroker(vaultAccount);
      setIsConnecting(false);
      setIsConnectModalOpen(false);
      playAlertTone('profit');
      addLog(`[SERVER VAULT] Activated 24/7 Server Paper execution with realistic commission & slippage ($${vaultAccount.balance.toFixed(2)}).`, 'profit');
    } catch (err: any) {
      setConnectError(`Verification failed: ${err.message || 'Network error'}`);
      setIsConnecting(false);
    }
  };

  const handleSyncBalance = async () => {
    if (!broker) return;
    setIsSyncingBalance(true);
    try {
      await refreshDaemonStatus();
      addLog(`[SYNC] Broker & 24/7 Daemon state synced ($${broker.equity.toFixed(2)} ${broker.currency} · ${daemonState.activeBridge.toUpperCase()}).`, 'info');
    } catch {
      // silent
    } finally {
      setIsSyncingBalance(false);
    }
  };

  const handleDisconnectBroker = async () => {
    manualControlTimestampRef.current = Date.now();
    await apiFetch('/api/ea/gold-daemon/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'STOP' }),
    }).catch(() => {});
    localRunIntentRef.current = false;
    sessionGoldBotRunning = false;
    isBotRunningRef.current = false;
    writeStoredGoldBotRunning(false);
    setIsBotRunning(false);
    setBroker(null);
    localStorage.removeItem('njia_gold_scalper_broker');
    addLog('[BROKER] Execution bridge disconnected and daemon disarmed.', 'alert');
  };

  const toggleBotRunning = async () => {
    manualControlTimestampRef.current = Date.now();
    if (isBotRunning) {
      localRunIntentRef.current = false;
      sessionGoldBotRunning = false;
      isBotRunningRef.current = false;
      writeStoredGoldBotRunning(false);
      setIsBotRunning(false);
      try {
        const res = await apiFetch('/api/ea/gold-daemon/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'STOP' }),
        });
        if (res.ok) {
          const snap = await res.json();
          applyDaemonSnapshot(snap);
        }
      } catch {
        // ignore
      }
      addLog('[CONTROL] Gold Scalper EA paused on both terminal and 24/7 server daemon.', 'alert');
    } else {
      if (dailyLossTripped) {
        addLog('[PROP GUARD] Reset the Daily Drawdown Guard before re-arming the bot.', 'alert');
        return;
      }
      if (!broker && !daemonState.oandaConfigured && !daemonState.metaApiConfigured && !daemonState.mt5DesktopActive) {
        addLog('[BRIDGE REQUIRED] Choose a live broker bridge (OANDA / MetaApi / Desktop MT5) or 24/7 Server Paper Vault.', 'alert');
        setConnectError(null);
        setIsConnectModalOpen(true);
        return;
      }

      lastServerRearmAttemptRef.current = 0;
      localRunIntentRef.current = true;
      sessionGoldBotRunning = true;
      isBotRunningRef.current = true;
      writeStoredGoldBotRunning(true);
      setIsBotRunning(true);
      playAlertTone('start');

      try {
        const res = await apiFetch('/api/ea/gold-daemon/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'START', params: strategyParams }),
        });
        if (res.status === 401) {
          addLog('[AUTH NOTE] Local offline mode armed — sign in anytime to sync 24/7 background server execution.', 'info');
          setTimeout(() => {
            lastAutoScanMsRef.current = Date.now();
            evaluateBarCloseSignal(true);
          }, 60);
          return;
        }
        if (res.ok) {
          const snap = await res.json();
          applyDaemonSnapshot(snap);
          addLog(
            `[24/7 SERVER ARMED] Autonomous Gold Daemon active on ${strategyParams.goldSymbol} (${String(snap.activeBridge || daemonState.activeBridge).toUpperCase()}) · Runs even if browser closes.`,
            'trade'
          );
          return;
        }
      } catch {
        // fallback if local
      }

      setTimeout(() => {
        lastAutoScanMsRef.current = Date.now();
        evaluateBarCloseSignal(true);
      }, 60);
    }
  };

  useEffect(() => {
    const onBotControl = (e: Event) => {
      const detail = (e as CustomEvent).detail as { target?: string; action?: string } | undefined;
      if (!detail) return;
      const target = String(detail.target || 'ALL').toUpperCase();
      if (target !== 'ALL' && target !== 'GOLD_SCALPER') return;
      const shouldRun = detail.action === 'START';
      if (sessionGoldBotRunning === shouldRun) return;
      localRunIntentRef.current = shouldRun;
      sessionGoldBotRunning = shouldRun;
      isBotRunningRef.current = shouldRun;
      writeStoredGoldBotRunning(shouldRun);
      setIsBotRunning(shouldRun);
      addLog(
        shouldRun
          ? '[VOICE] Gold Scalper EA armed via Mullah Copilot.'
          : '[VOICE] Gold Scalper EA paused via Mullah Copilot.',
        shouldRun ? 'trade' : 'alert'
      );
    };
    window.addEventListener('njia-bot-control', onBotControl);
    return () => window.removeEventListener('njia-bot-control', onBotControl);
  }, [addLog]);

  // Synchronized MQL5 Source Code Generator
  const generatedMql5Code = useMemo(() => {
    const activeMqlTf = TV_TO_MQL5_TF[tvInterval] || 'PERIOD_M1';
    return `//+------------------------------------------------------------------+
//| GOLD SCALPER EA - MT5 (Pro Cycle HFT Edition v4.50 Two-Way)      |
//| Dedicated XAU/USD Cycle-Basket Scalping EA                       |
//| EMA ${strategyParams.fastEMA}/${strategyParams.slowEMA} + M5 HTF + ADX(${strategyParams.minAdxTrend}) + Anti-Chase(${strategyParams.maxEmaExtensionATR.toFixed(1)}x) + ATR(${strategyParams.atrPeriod})     |
//| +0.01 Profit-Step + Lot-Scaled Basket Trail + Full 2-Way Bridge  |
//+------------------------------------------------------------------+
#property strict
#property version "4.50"

#include <Trade/Trade.mqh>
CTrade trade;

//====================================================================
// INPUT SETTINGS
//====================================================================
input string          InpGoldSymbol               = "${strategyParams.goldSymbol}";
input ENUM_TIMEFRAMES InpTimeframe                = ${activeMqlTf};
input ulong           InpMagicNumber              = ${strategyParams.magicNumber};
input int             InpTimerSeconds             = 1;
input int             InpCooldownSeconds          = ${strategyParams.cooldownSeconds};

// Profit-Step Lot Compounding, Risk, Cycle Lock & Prop-Firm Guards
input bool            InpUseProfitStepCompounding = ${strategyParams.lotSizingMode === 'PROFIT_STEP_001'};
input double          InpBaseLotSize              = ${strategyParams.baseLotSize.toFixed(2)};
input double          InpProfitStepDollars        = ${strategyParams.profitStepDollars.toFixed(2)};
input double          InpMaxLotSize               = ${strategyParams.maxLotSize.toFixed(2)};
input double          InpRiskPercent              = ${strategyParams.riskPercent.toFixed(1)};
input double          InpPortfolioRiskCapPercent  = ${strategyParams.portfolioRiskCapPercent.toFixed(1)};
input double          InpMaxDailyLossPercent      = ${strategyParams.maxDailyLossPercent.toFixed(1)};
input bool            InpCycleLockUntilFlat       = ${strategyParams.cycleLockUntilFlat};
input int             InpMaxPositionsPerSymbol    = ${strategyParams.maxPositionsPerSymbol};
input int             InpMaxEntriesPerSignal      = ${strategyParams.maxEntriesPerSignal};

// Session, Spread, Anti-Chop & Anti-Chase Filters
input bool            InpLondonNyKillzoneOnly     = ${strategyParams.sessionMode === 'LONDON_NY_KILLZONE'};
input bool            InpAllowTrendContinuation   = ${strategyParams.entryMode === 'TREND_OR_CROSSOVER'};
input int             InpMaxSpreadPoints          = ${strategyParams.maxSpreadPoints};
input int             InpSlippagePoints           = ${strategyParams.slippagePoints};
input double          InpMinAdxTrend              = ${strategyParams.minAdxTrend.toFixed(1)};
input double          InpMaxEmaExtensionATR       = ${strategyParams.maxEmaExtensionATR.toFixed(1)};
input bool            InpRequireHtfTrend          = ${strategyParams.requireHtfTrend};

// Strategy Indicators
input int             InpFastEMA                  = ${strategyParams.fastEMA};
input int             InpSlowEMA                  = ${strategyParams.slowEMA};
input int             InpRSIPeriod                = ${strategyParams.rsiPeriod};
input double          InpBuyRSI                   = ${strategyParams.buyRSI.toFixed(1)};
input double          InpSellRSI                  = ${strategyParams.sellRSI.toFixed(1)};
input int             InpATRPeriod                = ${strategyParams.atrPeriod};
input double          InpStopLossATR              = ${strategyParams.stopLossATR.toFixed(1)};
input double          InpTakeProfitATR            = ${strategyParams.takeProfitATR.toFixed(1)};

// Break-Even, Trailing Stop, Smart Basket Trailing & Escape Guards
input bool            InpUseBreakEven             = ${strategyParams.useBreakEven};
input double          InpBreakEvenTriggerR        = ${strategyParams.breakEvenTriggerR.toFixed(1)};
input bool            InpUseTrailingStop          = ${strategyParams.useTrailingStop};
input double          InpTrailingATR              = ${strategyParams.trailingATR.toFixed(1)};
input bool            InpInstantAllGreenClose     = ${strategyParams.basketCloseMode === 'INSTANT_ALL_GREEN_USD'};
input double          InpInstantAllGreenMinUsd    = ${strategyParams.instantAllGreenMinDollars.toFixed(2)};
input double          InpBasketProfitPerLot       = ${strategyParams.basketProfitPerLotDollars.toFixed(2)};
input bool            InpUseBasketTrailing        = ${strategyParams.useBasketTrailing};
input double          InpBasketTrailKeepPct       = ${strategyParams.basketTrailKeepPercent.toFixed(0)};
input double          InpCommissionPerLot         = ${strategyParams.commissionPerLotDollars.toFixed(2)};
input int             InpMaxCycleHoldMinutes      = ${strategyParams.maxCycleHoldMinutes};
input bool            InpCloseOnHtfFlip           = ${strategyParams.closeOnHtfFlip};
input double          InpBasketProfitPercent      = ${strategyParams.basketProfitPercent.toFixed(1)};
input bool            InpRequireAllTradesProfitable = ${strategyParams.requireAllTradesProfitable};

// Web Dashboard Full Two-Way Live Bridge
input bool            InpEnableWebBridge          = true;
input string          InpBridgeUrl                = "${
      typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3000'
    }/api/ea/webrequest";
input string          InpBridgeSecret             = "";

//====================================================================
// GLOBAL VARIABLES
//====================================================================
int fastEMAHandle = INVALID_HANDLE;
int slowEMAHandle = INVALID_HANDLE;
int htfFastHandle = INVALID_HANDLE;
int htfSlowHandle = INVALID_HANDLE;
int rsiHandle     = INVALID_HANDLE;
int atrHandle     = INVALID_HANDLE;
int adxHandle     = INVALID_HANDLE;
datetime lastBarTime   = 0;
datetime lastEntryTime = 0;
double   dayStartEquity = 0.0;
double   sessionStartBalance = 0.0;
double   basketPeakNetProfit = 0.0;
int      currentUtcDay  = -1;
string   goldSymbol;

int OnInit()
{
   goldSymbol = InpGoldSymbol;
   if(!SymbolSelect(goldSymbol, true))
      return INIT_FAILED;

   fastEMAHandle = iMA(goldSymbol, InpTimeframe, InpFastEMA, 0, MODE_EMA, PRICE_CLOSE);
   slowEMAHandle = iMA(goldSymbol, InpTimeframe, InpSlowEMA, 0, MODE_EMA, PRICE_CLOSE);
   htfFastHandle = iMA(goldSymbol, PERIOD_M5, InpFastEMA, 0, MODE_EMA, PRICE_CLOSE);
   htfSlowHandle = iMA(goldSymbol, PERIOD_M5, InpSlowEMA, 0, MODE_EMA, PRICE_CLOSE);
   rsiHandle     = iRSI(goldSymbol, InpTimeframe, InpRSIPeriod, PRICE_CLOSE);
   atrHandle     = iATR(goldSymbol, InpTimeframe, InpATRPeriod);
   adxHandle     = iADX(goldSymbol, InpTimeframe, 14);

   if(fastEMAHandle == INVALID_HANDLE || slowEMAHandle == INVALID_HANDLE || htfFastHandle == INVALID_HANDLE || htfSlowHandle == INVALID_HANDLE || rsiHandle == INVALID_HANDLE || atrHandle == INVALID_HANDLE || adxHandle == INVALID_HANDLE)
      return INIT_FAILED;

   trade.SetExpertMagicNumber(InpMagicNumber);
   trade.SetDeviationInPoints(InpSlippagePoints);
   trade.SetTypeFillingBySymbol(goldSymbol);
   dayStartEquity = AccountInfoDouble(ACCOUNT_EQUITY);
   sessionStartBalance = AccountInfoDouble(ACCOUNT_BALANCE);

   EventSetTimer(MathMax(1, InpTimerSeconds));
   Print("GOLD SCALPER EA v4.40 Pro Cycle initialized on ", goldSymbol);
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   if(fastEMAHandle != INVALID_HANDLE) IndicatorRelease(fastEMAHandle);
   if(slowEMAHandle != INVALID_HANDLE) IndicatorRelease(slowEMAHandle);
   if(htfFastHandle != INVALID_HANDLE) IndicatorRelease(htfFastHandle);
   if(htfSlowHandle != INVALID_HANDLE) IndicatorRelease(htfSlowHandle);
   if(rsiHandle     != INVALID_HANDLE) IndicatorRelease(rsiHandle);
   if(atrHandle     != INVALID_HANDLE) IndicatorRelease(atrHandle);
   if(adxHandle     != INVALID_HANDLE) IndicatorRelease(adxHandle);
}

void OnTick()
{
   // Tick-speed instant basket liquidation & trailing protection
   ManageBreakEvenAndTrailingStops();
   CheckBasketProfit();
}

void OnTimer()
{
   MqlDateTime dt;
   TimeToStruct(TimeGMT(), dt);
   if(dt.day_of_year != currentUtcDay)
   {
      currentUtcDay = dt.day_of_year;
      dayStartEquity = AccountInfoDouble(ACCOUNT_EQUITY);
   }

   ManageBreakEvenAndTrailingStops();
   CheckBasketProfit();

   if(InpEnableWebBridge)
      SyncWithWebBridge();

   if(IsNewBar())
      CheckTradingSignal(dt.hour);
}

bool IsNewBar()
{
   datetime currentBar = iTime(goldSymbol, InpTimeframe, 0);
   if(currentBar == 0 || currentBar == lastBarTime) return false;
   lastBarTime = currentBar;
   return true;
}

void CheckTradingSignal(int utcHour)
{
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED)) return;
   if(InpLondonNyKillzoneOnly && (utcHour < 7 || utcHour > 20)) return;
   if(InpCycleLockUntilFlat && CountGoldPositions() > 0) return;
   if(TimeCurrent() - lastEntryTime < InpCooldownSeconds) return;

   double eq = AccountInfoDouble(ACCOUNT_EQUITY);
   if(dayStartEquity > 0 && ((dayStartEquity - eq) / dayStartEquity) * 100.0 >= InpMaxDailyLossPercent)
   {
      Print("Daily Prop Loss Cap reached. Halting entries.");
      return;
   }

   MqlTick tick;
   if(!SymbolInfoTick(goldSymbol, tick)) return;
   double point = SymbolInfoDouble(goldSymbol, SYMBOL_POINT);
   if(point <= 0) return;

   double spreadDollars = tick.ask - tick.bid;
   if((spreadDollars * 100.0) > InpMaxSpreadPoints) return;

   double fastBuf[], slowBuf[], htfFast[], htfSlow[], rsiBuf[], atrBuf[], adxBuf[];
   ArraySetAsSeries(fastBuf, true); ArraySetAsSeries(slowBuf, true);
   ArraySetAsSeries(htfFast, true); ArraySetAsSeries(htfSlow, true);
   ArraySetAsSeries(rsiBuf, true);  ArraySetAsSeries(atrBuf, true);
   ArraySetAsSeries(adxBuf, true);

   if(CopyBuffer(fastEMAHandle, 0, 0, 3, fastBuf) < 3) return;
   if(CopyBuffer(slowEMAHandle, 0, 0, 3, slowBuf) < 3) return;
   if(CopyBuffer(htfFastHandle, 0, 0, 2, htfFast) < 2) return;
   if(CopyBuffer(htfSlowHandle, 0, 0, 2, htfSlow) < 2) return;
   if(CopyBuffer(rsiHandle, 0, 0, 3, rsiBuf) < 3) return;
   if(CopyBuffer(atrHandle, 0, 0, 3, atrBuf) < 3) return;
   if(CopyBuffer(adxHandle, 0, 0, 2, adxBuf) < 2) return;

   if(InpMinAdxTrend > 0.0 && adxBuf[1] < InpMinAdxTrend) return;
   double atr = atrBuf[1];
   if(atr <= 0) return;

   bool buyCross  = fastBuf[2] <= slowBuf[2] && fastBuf[1] > slowBuf[1];
   bool sellCross = fastBuf[2] >= slowBuf[2] && fastBuf[1] < slowBuf[1];
   if(InpMaxEmaExtensionATR > 0.0 && !buyCross && !sellCross)
   {
      double distAtr = MathAbs(tick.bid - fastBuf[1]) / atr;
      if(distAtr > InpMaxEmaExtensionATR) return;
   }
   bool buySignal  = (buyCross || (InpAllowTrendContinuation && fastBuf[1] > slowBuf[1])) && rsiBuf[1] >= InpBuyRSI;
   bool sellSignal = (sellCross || (InpAllowTrendContinuation && fastBuf[1] < slowBuf[1])) && rsiBuf[1] <= InpSellRSI;
   if(InpRequireHtfTrend)
   {
      if(buySignal && htfFast[1] <= htfSlow[1]) buySignal = false;
      if(sellSignal && htfFast[1] >= htfSlow[1]) sellSignal = false;
   }
   if(!buySignal && !sellSignal) return;

   int digits = (int)SymbolInfoInteger(goldSymbol, SYMBOL_DIGITS);
   double stopDistance = MathMax(atr * InpStopLossATR, (double)SymbolInfoInteger(goldSymbol, SYMBOL_TRADE_STOPS_LEVEL) * point + point);
   double tpDistance = MathMin(atr * InpTakeProfitATR, stopDistance * 5.0);

   int opened = 0;
   for(int i = 0; i < InpMaxEntriesPerSignal; i++)
   {
      if(CountGoldPositions() >= InpMaxPositionsPerSymbol) break;
      double currentRisk = CalculateOpenRisk();
      double remainingRisk = (eq * InpPortfolioRiskCapPercent / 100.0) - currentRisk;
      if(remainingRisk <= 0) break;

      double tradeRisk = InpUseProfitStepCompounding ? remainingRisk : MathMin(eq * InpRiskPercent / 100.0, remainingRisk);
      double vol = CalculateLotSize(tradeRisk, stopDistance);
      if(vol <= 0) break;

      bool ok = buySignal
         ? trade.Buy(vol, goldSymbol, tick.ask, NormalizeDouble(tick.ask - stopDistance, digits), NormalizeDouble(tick.ask + tpDistance, digits), "Gold Scalper Cycle Buy")
         : trade.Sell(vol, goldSymbol, tick.bid, NormalizeDouble(tick.bid + stopDistance, digits), NormalizeDouble(tick.bid - tpDistance, digits), "Gold Scalper Cycle Sell");
      if(ok) opened++; else break;
   }
   if(opened > 0) lastEntryTime = TimeCurrent();
}

double CalculateLotSize(double tradeRisk, double stopDistance)
{
   double tv = SymbolInfoDouble(goldSymbol, SYMBOL_TRADE_TICK_VALUE);
   double ts = SymbolInfoDouble(goldSymbol, SYMBOL_TRADE_TICK_SIZE);
   double minLot = SymbolInfoDouble(goldSymbol, SYMBOL_VOLUME_MIN);
   double maxBrokerLot = SymbolInfoDouble(goldSymbol, SYMBOL_VOLUME_MAX);
   double step = SymbolInfoDouble(goldSymbol, SYMBOL_VOLUME_STEP);
   if(ts <= 0 || tv <= 0 || stopDistance <= 0) return minLot;
   double lossPerLot = (stopDistance / ts) * tv;
   if(lossPerLot <= 0) return minLot;

   if(InpUseProfitStepCompounding)
   {
      double netProfit = MathMax(0.0, AccountInfoDouble(ACCOUNT_BALANCE) - sessionStartBalance);
      int completedSteps = (int)MathFloor(netProfit / MathMax(1.0, InpProfitStepDollars));
      double targetLot = MathMin(InpMaxLotSize, MathMax(minLot, InpBaseLotSize) + completedSteps * 0.01);
      double capLots = MathFloor((tradeRisk / lossPerLot) / step) * step;
      double lots = MathMin(MathMin(targetLot, capLots), maxBrokerLot);
      if(lots < minLot) return 0.0;
      return NormalizeDouble(MathFloor(lots / step) * step, 2);
   }

   double lots = MathFloor((tradeRisk / lossPerLot) / step) * step;
   return MathMax(minLot, MathMin(MathMin(maxBrokerLot, InpMaxLotSize), lots));
}

double CalculateOpenRisk()
{
   double total = 0.0;
   double tv = SymbolInfoDouble(goldSymbol, SYMBOL_TRADE_TICK_VALUE);
   double ts = SymbolInfoDouble(goldSymbol, SYMBOL_TRADE_TICK_SIZE);
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk <= 0 || PositionGetString(POSITION_SYMBOL) != goldSymbol || PositionGetInteger(POSITION_MAGIC) != (long)InpMagicNumber) continue;
      double openP = PositionGetDouble(POSITION_PRICE_OPEN);
      double sl = PositionGetDouble(POSITION_SL);
      double vol = PositionGetDouble(POSITION_VOLUME);
      long t = PositionGetInteger(POSITION_TYPE);
      if(sl > 0 && ts > 0 && tv > 0)
      {
         double dist = (t == POSITION_TYPE_BUY) ? (openP - sl) : (sl - openP);
         if(dist > 0) total += (dist / ts) * tv * vol;
      }
   }
   return total;
}

int CountGoldPositions()
{
   int cnt = 0;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk > 0 && PositionGetString(POSITION_SYMBOL) == goldSymbol && PositionGetInteger(POSITION_MAGIC) == (long)InpMagicNumber) cnt++;
   }
   return cnt;
}

void ManageBreakEvenAndTrailingStops()
{
   double atrBuf[]; ArraySetAsSeries(atrBuf, true);
   if(CopyBuffer(atrHandle, 0, 0, 2, atrBuf) < 2 || atrBuf[1] <= 0) return;
   double trailDist = atrBuf[1] * InpTrailingATR;
   int digits = (int)SymbolInfoInteger(goldSymbol, SYMBOL_DIGITS);
   double pt = SymbolInfoDouble(goldSymbol, SYMBOL_POINT);

   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk <= 0 || PositionGetString(POSITION_SYMBOL) != goldSymbol || PositionGetInteger(POSITION_MAGIC) != (long)InpMagicNumber) continue;
      long posType = PositionGetInteger(POSITION_TYPE);
      double openP = PositionGetDouble(POSITION_PRICE_OPEN);
      double curSL = PositionGetDouble(POSITION_SL);
      double curTP = PositionGetDouble(POSITION_TP);
      double curP  = PositionGetDouble(POSITION_PRICE_CURRENT);

      if(InpUseBreakEven && curSL > 0)
      {
         double risk = MathAbs(openP - curSL);
         double gain = (posType == POSITION_TYPE_BUY) ? (curP - openP) : (openP - curP);
         if(risk > 0 && gain >= risk * InpBreakEvenTriggerR)
         {
            double beBuffer = MathMax(0.15, (InpCommissionPerLot / 100.0) + 0.09);
            double beSL = NormalizeDouble((posType == POSITION_TYPE_BUY) ? openP + beBuffer : openP - beBuffer, digits);
            if((posType == POSITION_TYPE_BUY && curSL < beSL && beSL < curP) || (posType == POSITION_TYPE_SELL && curSL > beSL && beSL > curP))
            {
               trade.PositionModify(tk, beSL, curTP);
               curSL = beSL;
            }
         }
      }

      if(InpUseTrailingStop)
      {
         if(posType == POSITION_TYPE_BUY)
         {
            double ns = NormalizeDouble(curP - trailDist, digits);
            if(ns > curSL + pt && ns < curP) trade.PositionModify(tk, ns, curTP);
         }
         else
         {
            double ns = NormalizeDouble(curP + trailDist, digits);
            if((curSL == 0 || ns < curSL - pt) && ns > curP) trade.PositionModify(tk, ns, curTP);
         }
      }
   }
}

void CheckBasketProfit()
{
   double netSum = 0.0; double totalLots = 0.0; int cnt = 0; bool allGreen = true;
   datetime earliestOpen = TimeCurrent(); long firstType = -1;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk <= 0 || PositionGetString(POSITION_SYMBOL) != goldSymbol || PositionGetInteger(POSITION_MAGIC) != (long)InpMagicNumber) continue;
      double vol = PositionGetDouble(POSITION_VOLUME);
      double comm = PositionGetDouble(POSITION_COMMISSION);
      if(comm == 0.0) comm = -(vol * InpCommissionPerLot);
      double pNet = PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP) + comm;
      netSum += pNet; totalLots += vol; cnt++;
      if(pNet <= 0.0) allGreen = false;
      datetime ot = (datetime)PositionGetInteger(POSITION_TIME);
      if(ot < earliestOpen) earliestOpen = ot;
      if(firstType < 0) firstType = PositionGetInteger(POSITION_TYPE);
   }
   if(cnt == 0) { basketPeakNetProfit = 0.0; return; }

   double cycleAgeMin = (double)(TimeCurrent() - earliestOpen) / 60.0;
   if(InpCloseOnHtfFlip && firstType >= 0)
   {
      double hf[], hs[]; ArraySetAsSeries(hf, true); ArraySetAsSeries(hs, true);
      if(CopyBuffer(htfFastHandle, 0, 0, 2, hf) >= 2 && CopyBuffer(htfSlowHandle, 0, 0, 2, hs) >= 2)
      {
         bool htfRev = (firstType == POSITION_TYPE_BUY && hf[1] < hs[1]) || (firstType == POSITION_TYPE_SELL && hf[1] > hs[1]);
         if(htfRev && (netSum > 0.0 || (cycleAgeMin >= 3.0 && netSum >= -MathMax(1.0, totalLots * 15.0))))
         {
            CloseAllGoldPositions(); basketPeakNetProfit = 0.0; return;
         }
      }
   }
   if(InpMaxCycleHoldMinutes > 0 && cycleAgeMin >= InpMaxCycleHoldMinutes)
   {
      CloseAllGoldPositions(); basketPeakNetProfit = 0.0; return;
   }

   double target = InpInstantAllGreenClose
      ? MathMax(0.5, MathMax(InpInstantAllGreenMinUsd, totalLots * InpBasketProfitPerLot))
      : AccountInfoDouble(ACCOUNT_EQUITY) * (InpBasketProfitPercent / 100.0);
   bool requireGreen = InpInstantAllGreenClose ? true : InpRequireAllTradesProfitable;

   if(InpUseBasketTrailing)
   {
      bool armed = (basketPeakNetProfit >= target) || (netSum >= target && (!requireGreen || allGreen));
      if(armed)
      {
         basketPeakNetProfit = MathMax(basketPeakNetProfit, netSum);
         double floorUsd = MathMax(target * 0.75, basketPeakNetProfit * MathMin(0.95, MathMax(0.40, InpBasketTrailKeepPct / 100.0)));
         if(netSum <= floorUsd) { CloseAllGoldPositions(); basketPeakNetProfit = 0.0; }
      }
      return;
   }
   if(netSum >= target && (!requireGreen || allGreen)) { CloseAllGoldPositions(); basketPeakNetProfit = 0.0; }
}

void CloseAllGoldPositions()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk > 0 && PositionGetString(POSITION_SYMBOL) == goldSymbol && PositionGetInteger(POSITION_MAGIC) == (long)InpMagicNumber)
         trade.PositionClose(tk);
   }
}

double ExtractJsonNumber(string json, string key, double fallback)
{
   string needle = "\\"" + key + "\\":";
   int pos = StringFind(json, needle);
   if(pos < 0) return fallback;
   int start = pos + StringLen(needle);
   int len = StringLen(json);
   string numStr = "";
   for(int i = start; i < len; i++)
   {
      ushort ch = StringGetCharacter(json, i);
      if((ch >= '0' && ch <= '9') || ch == '.' || ch == '-') numStr += ShortToString(ch);
      else if(StringLen(numStr) > 0) break;
   }
   return (StringLen(numStr) > 0) ? StringToDouble(numStr) : fallback;
}

void SyncWithWebBridge()
{
   if(StringLen(InpBridgeUrl) == 0) return;
   int digits = (int)SymbolInfoInteger(goldSymbol, SYMBOL_DIGITS);
   string payload = "{\\"login\\":" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN))
      + ",\\"balance\\":" + DoubleToString(AccountInfoDouble(ACCOUNT_BALANCE), 2)
      + ",\\"equity\\":" + DoubleToString(AccountInfoDouble(ACCOUNT_EQUITY), 2)
      + ",\\"server\\":\\"" + AccountInfoString(ACCOUNT_SERVER) + "\\",\\"positions\\":[";
   int cnt = 0;
   for(int i = 0; i < PositionsTotal(); i++)
   {
      ulong tk = PositionGetTicket(i);
      if(tk > 0 && PositionGetString(POSITION_SYMBOL) == goldSymbol)
      {
         if(cnt > 0) payload += ",";
         payload += "{\\"ticket\\":" + IntegerToString(tk)
            + ",\\"symbol\\":\\"" + PositionGetString(POSITION_SYMBOL) + "\\""
            + ",\\"type\\":\\"" + (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? "BUY" : "SELL") + "\\""
            + ",\\"volume\\":" + DoubleToString(PositionGetDouble(POSITION_VOLUME), 2)
            + ",\\"openPrice\\":" + DoubleToString(PositionGetDouble(POSITION_PRICE_OPEN), digits)
            + ",\\"currentPrice\\":" + DoubleToString(PositionGetDouble(POSITION_PRICE_CURRENT), digits)
            + ",\\"sl\\":" + DoubleToString(PositionGetDouble(POSITION_SL), digits)
            + ",\\"tp\\":" + DoubleToString(PositionGetDouble(POSITION_TP), digits)
            + ",\\"profit\\":" + DoubleToString(PositionGetDouble(POSITION_PROFIT), 2) + "}";
         cnt++;
      }
   }
   payload += "]}";
   string headers = "Content-Type: application/json\\r\\n";
   if(StringLen(InpBridgeSecret) > 0) headers += "X-EA-Bridge-Secret: " + InpBridgeSecret + "\\r\\n";
   char postData[]; StringToCharArray(payload, postData, 0, WHOLE_ARRAY, CP_UTF8);
   ArrayResize(postData, ArraySize(postData) - 1);
   char resData[]; string resHeaders;
   if(WebRequest("POST", InpBridgeUrl, headers, 2000, postData, resData, resHeaders) == 200)
   {
      string resp = CharArrayToString(resData, 0, WHOLE_ARRAY, CP_UTF8);
      if(StringFind(resp, "\\"action\\":\\"CLOSE_ALL\\"") >= 0) CloseAllGoldPositions();
      else if(StringFind(resp, "\\"action\\":\\"CLOSE\\"") >= 0)
      {
         ulong targetTk = (ulong)ExtractJsonNumber(resp, "ticket", 0);
         if(targetTk > 0) trade.PositionClose(targetTk);
      }
      else if(StringFind(resp, "\\"action\\":\\"BUY\\"") >= 0 || StringFind(resp, "\\"action\\":\\"SELL\\"") >= 0)
      {
         bool isBuyCmd = StringFind(resp, "\\"action\\":\\"BUY\\"") >= 0;
         double vol = MathMax(SymbolInfoDouble(goldSymbol, SYMBOL_VOLUME_MIN), ExtractJsonNumber(resp, "volume", InpBaseLotSize));
         double sl  = NormalizeDouble(ExtractJsonNumber(resp, "sl", 0), digits);
         double tp  = NormalizeDouble(ExtractJsonNumber(resp, "tp", 0), digits);
         MqlTick t;
         if(SymbolInfoTick(goldSymbol, t))
         {
            if(isBuyCmd) trade.Buy(vol, goldSymbol, t.ask, sl, tp, "Web Bridge BUY");
            else trade.Sell(vol, goldSymbol, t.bid, sl, tp, "Web Bridge SELL");
         }
      }
   }
}
`;
  }, [strategyParams, tvInterval]);

  const handleCopyCode = () => {
    navigator.clipboard.writeText(generatedMql5Code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleDownloadCode = () => {
    const blob = new Blob([generatedMql5Code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Gold_Scalper_EA_MT5_${strategyParams.goldSymbol}.mq5`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Manual trade SL/TP previews
  const previewLevels = useMemo(() => {
    const buyL = buildGoldOrderLevels({
      type: 'BUY',
      bid: bidPrice,
      ask: askPrice,
      atr: indicators.atrNow,
      stopLossATR: tradeSlPoints,
      takeProfitATR: tradeTpPoints,
      decimals: 3,
    });
    const sellL = buildGoldOrderLevels({
      type: 'SELL',
      bid: bidPrice,
      ask: askPrice,
      atr: indicators.atrNow,
      stopLossATR: tradeSlPoints,
      takeProfitATR: tradeTpPoints,
      decimals: 3,
    });
    const maxRiskUsd = Number((tradeLot * 100 * sellL.stopDist).toFixed(2));
    const targetProfitUsd = Number((tradeLot * 100 * sellL.tpDist).toFixed(2));
    const rr = Math.min(MAX_RISK_REWARD, sellL.tpDist / Math.max(0.01, sellL.stopDist));
    return { buyL, sellL, maxRiskUsd, targetProfitUsd, rr };
  }, [bidPrice, askPrice, indicators.atrNow, tradeSlPoints, tradeTpPoints, tradeLot]);

  const activeTfLabel = TV_TO_HISTORY_TF[tvInterval] || '1m';
  const liveChangeVal = tvGold?.changeValue ?? 0;
  const liveChangePct = tvGold?.changePercent ?? 0;

  // Real-time bot readiness & telemetry derived from live indicators & guards
  const confluenceScore = (() => {
    let score = 0;
    if (goldMarketSession.isOpen) score += 20;
    if (spreadPoints <= strategyParams.maxSpreadPoints) score += 15;
    if (indicators.adxNow >= strategyParams.minAdxTrend) score += 20;
    if (!strategyParams.requireHtfTrend || indicators.alignment === htfAlignment) score += 20;
    if (indicators.rsiNow >= strategyParams.buyRSI || indicators.rsiNow <= strategyParams.sellRSI) score += 15;
    if (
      cooldownRemaining === 0 &&
      !(strategyParams.useNewsGuard && newsGuard.isHazardWindow) &&
      circuitBreakerRemainingSec === 0 &&
      !dailyLossTripped
    ) {
      score += 10;
    }
    return Math.min(100, Math.max(0, score));
  })();

  const botPipelineStage: 'SCANNING' | 'FILTERING' | 'EXECUTING' | 'TRAILING' = !isBotRunning
    ? 'SCANNING'
    : basketEval.trailArmed
    ? 'TRAILING'
    : positions.length > 0 || signalStatus.signal !== 'NONE'
    ? 'EXECUTING'
    : 'FILTERING';

  // Volatility & RSI-driven equalizer bars (normalized from recent real OHLCV candles)
  const waveBars = (() => {
    const sample = liveBars.slice(-28);
    if (sample.length === 0) {
      return Array.from({ length: 28 }, (_, idx) => {
        const base = 24 + ((idx * 17 + Math.round(indicators.rsiNow)) % 56);
        return Math.min(96, Math.max(18, base));
      });
    }
    const ranges = sample.map((b) => Math.max(0.01, b.high - b.low));
    const maxRange = Math.max(0.05, ...ranges);
    const out: number[] = [];
    for (let i = 0; i < 28; i++) {
      const r = ranges[i % ranges.length];
      const norm = Math.round((r / maxRange) * 78) + 18;
      out.push(Math.min(100, Math.max(16, norm)));
    }
    return out;
  })();

  const gaugeRadius = 40;
  const gaugeCircumference = 2 * Math.PI * gaugeRadius;
  const gaugeDashOffset = gaugeCircumference * (1 - confluenceScore / 100);
  const clockNowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const dateNowStr = new Date().toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).toUpperCase();

  return (
    <div className="w-full space-y-3.5 pb-10 tabular-nums">
      {/* --------------------------------------------------------------------- */}
      {/* 1. JARVIS CHAMFERED TOP COMMAND DECK                                  */}
      {/* --------------------------------------------------------------------- */}
      <div className="jarvis-hud-panel relative rounded-xl overflow-hidden">
        {/* Corner Reticle Brackets */}
        <span className="pointer-events-none absolute top-0 left-0 w-3.5 h-3.5 border-t-2 border-l-2 border-cyan-400" />
        <span className="pointer-events-none absolute top-0 right-0 w-3.5 h-3.5 border-t-2 border-r-2 border-cyan-400" />
        <span className="pointer-events-none absolute bottom-0 left-0 w-3.5 h-3.5 border-b-2 border-l-2 border-cyan-400/70" />
        <span className="pointer-events-none absolute bottom-0 right-0 w-3.5 h-3.5 border-b-2 border-r-2 border-cyan-400/70" />

        <div className="px-4 py-3 flex flex-col 2xl:flex-row 2xl:items-center justify-between gap-3">
          {/* Left Identity + Live Spot & Clock */}
          <div className="flex flex-wrap items-center gap-4 min-w-0">
            <div className="flex items-center gap-3 shrink-0">
              <div className="w-11 h-11 rounded-full bg-cyan-500/10 border border-cyan-400/50 flex items-center justify-center shadow-[0_0_20px_rgba(0,212,255,0.3)]">
                <svg viewBox="0 0 48 48" className="w-8 h-8" aria-hidden="true">
                  <circle cx="24" cy="24" r="20" fill="none" stroke="#00e5ff" strokeWidth="1.5" strokeDasharray="10 4" />
                  <polygon points="24,10 36,19 24,38 12,19" fill="rgba(0, 229, 255, 0.2)" stroke="#38bdf8" strokeWidth="1.6" />
                  <polygon points="24,15 31,20 24,31 17,20" fill={isBotRunning ? '#0df2c9' : '#fbbf24'} />
                </svg>
              </div>
              <div>
                <div className="text-sm font-black tracking-[0.22em] text-cyan-300 uppercase">
                  GOLD SCALPER
                </div>
                <div className="text-[10px] font-mono tracking-[0.18em] text-cyan-500/90 uppercase">
                  AUTONOMOUS EA · COMMAND CENTER
                </div>
              </div>
            </div>

            <div className="hidden sm:block h-8 w-px bg-cyan-500/25" />

            <div className="font-mono">
              <div className="text-[10px] tracking-[0.12em] text-slate-400">{dateNowStr}</div>
              <div className="flex items-baseline gap-2.5">
                <span className="text-sm font-bold text-white">{clockNowStr}</span>
                <span className="text-slate-600">·</span>
                <span className="text-sm font-bold text-amber-300">${goldPrice.toFixed(3)}</span>
                <span className={`text-[11px] font-semibold ${liveChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {liveChangeVal >= 0 ? '+' : ''}
                  {liveChangeVal.toFixed(2)} ({liveChangePct >= 0 ? '+' : ''}
                  {liveChangePct.toFixed(2)}%)
                </span>
              </div>
            </div>
          </div>

          {/* Center Chamfered Navigation Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'command' as const, label: 'COMMAND CENTER' },
              { id: 'chart' as const, label: 'LIVE CHART' },
              { id: 'journal' as const, label: `TRADE JOURNAL (${closedTrades.length})` },
              { id: 'backtest' as const, label: `BACKTEST (${activeTfLabel})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setHudViewTab(tab.id);
                  if (tab.id === 'journal' || tab.id === 'backtest') {
                    setDeskTab(tab.id);
                  } else if (tab.id === 'command') {
                    setDeskTab('positions');
                  }
                }}
                className={`jarvis-chamfer px-4 py-2 text-[11px] font-bold tracking-[0.12em] uppercase transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  hudViewTab === tab.id
                    ? 'bg-cyan-400 text-[#020a18] shadow-[0_0_20px_rgba(0,229,255,0.45)]'
                    : 'bg-[#071830] hover:bg-[#0d274d] text-cyan-200/85 border border-cyan-500/30'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Right Operational Status & Action Strip */}
          <div className="flex flex-wrap items-center justify-between 2xl:justify-end gap-2.5">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#041226] border border-cyan-500/30 text-[11px] font-mono">
              <CheckCircle2
                className={`w-4 h-4 shrink-0 ${
                  !goldMarketSession.isOpen
                    ? 'text-amber-400'
                    : dailyLossTripped
                    ? 'text-rose-400'
                    : isBotRunning
                    ? 'text-emerald-400'
                    : 'text-cyan-400'
                }`}
              />
              <div>
                <div className="text-[9px] uppercase tracking-[0.14em] text-slate-400">
                  BOT STATUS · {daemonState.activeBridge.toUpperCase()}
                  {daemonState.serverRunning && daemonState.ticksProcessed > 0 ? ` (${daemonState.ticksProcessed}t)` : ''}
                </div>
                <div
                  className={`font-bold leading-tight ${
                    !goldMarketSession.isOpen
                      ? 'text-amber-300'
                      : dailyLossTripped
                      ? 'text-rose-400'
                      : isBotRunning
                      ? 'text-emerald-400'
                      : 'text-cyan-300'
                  }`}
                >
                  {!goldMarketSession.isOpen
                    ? 'MARKET CLOSED'
                    : dailyLossTripped
                    ? 'PROP GUARD LOCKED'
                    : isBotRunning
                    ? `ARMED · ${activeTfLabel}`
                    : 'STANDBY · READY'}
                </div>
              </div>
              {dailyLossTripped && (
                <button
                  type="button"
                  onClick={() => {
                    setDailyLossTripped(false);
                    apiFetch('/api/ea/gold-daemon/config', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'RESET_BREAKER' }),
                    }).catch(() => {});
                  }}
                  className="ml-1 px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-rose-200 text-[10px] font-bold hover:bg-rose-500/30 cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleSyncQuote}
                disabled={isSyncingFeed}
                className="flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg bg-[#071830] hover:bg-[#0d274d] text-cyan-200 border border-cyan-500/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Sync TradingView XAU/USD Quote & OHLCV"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${isSyncingFeed ? 'animate-spin' : ''}`} />
                <span>{isSyncingFeed ? 'Sync...' : 'Sync'}</span>
              </button>

              <button
                type="button"
                onClick={() => setAudioFeedback(!audioFeedback)}
                className={`p-2 rounded-lg border transition-colors shrink-0 cursor-pointer ${
                  audioFeedback
                    ? 'bg-[#071830] border-cyan-500/30 text-amber-400 hover:bg-[#0d274d]'
                    : 'bg-[#030b18] border-slate-800 text-slate-500 hover:text-slate-300'
                }`}
                title={audioFeedback ? 'Sound FX Enabled' : 'Sound Muted'}
              >
                {audioFeedback ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => setIsCodeModalOpen(true)}
                className="flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg bg-[#071830] hover:bg-[#0d274d] text-amber-300 border border-amber-500/35 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>.MQ5</span>
              </button>

              <button
                type="button"
                onClick={() => setIsParamsOpen(!isParamsOpen)}
                className={`flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isParamsOpen
                    ? 'bg-cyan-400/20 border-cyan-400 text-cyan-200'
                    : 'bg-[#071830] hover:bg-[#0d274d] text-cyan-200 border-cyan-500/30'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
                <span>Inputs</span>
              </button>

              <button
                type="button"
                onClick={toggleBotRunning}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-black text-xs tracking-wider uppercase transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  isBotRunning
                    ? 'bg-rose-500/25 hover:bg-rose-500/40 text-rose-200 border border-rose-400/60 shadow-[0_0_16px_rgba(244,63,94,0.3)]'
                    : 'bg-[#0df2c9] hover:bg-[#40f8d9] text-[#020a18] shadow-[0_0_20px_rgba(13,242,201,0.4)]'
                }`}
              >
                {isBotRunning ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-rose-300 text-rose-300" />
                    <span>STOP BOT</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-[#020a18]" />
                    <span>START BOT</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* COLLAPSIBLE FULL STRATEGY INPUT CONFIGURATOR                          */}
      {/* --------------------------------------------------------------------- */}
      {isParamsOpen && (
        <div className="jarvis-hud-panel rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-cyan-500/25">
            <h3 className="text-sm font-semibold text-cyan-200 flex items-center gap-2 uppercase tracking-wider">
              <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
              Strategy Inputs & Risk Shield (Synced to Live Engine & .MQ5 Export)
            </h3>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setStrategyParams({
                    ...DEFAULT_GOLD_STRATEGY_PARAMS,
                    lotSizingMode: 'RISK_PERCENT',
                    riskPercent: 0.35,
                    portfolioRiskCapPercent: 1.5,
                    maxDailyLossPercent: 2.0,
                    maxEntriesPerSignal: 1,
                    maxPositionsPerSymbol: 2,
                    maxTotalPositions: 2,
                    sessionMode: 'LONDON_NY_KILLZONE',
                    entryMode: 'TREND_OR_CROSSOVER',
                    maxSpreadPoints: 28,
                    useNewsGuard: true,
                    minAdxTrend: 20,
                    requireHtfTrend: true,
                    maxEmaExtensionATR: 1.2,
                    buyRSI: 54.0,
                    sellRSI: 46.0,
                    stopLossATR: 1.5,
                    takeProfitATR: 2.25,
                    useBreakEven: true,
                    breakEvenTriggerR: 0.8,
                    useTrailingStop: true,
                    trailingATR: 0.8,
                    cycleLockUntilFlat: true,
                    basketCloseMode: 'PERCENT',
                    basketProfitPercent: 0.35,
                    requireAllTradesProfitable: true,
                    maxCycleHoldMinutes: 25,
                    closeOnHtfFlip: true,
                    maxConsecutiveLosses: 3,
                    circuitBreakerMinutes: 30,
                    cooldownSeconds: 20,
                    commissionPerLotDollars: 7.0,
                    slippagePoints: 10,
                  });
                  addLog('[PRESET] ECN Fixed-Risk (London/NY) applied — 0.35% fixed risk (no martingale), 28-pt spread cap, 1:1.5 R:R, USD news guard, 2% daily cap & 30m 3-loss breaker.', 'profit');
                }}
                className="px-2.5 py-1 rounded-md bg-cyan-500/15 border border-cyan-500/40 text-[#0df2c9] hover:bg-cyan-500/25 font-semibold whitespace-nowrap cursor-pointer"
              >
                ECN Fixed-Risk (London/NY)
              </button>
              <button
                type="button"
                onClick={() => {
                  setStrategyParams({
                    ...DEFAULT_GOLD_STRATEGY_PARAMS,
                    lotSizingMode: 'PROFIT_STEP_001',
                    baseLotSize: 0.01,
                    profitStepDollars: 25.0,
                    maxLotSize: 0.25,
                    maxEntriesPerSignal: 3,
                    maxPositionsPerSymbol: 4,
                    cycleLockUntilFlat: true,
                    basketCloseMode: 'INSTANT_ALL_GREEN_USD',
                    instantAllGreenMinDollars: 1.0,
                    basketProfitPerLotDollars: 18.0,
                    useBasketTrailing: true,
                    basketTrailKeepPercent: 75,
                    maxEmaExtensionATR: 2.5,
                    maxCycleHoldMinutes: 15,
                    closeOnHtfFlip: true,
                    requireAllTradesProfitable: true,
                    breakEvenTriggerR: 0.5,
                    trailingATR: 0.6,
                    takeProfitATR: 1.6,
                    stopLossATR: 1.3,
                    buyRSI: 50.5,
                    sellRSI: 49.5,
                    cooldownSeconds: 2,
                    maxSpreadPoints: 50,
                    minAdxTrend: 10,
                    requireHtfTrend: false,
                    maxDailyLossPercent: 4.0,
                    maxConsecutiveLosses: 3,
                    circuitBreakerMinutes: 15,
                    useNewsGuard: true,
                    entryMode: 'TREND_OR_CROSSOVER',
                    sessionMode: 'ALL_24_5',
                  });
                  addLog('[PRESET] Turbo Fast Cycle (Demo) preset applied — faster entries, All-Green basket close ($1+ / trail), 2s recycle. Risk caps, SL/TP & 3-loss breaker kept ON. Test on Demo first.', 'profit');
                }}
                className="px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 font-semibold whitespace-nowrap cursor-pointer"
              >
                Turbo Fast Cycle (Demo)
              </button>
              <button
                type="button"
                onClick={() => {
                  setStrategyParams({
                    ...DEFAULT_GOLD_STRATEGY_PARAMS,
                    lotSizingMode: 'PROFIT_STEP_001',
                    baseLotSize: 0.01,
                    profitStepDollars: 25.0,
                    maxLotSize: 1.0,
                    maxEntriesPerSignal: 4,
                    maxPositionsPerSymbol: 5,
                    cycleLockUntilFlat: true,
                    basketCloseMode: 'INSTANT_ALL_GREEN_USD',
                    instantAllGreenMinDollars: 2.0,
                    basketProfitPerLotDollars: 25.0,
                    useBasketTrailing: true,
                    basketTrailKeepPercent: 75,
                    maxEmaExtensionATR: 1.4,
                    maxCycleHoldMinutes: 20,
                    closeOnHtfFlip: true,
                    requireAllTradesProfitable: true,
                    breakEvenTriggerR: 0.6,
                    trailingATR: 0.7,
                    takeProfitATR: 2.0,
                    maxSpreadPoints: 45,
                    minAdxTrend: 18,
                    requireHtfTrend: true,
                    entryMode: 'TREND_OR_CROSSOVER',
                    sessionMode: 'ALL_24_5',
                  });
                  addLog('[PRESET] 3-5 Trade Cycle HFT Pro preset applied (0.01 Profit-Step + Lot-Scaled Trail + Anti-Chase + Escape Guards).', 'profit');
                }}
                className="px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 font-semibold whitespace-nowrap cursor-pointer"
              >
                3-5 Cycle HFT Preset
              </button>
              <button
                type="button"
                onClick={() => {
                  setStrategyParams(DEFAULT_GOLD_STRATEGY_PARAMS);
                  addLog('[CONFIG] Strategy parameters reset to defaults.', 'info');
                }}
                className="flex items-center gap-1 text-slate-400 hover:text-amber-300 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Defaults
              </button>
              <button
                type="button"
                onClick={() => setIsParamsOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div>
              <label className="block text-slate-400 font-medium mb-1">Fast EMA</label>
              <input
                type="number"
                min={2}
                max={50}
                value={strategyParams.fastEMA}
                onChange={(e) => setStrategyParams({ ...strategyParams, fastEMA: Math.max(2, Number(e.target.value)) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Slow EMA</label>
              <input
                type="number"
                min={5}
                max={200}
                value={strategyParams.slowEMA}
                onChange={(e) => setStrategyParams({ ...strategyParams, slowEMA: Math.max(5, Number(e.target.value)) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">RSI Buy Min</label>
              <input
                type="number"
                step="1"
                value={strategyParams.buyRSI}
                onChange={(e) => setStrategyParams({ ...strategyParams, buyRSI: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">RSI Sell Max</label>
              <input
                type="number"
                step="1"
                value={strategyParams.sellRSI}
                onChange={(e) => setStrategyParams({ ...strategyParams, sellRSI: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">SL (ATR Mult)</label>
              <input
                type="number"
                step="0.1"
                min={0.5}
                value={strategyParams.stopLossATR}
                onChange={(e) => setStrategyParams({ ...strategyParams, stopLossATR: Math.max(0.5, Number(e.target.value)) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">TP (ATR Mult)</label>
              <input
                type="number"
                step="0.1"
                min={0.5}
                value={strategyParams.takeProfitATR}
                onChange={(e) => setStrategyParams({ ...strategyParams, takeProfitATR: Math.max(0.5, Number(e.target.value)) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>

            <div>
              <label className="block text-slate-400 font-medium mb-1">Trail (ATR Mult)</label>
              <input
                type="number"
                step="0.1"
                min={0.3}
                value={strategyParams.trailingATR}
                onChange={(e) => setStrategyParams({ ...strategyParams, trailingATR: Math.max(0.3, Number(e.target.value)) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">BE Trigger (R)</label>
              <input
                type="number"
                step="0.1"
                min={0.3}
                max={3}
                value={strategyParams.breakEvenTriggerR}
                onChange={(e) =>
                  setStrategyParams({ ...strategyParams, breakEvenTriggerR: Math.max(0.3, Number(e.target.value)) })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Lot Sizing Mode</label>
              <select
                value={strategyParams.lotSizingMode}
                onChange={(e) =>
                  setStrategyParams({
                    ...strategyParams,
                    lotSizingMode: e.target.value === 'RISK_PERCENT' ? 'RISK_PERCENT' : 'PROFIT_STEP_001',
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white"
              >
                <option value="PROFIT_STEP_001">Profit-Step (+0.01)</option>
                <option value="RISK_PERCENT">Fixed Risk %</option>
              </select>
            </div>
            {strategyParams.lotSizingMode === 'PROFIT_STEP_001' ? (
              <>
                <div>
                  <label className="block text-slate-400 font-medium mb-1">Base Lot (Min)</label>
                  <input
                    type="number"
                    step="0.01"
                    min={0.01}
                    max={1}
                    value={strategyParams.baseLotSize}
                    onChange={(e) =>
                      setStrategyParams({
                        ...strategyParams,
                        baseLotSize: Math.max(0.01, Number(Number(e.target.value).toFixed(2))),
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 font-medium mb-1">+0.01 Every ($)</label>
                  <input
                    type="number"
                    step="5"
                    min={1}
                    value={strategyParams.profitStepDollars}
                    onChange={(e) =>
                      setStrategyParams({
                        ...strategyParams,
                        profitStepDollars: Math.max(1, Number(e.target.value)),
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 font-medium mb-1">Max Lot Cap</label>
                  <input
                    type="number"
                    step="0.05"
                    min={0.01}
                    max={10}
                    value={strategyParams.maxLotSize}
                    onChange={(e) =>
                      setStrategyParams({
                        ...strategyParams,
                        maxLotSize: Math.max(0.01, Number(Number(e.target.value).toFixed(2))),
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
                  />
                </div>
              </>
            ) : (
              <div>
                <label className="block text-slate-400 font-medium mb-1">Risk % / Trade</label>
                <input
                  type="number"
                  step="0.1"
                  min={0.1}
                  max={5}
                  value={strategyParams.riskPercent}
                  onChange={(e) =>
                    setStrategyParams({ ...strategyParams, riskPercent: Math.max(0.1, Number(e.target.value)) })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
                />
              </div>
            )}
            <div>
              <label className="block text-slate-400 font-medium mb-1">Portfolio Risk Cap %</label>
              <input
                type="number"
                step="0.5"
                min={1}
                value={strategyParams.portfolioRiskCapPercent}
                onChange={(e) =>
                  setStrategyParams({ ...strategyParams, portfolioRiskCapPercent: Math.max(0.5, Number(e.target.value)) })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Daily Loss Cap %</label>
              <input
                type="number"
                step="0.5"
                min={0.5}
                value={strategyParams.maxDailyLossPercent}
                onChange={(e) =>
                  setStrategyParams({ ...strategyParams, maxDailyLossPercent: Math.max(0.5, Number(e.target.value)) })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Basket Close Mode</label>
              <select
                value={strategyParams.basketCloseMode}
                onChange={(e) =>
                  setStrategyParams({
                    ...strategyParams,
                    basketCloseMode: e.target.value === 'PERCENT' ? 'PERCENT' : 'INSTANT_ALL_GREEN_USD',
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white"
              >
                <option value="INSTANT_ALL_GREEN_USD">Instant All-Green ($)</option>
                <option value="PERCENT">Account % Goal</option>
              </select>
            </div>
            {strategyParams.basketCloseMode === 'INSTANT_ALL_GREEN_USD' ? (
              <div>
                <label className="block text-slate-400 font-medium mb-1">Min All-Green ($)</label>
                <input
                  type="number"
                  step="0.5"
                  min={0.5}
                  value={strategyParams.instantAllGreenMinDollars}
                  onChange={(e) =>
                    setStrategyParams({
                      ...strategyParams,
                      instantAllGreenMinDollars: Math.max(0.5, Number(e.target.value)),
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
                />
              </div>
            ) : (
              <div>
                <label className="block text-slate-400 font-medium mb-1">Basket Target %</label>
                <input
                  type="number"
                  step="0.1"
                  min={0.1}
                  value={strategyParams.basketProfitPercent}
                  onChange={(e) =>
                    setStrategyParams({ ...strategyParams, basketProfitPercent: Math.max(0.1, Number(e.target.value)) })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
                />
              </div>
            )}

            <div>
              <label className="block text-slate-400 font-medium mb-1">Trades / Cycle (3-5)</label>
              <input
                type="number"
                min={1}
                max={5}
                value={strategyParams.maxEntriesPerSignal}
                onChange={(e) => {
                  const val = Math.min(5, Math.max(1, Number(e.target.value)));
                  setStrategyParams({
                    ...strategyParams,
                    maxEntriesPerSignal: val,
                    maxPositionsPerSymbol: Math.max(val, strategyParams.maxPositionsPerSymbol),
                  });
                }}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Max Spread (pts)</label>
              <input
                type="number"
                step="5"
                min={5}
                value={strategyParams.maxSpreadPoints}
                onChange={(e) =>
                  setStrategyParams({ ...strategyParams, maxSpreadPoints: Math.max(5, Number(e.target.value)) })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Min ADX Trend</label>
              <input
                type="number"
                min={0}
                max={50}
                value={strategyParams.minAdxTrend}
                onChange={(e) =>
                  setStrategyParams({ ...strategyParams, minAdxTrend: Math.max(0, Number(e.target.value)) })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Cooldown (sec)</label>
              <input
                type="number"
                min={1}
                max={300}
                value={strategyParams.cooldownSeconds}
                onChange={(e) =>
                  setStrategyParams({ ...strategyParams, cooldownSeconds: Math.max(1, Number(e.target.value)) })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Max Losses Breaker</label>
              <input
                type="number"
                min={0}
                max={10}
                value={strategyParams.maxConsecutiveLosses}
                onChange={(e) =>
                  setStrategyParams({ ...strategyParams, maxConsecutiveLosses: Math.max(0, Number(e.target.value)) })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Trading Session</label>
              <select
                value={strategyParams.sessionMode}
                onChange={(e) =>
                  setStrategyParams({
                    ...strategyParams,
                    sessionMode: e.target.value === 'LONDON_NY_KILLZONE' ? 'LONDON_NY_KILLZONE' : 'ALL_24_5',
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white"
              >
                <option value="ALL_24_5">24/5 Continuous</option>
                <option value="LONDON_NY_KILLZONE">London + NY Only (07-21 UTC)</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Entry Trigger Mode</label>
              <select
                value={strategyParams.entryMode}
                onChange={(e) =>
                  setStrategyParams({
                    ...strategyParams,
                    entryMode: e.target.value === 'CROSSOVER_ONLY' ? 'CROSSOVER_ONLY' : 'TREND_OR_CROSSOVER',
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white"
              >
                <option value="TREND_OR_CROSSOVER">Trend + Cross (Instant Cycle)</option>
                <option value="CROSSOVER_ONLY">Crossover Only (Wait Cross)</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Basket $/Lot Scale</label>
              <input
                type="number"
                step="5"
                min={0}
                value={strategyParams.basketProfitPerLotDollars}
                onChange={(e) =>
                  setStrategyParams({
                    ...strategyParams,
                    basketProfitPerLotDollars: Math.max(0, Number(e.target.value)),
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Basket Trail Keep %</label>
              <input
                type="number"
                step="5"
                min={40}
                max={95}
                value={strategyParams.basketTrailKeepPercent}
                onChange={(e) =>
                  setStrategyParams({
                    ...strategyParams,
                    basketTrailKeepPercent: Math.min(95, Math.max(40, Number(e.target.value))),
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Anti-Chase (EMA ATR)</label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={5}
                value={strategyParams.maxEmaExtensionATR}
                onChange={(e) =>
                  setStrategyParams({
                    ...strategyParams,
                    maxEmaExtensionATR: Math.max(0, Number(e.target.value)),
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Cycle Timeout (min)</label>
              <input
                type="number"
                step="5"
                min={0}
                max={120}
                value={strategyParams.maxCycleHoldMinutes}
                onChange={(e) =>
                  setStrategyParams({
                    ...strategyParams,
                    maxCycleHoldMinutes: Math.max(0, Number(e.target.value)),
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Commission ($/lot)</label>
              <input
                type="number"
                step="0.5"
                min={0}
                max={30}
                value={strategyParams.commissionPerLotDollars}
                onChange={(e) =>
                  setStrategyParams({
                    ...strategyParams,
                    commissionPerLotDollars: Math.max(0, Number(e.target.value)),
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Slippage (pts)</label>
              <input
                type="number"
                step="2"
                min={0}
                max={100}
                value={strategyParams.slippagePoints ?? 12}
                onChange={(e) =>
                  setStrategyParams({
                    ...strategyParams,
                    slippagePoints: Math.max(0, Number(e.target.value)),
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#041022] border border-cyan-500/25 text-white font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-xs text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer text-amber-300 font-medium">
              <input
                type="checkbox"
                checked={strategyParams.cycleLockUntilFlat}
                onChange={(e) => setStrategyParams({ ...strategyParams, cycleLockUntilFlat: e.target.checked })}
                className="accent-cyan-400"
              />
              <span>Cycle Lock (Stop new entries until all open trades close)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer text-emerald-300 font-medium">
              <input
                type="checkbox"
                checked={strategyParams.useBasketTrailing}
                onChange={(e) => setStrategyParams({ ...strategyParams, useBasketTrailing: e.target.checked })}
                className="accent-cyan-400"
              />
              <span>Basket Profit Trail ({strategyParams.basketTrailKeepPercent}% High-Water Lock)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={strategyParams.closeOnHtfFlip}
                onChange={(e) => setStrategyParams({ ...strategyParams, closeOnHtfFlip: e.target.checked })}
                className="accent-cyan-400"
              />
              <span>M5 Trend-Flip Escape</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={strategyParams.requireHtfTrend}
                onChange={(e) => setStrategyParams({ ...strategyParams, requireHtfTrend: e.target.checked })}
                className="accent-cyan-400"
              />
              <span>M5 Higher-TF Trend Filter</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={strategyParams.useTrailingStop}
                onChange={(e) => setStrategyParams({ ...strategyParams, useTrailingStop: e.target.checked })}
                className="accent-cyan-400"
              />
              <span>Trailing SL</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={strategyParams.useBreakEven}
                onChange={(e) => setStrategyParams({ ...strategyParams, useBreakEven: e.target.checked })}
                className="accent-cyan-400"
              />
              <span>Auto Break-Even (+{strategyParams.breakEvenTriggerR.toFixed(1)}R)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={strategyParams.useNewsGuard}
                onChange={(e) => setStrategyParams({ ...strategyParams, useNewsGuard: e.target.checked })}
                className="accent-cyan-400"
              />
              <span>USD News Guard</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={strategyParams.requireAllTradesProfitable}
                onChange={(e) =>
                  setStrategyParams({ ...strategyParams, requireAllTradesProfitable: e.target.checked })
                }
                className="accent-cyan-400"
              />
              <span>Close Basket only when all open trades are net green</span>
            </label>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* 2. GRAPHICAL JARVIS 4-ZONE BOT COCKPIT                                */}
      {/* --------------------------------------------------------------------- */}
      {hudViewTab === 'command' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
          {/* LEFT TELEMETRY RAIL (SYSTEM OVERVIEW GAUGE + MODULES + GUARD ALERTS) */}
          <div className="xl:col-span-3 space-y-3.5">
            {/* PANEL A: BOT HEALTH & CONFLUENCE RADIAL GAUGE */}
            <div className="jarvis-hud-panel rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
                <span className="text-[11px] font-bold tracking-[0.16em] text-cyan-300 uppercase">
                  SYSTEM OVERVIEW
                </span>
                <span className="text-[10px] font-mono text-cyan-400">
                  {goldMarketSession.isOpen ? `BAR ${barTimerSeconds}s` : 'CLOSED'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="space-y-1.5 text-xs flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Bid Rate</span>
                    <span className="font-mono font-bold text-rose-400">${bidPrice.toFixed(2)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Ask Rate</span>
                    <span className="font-mono font-bold text-emerald-400">${askPrice.toFixed(2)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Spread</span>
                    <span className={`font-mono font-bold ${spreadPoints > strategyParams.maxSpreadPoints ? 'text-rose-400' : 'text-cyan-300'}`}>
                      {spreadPoints} pts
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Cycle Lot</span>
                    <span className="font-mono font-bold text-amber-300">{liveCycleLotPreview.lot.toFixed(2)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Open Risk</span>
                    <span className="font-mono font-bold text-cyan-300">${openRiskDollars.toFixed(2)}</span>
                  </div>
                </div>

                {/* Circular SVG Radial Confluence Gauge */}
                <div className="relative w-28 h-28 shrink-0 flex flex-col items-center justify-center">
                  <svg viewBox="0 0 110 110" className="w-28 h-28 -rotate-90" aria-hidden="true">
                    <circle
                      cx="55"
                      cy="55"
                      r="48"
                      fill="none"
                      stroke="rgba(0,229,255,0.22)"
                      strokeWidth="1.5"
                      strokeDasharray="3 4"
                    />
                    <circle
                      cx="55"
                      cy="55"
                      r={gaugeRadius}
                      fill="none"
                      stroke="rgba(20, 38, 66, 0.9)"
                      strokeWidth="7"
                    />
                    <circle
                      cx="55"
                      cy="55"
                      r={gaugeRadius}
                      fill="none"
                      stroke={confluenceScore >= 70 ? '#0df2c9' : confluenceScore >= 45 ? '#fbbf24' : '#f43f5e'}
                      strokeWidth="7"
                      strokeLinecap="round"
                      strokeDasharray={gaugeCircumference}
                      strokeDashoffset={gaugeDashOffset}
                      className="transition-all duration-500"
                    />
                    <circle
                      cx="55"
                      cy="55"
                      r="29"
                      fill="none"
                      stroke="rgba(245, 158, 11, 0.35)"
                      strokeWidth="1.5"
                      strokeDasharray="8 6"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-lg font-black font-mono text-white leading-none">{confluenceScore}%</span>
                    <span className="text-[8px] font-bold tracking-[0.14em] text-cyan-300 uppercase mt-1">
                      CONFLUENCE
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* PANEL B: CONNECTED BOT MODULES */}
            <div className="jarvis-hud-panel rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
                <span className="text-[11px] font-bold tracking-[0.16em] text-cyan-300 uppercase">
                  BOT SUBSYSTEMS
                </span>
                <span className="text-[10px] font-mono text-emerald-400">
                  {[
                    goldMarketSession.isOpen,
                    spreadPoints <= strategyParams.maxSpreadPoints,
                    indicators.adxNow >= strategyParams.minAdxTrend,
                    htfAlignment === indicators.alignment,
                    !(strategyParams.useNewsGuard && newsGuard.isHazardWindow),
                    Boolean(broker),
                  ].filter(Boolean).length}
                  /6 READY
                </span>
              </div>

              <div className="space-y-2 text-xs">
                {[
                  {
                    name: 'TradingView Feed',
                    status: isLoadingBars ? 'Syncing' : `Live · ${activeTfLabel}`,
                    ok: !isLoadingBars && goldPrice > 0,
                  },
                  {
                    name: `EMA ${strategyParams.fastEMA}/${strategyParams.slowEMA} Engine`,
                    status: indicators.crossover !== 'NONE' ? `${indicators.crossover} CROSS` : indicators.alignment,
                    ok: true,
                  },
                  {
                    name: `RSI (${strategyParams.rsiPeriod}) Gate`,
                    status:
                      indicators.rsiNow >= strategyParams.buyRSI
                        ? `BUY (${indicators.rsiNow.toFixed(0)})`
                        : indicators.rsiNow <= strategyParams.sellRSI
                        ? `SELL (${indicators.rsiNow.toFixed(0)})`
                        : `Wait (${indicators.rsiNow.toFixed(0)})`,
                    ok: indicators.rsiNow >= strategyParams.buyRSI || indicators.rsiNow <= strategyParams.sellRSI,
                  },
                  {
                    name: `ADX (${strategyParams.minAdxTrend}+) Trend`,
                    status: `${indicators.adxNow.toFixed(1)}`,
                    ok: indicators.adxNow >= strategyParams.minAdxTrend,
                  },
                  {
                    name: 'M5 HTF Alignment',
                    status: htfAlignment,
                    ok: !strategyParams.requireHtfTrend || htfAlignment === indicators.alignment,
                  },
                  {
                    name: 'USD News Shield',
                    status: newsGuard.isHazardWindow ? 'Hazard Window' : 'Clear',
                    ok: !newsGuard.isHazardWindow,
                  },
                  {
                    name: 'Execution Bridge',
                    status:
                      daemonState.activeBridge === 'oanda'
                        ? `OANDA ${daemonState.oandaEnv.toUpperCase()}`
                        : daemonState.activeBridge === 'metaapi'
                        ? 'MetaApi MT5'
                        : daemonState.mt5DesktopActive
                        ? 'MT5 EA Live'
                        : broker
                        ? `${broker.pingMs}ms Paper Vault`
                        : 'Disconnected',
                    ok: Boolean(broker) || daemonState.activeBridge !== 'paper' || daemonState.serverRunning,
                  },
                ].map((mod) => (
                  <div key={mod.name} className="flex items-center justify-between py-0.5">
                    <span className="text-slate-300 truncate">{mod.name}</span>
                    <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                      <span className={mod.ok ? 'text-emerald-400' : 'text-amber-300'}>{mod.status}</span>
                      <span
                        className={`w-2 h-2 rounded-full ${
                          mod.ok
                            ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                            : 'bg-amber-400 shadow-[0_0_8px_#fbbf24]'
                        }`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* PANEL C: GUARD ALERTS & LOT COMPOUNDING */}
            <div className="jarvis-hud-panel rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
                <span className="text-[11px] font-bold tracking-[0.16em] text-amber-300 uppercase">
                  RISK & GUARD MONITOR
                </span>
                <span className="text-[10px] font-mono text-slate-400">MAGIC {strategyParams.magicNumber}</span>
              </div>

              <div className="space-y-2 text-xs">
                <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-cyan-200">Daily Closed + Float</div>
                    <div className="text-[10px] text-slate-400 font-mono">
                      Loss Cap: -{strategyParams.maxDailyLossPercent.toFixed(1)}%
                    </div>
                  </div>
                  <span className={`font-mono font-bold ${dailyNetPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {dailyNetPnl >= 0 ? `+$${dailyNetPnl.toFixed(2)}` : `-$${Math.abs(dailyNetPnl).toFixed(2)}`}
                  </span>
                </div>

                <div className="p-2.5 rounded-lg bg-[#041124] border border-amber-500/25 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-amber-200">Profit-Step Lot Scaling</div>
                    <div className="text-[10px] text-slate-400 font-mono">
                      {strategyParams.lotSizingMode === 'PROFIT_STEP_001'
                        ? liveCycleLotPreview.nextStepProfitRemaining !== undefined
                          ? `Next +0.01 in $${liveCycleLotPreview.nextStepProfitRemaining.toFixed(2)}`
                          : '+0.01 per $25 profit'
                        : `Fixed ${strategyParams.riskPercent.toFixed(1)}% Risk`}
                    </div>
                  </div>
                  <span className="font-mono font-bold text-amber-300">{liveCycleLotPreview.lot.toFixed(2)} lot</span>
                </div>

                <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-200">Cooldown & Loss Breaker</div>
                    <div className="text-[10px] text-slate-400 font-mono">
                      {cooldownRemaining > 0 ? `Wait ${cooldownRemaining}s` : `Ready (${strategyParams.cooldownSeconds}s)`}
                      {circuitBreakerRemainingSec > 0 ? ` · ${consecutiveLosses}L Pause` : ''}
                    </div>
                  </div>
                  {circuitBreakerRemainingSec > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setBreakerUntilMs(0);
                        setBreakerAckTradeId(closedTrades[0]?.id || null);
                        apiFetch('/api/ea/gold-daemon/config', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ action: 'RESET_BREAKER' }),
                        }).catch(() => {});
                      }}
                      className="px-2 py-1 rounded bg-amber-500 text-[#020a18] text-[10px] font-bold cursor-pointer"
                    >
                      Reset
                    </button>
                  ) : (
                    <span className="text-[11px] font-mono font-bold text-emerald-400">CLEAR</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* CENTER HERO STAGE: HOLOGRAPHIC GOLD BOT CORE + NEURAL WAVEFORM + CHART & DESK */}
          <div className="xl:col-span-6 space-y-3.5">
            {/* HERO PANEL: HOLOGRAPHIC AI BOT CORE */}
            <div className="jarvis-hud-panel jarvis-scanline-bg relative rounded-xl p-4 overflow-hidden">
              <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2.5 mb-3">
                <div>
                  <div className="text-sm font-black tracking-[0.18em] text-white uppercase">
                    GOLD BOT CORE <span className="text-cyan-400">v4.40</span>
                  </div>
                  <div className="text-[10px] font-mono tracking-[0.16em] text-cyan-400/90 uppercase">
                    XAU/USD HIGH-FREQUENCY EXECUTION MATRIX
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="text-[10px] text-slate-400 uppercase">ENGINE STATE</div>
                  <div className={`text-xs font-bold ${isBotRunning ? 'text-[#0df2c9]' : 'text-amber-300'}`}>
                    {isBotRunning ? 'ONLINE · AUTONOMOUS' : 'STANDBY · ARMED MANUAL'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                {/* Left Core Telemetry Readouts */}
                <div className="md:col-span-5 space-y-2 text-xs font-mono">
                  {[
                    {
                      label: 'STRATEGY',
                      value: `EMA ${strategyParams.fastEMA}/${strategyParams.slowEMA} + M5`,
                      accent: 'text-cyan-300',
                    },
                    {
                      label: 'SIGNAL',
                      value: signalStatus.signal === 'NONE' ? 'SCANNING' : `${signalStatus.signal} TRIGGERED`,
                      accent:
                        signalStatus.signal === 'BUY'
                          ? 'text-emerald-400'
                          : signalStatus.signal === 'SELL'
                          ? 'text-rose-400'
                          : 'text-amber-300',
                    },
                    {
                      label: 'EMA FAST / SLOW',
                      value: `${indicators.fastEmaNow.toFixed(2)} / ${indicators.slowEmaNow.toFixed(2)}`,
                      accent: indicators.alignment === 'BULLISH' ? 'text-emerald-300' : 'text-rose-300',
                    },
                    {
                      label: `ATR (${strategyParams.atrPeriod})`,
                      value: `$${indicators.atrNow.toFixed(3)} (1:${previewLevels.rr.toFixed(1)})`,
                      accent: 'text-slate-200',
                    },
                    {
                      label: 'CYCLE LOCK',
                      value:
                        strategyParams.cycleLockUntilFlat && positions.length > 0
                          ? `ACTIVE (${positions.length}/${strategyParams.maxEntriesPerSignal})`
                          : `READY (${strategyParams.maxEntriesPerSignal}/CYCLE)`,
                      accent: positions.length > 0 ? 'text-amber-300' : 'text-[#0df2c9]',
                    },
                    {
                      label: 'BASKET GOAL',
                      value:
                        basketEval.trailArmed && basketEval.trailFloorDollars !== null
                          ? `TRAIL $${basketEval.trailFloorDollars.toFixed(2)}`
                          : `$${targetBasketDollars.toFixed(2)} (${allTradesGreenCount}/${positions.length})`,
                      accent: basketEval.trailArmed ? 'text-emerald-400' : 'text-amber-300',
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-2 py-1 border-b border-cyan-500/15"
                    >
                      <span className="text-[10px] tracking-wider text-cyan-400/80">{item.label}</span>
                      <span className={`font-bold text-right ${item.accent}`}>{item.value}</span>
                    </div>
                  ))}
                </div>

                {/* Center/Right Holographic Rotating Core Sphere SVG */}
                <div className="md:col-span-7 flex flex-col items-center justify-center relative py-2">
                  <div className="relative w-56 h-56 flex items-center justify-center">
                    {/* Outer Rotating Gold Orbit */}
                    <svg
                      viewBox="0 0 240 240"
                      className="absolute inset-0 w-full h-full jarvis-spin-slow"
                      aria-hidden="true"
                    >
                      <ellipse
                        cx="120"
                        cy="120"
                        rx="108"
                        ry="48"
                        transform="rotate(-24 120 120)"
                        fill="none"
                        stroke="rgba(251, 191, 36, 0.72)"
                        strokeWidth="1.6"
                        strokeDasharray="16 8 4 8"
                      />
                      <circle cx="28" cy="158" r="3.5" fill="#fbbf24" />
                      <circle cx="212" cy="82" r="3" fill="#00e5ff" />
                    </svg>

                    {/* Counter-Rotating Cyan Orbital Ring */}
                    <svg
                      viewBox="0 0 240 240"
                      className="absolute inset-0 w-full h-full jarvis-spin-reverse"
                      aria-hidden="true"
                    >
                      <ellipse
                        cx="120"
                        cy="120"
                        rx="106"
                        ry="42"
                        transform="rotate(28 120 120)"
                        fill="none"
                        stroke="rgba(0, 229, 255, 0.78)"
                        strokeWidth="1.5"
                        strokeDasharray="28 10"
                      />
                      <circle
                        cx="120"
                        cy="120"
                        r="86"
                        fill="none"
                        stroke="rgba(0, 229, 255, 0.28)"
                        strokeWidth="1"
                        strokeDasharray="3 6"
                      />
                    </svg>

                    {/* Holographic Wireframe Core Sphere */}
                    <svg viewBox="0 0 200 200" className="w-44 h-44 drop-shadow-[0_0_24px_rgba(0,229,255,0.45)]" aria-hidden="true">
                      <defs>
                        <radialGradient id="jarvisGoldCoreGrad" cx="50%" cy="45%" r="55%">
                          <stop offset="0%" stopColor={isBotRunning ? 'rgba(13, 242, 201, 0.35)' : 'rgba(56, 189, 248, 0.25)'} />
                          <stop offset="65%" stopColor="rgba(2, 32, 68, 0.72)" />
                          <stop offset="100%" stopColor="rgba(0, 229, 255, 0.55)" />
                        </radialGradient>
                      </defs>
                      <circle cx="100" cy="100" r="68" fill="url(#jarvisGoldCoreGrad)" stroke="#00e5ff" strokeWidth="2" />
                      <ellipse cx="100" cy="100" rx="68" ry="24" fill="none" stroke="rgba(0, 229, 255, 0.45)" strokeWidth="1" />
                      <ellipse cx="100" cy="100" rx="68" ry="46" fill="none" stroke="rgba(0, 229, 255, 0.35)" strokeWidth="1" />
                      <ellipse cx="100" cy="100" rx="28" ry="68" fill="none" stroke="rgba(0, 229, 255, 0.4)" strokeWidth="1" />
                      <ellipse cx="100" cy="100" rx="50" ry="68" fill="none" stroke="rgba(0, 229, 255, 0.3)" strokeWidth="1" />
                      <line x1="32" y1="100" x2="168" y2="100" stroke="rgba(251, 191, 36, 0.45)" strokeWidth="1" />
                      <line x1="100" y1="32" x2="100" y2="168" stroke="rgba(0, 229, 255, 0.4)" strokeWidth="1" />
                    </svg>

                    {/* Center Holographic Label */}
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                      <span className="text-[9px] font-bold tracking-[0.26em] text-cyan-200 uppercase">
                        XAU/USD
                      </span>
                      <span className="text-xl font-black font-mono text-white drop-shadow-[0_0_10px_rgba(0,229,255,0.8)]">
                        ${goldPrice.toFixed(2)}
                      </span>
                      <span
                        className={`text-[10px] font-mono font-bold mt-0.5 ${
                          positions.length > 0
                            ? basketProfit >= 0
                              ? 'text-emerald-300'
                              : 'text-rose-300'
                            : isBotRunning
                            ? 'text-[#0df2c9]'
                            : 'text-amber-300'
                        }`}
                      >
                        {positions.length > 0
                          ? `P/L ${basketProfit >= 0 ? '+' : '-'}$${Math.abs(basketProfit).toFixed(2)}`
                          : isBotRunning
                          ? `SCAN ${activeTfLabel}`
                          : 'STANDBY'}
                      </span>
                    </div>
                  </div>

                  {/* Glowing Reactor Pedestal Line */}
                  <div className="w-56 h-1 rounded-full bg-gradient-to-r from-transparent via-cyan-400 to-transparent shadow-[0_0_16px_#00e5ff]" />
                </div>
              </div>
            </div>

            {/* SIGNAL PIPELINE & NEURAL VOLATILITY WAVEFORM STRIP */}
            <div className="jarvis-hud-panel rounded-xl p-3.5">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                {/* Mini Reactor Core Icon */}
                <div className="md:col-span-2 flex items-center justify-center">
                  <div className="w-14 h-14 rounded-full bg-[#04162e] border-2 border-cyan-400/70 flex items-center justify-center shadow-[0_0_20px_rgba(0,229,255,0.35)]">
                    <Zap className={`w-6 h-6 ${isBotRunning ? 'text-[#0df2c9]' : 'text-amber-300'}`} />
                  </div>
                </div>

                {/* Live Volatility Waveform Bars */}
                <div className="md:col-span-7 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className="font-bold tracking-[0.14em] text-cyan-300 uppercase">
                      XAU/USD BOT ENGINE · {botPipelineStage}
                    </span>
                    <span className="text-slate-400 truncate max-w-[230px]" title={signalStatus.reason}>
                      {signalStatus.reason}
                    </span>
                  </div>
                  <div className="h-11 flex items-center gap-1 px-2 rounded-lg bg-[#030c1a] border border-cyan-500/20">
                    {waveBars.map((pct, i) => (
                      <div
                        key={i}
                        className={`flex-1 rounded-full transition-all duration-300 ${
                          signalStatus.signal === 'BUY'
                            ? 'bg-gradient-to-t from-emerald-500/50 via-emerald-400 to-cyan-300'
                            : signalStatus.signal === 'SELL'
                            ? 'bg-gradient-to-t from-rose-500/50 via-rose-400 to-amber-300'
                            : 'bg-gradient-to-t from-cyan-600/40 via-cyan-400 to-white/90'
                        }`}
                        style={{ height: `${pct}%` }}
                      />
                    ))}
                  </div>
                </div>

                {/* Real Execution Pipeline Stages */}
                <div className="md:col-span-3 space-y-1 text-[10px] font-mono">
                  {[
                    { id: 'SCANNING', label: 'SCANNING' },
                    { id: 'FILTERING', label: 'FILTERING' },
                    { id: 'EXECUTING', label: 'IN CYCLE' },
                    { id: 'TRAILING', label: 'TRAILING' },
                  ].map((st) => {
                    const active = botPipelineStage === st.id;
                    return (
                      <div
                        key={st.id}
                        className={`flex items-center gap-2 px-2 py-0.5 rounded ${
                          active ? 'bg-cyan-400/20 text-cyan-200 font-bold' : 'text-slate-500'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            active ? 'bg-[#0df2c9] shadow-[0_0_8px_#0df2c9]' : 'bg-slate-700'
                          }`}
                        />
                        <span>{st.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* REAL-TIME OANDA:XAUUSD CHART MODULE */}
            <div className="jarvis-hud-panel rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-[#041226] border-b border-cyan-500/25 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <BarChart2 className="w-4 h-4 text-cyan-400" />
                  <span className="font-bold text-white tracking-wide">OANDA:XAUUSD LIVE STREAM</span>
                  <span className="font-mono text-amber-300 text-[11px]">
                    {activeTfLabel} · {indicators.barsCount} bars
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="flex items-center bg-[#020a18] p-0.5 rounded-md border border-cyan-500/25">
                    {[
                      { label: '1m', value: '1' },
                      { label: '5m', value: '5' },
                      { label: '15m', value: '15' },
                      { label: '1H', value: '60' },
                      { label: '4H', value: '240' },
                      { label: '1D', value: 'D' },
                    ].map((tf) => (
                      <button
                        key={tf.value}
                        type="button"
                        onClick={() => setTvInterval(tf.value)}
                        className={`px-2 py-1 text-[11px] font-mono rounded transition-all cursor-pointer ${
                          tvInterval === tf.value
                            ? 'bg-cyan-400 text-[#020a18] font-bold'
                            : 'text-slate-400 hover:text-cyan-200'
                        }`}
                      >
                        {tf.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center bg-[#020a18] p-0.5 rounded-md border border-cyan-500/25">
                    <button
                      type="button"
                      onClick={() => setChartViewMode('tradingview')}
                      className={`px-2 py-1 text-[11px] rounded font-semibold cursor-pointer ${
                        chartViewMode === 'tradingview' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400'
                      }`}
                    >
                      Chart
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartViewMode('execution')}
                      className={`px-2 py-1 text-[11px] rounded font-semibold cursor-pointer ${
                        chartViewMode === 'execution' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'
                      }`}
                    >
                      Stops
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setHudViewTab('chart')}
                    className="p-1.5 rounded bg-[#020a18] hover:bg-[#0d274d] text-cyan-300 border border-cyan-500/25 cursor-pointer"
                    title="Expand Chart Workspace"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="p-2.5">
                {chartViewMode === 'tradingview' ? (
                  <TradingViewGoldChart symbol="OANDA:XAUUSD" interval={tvInterval} height={360} />
                ) : (() => {
                  const isBuyBias = indicators.alignment === 'BULLISH';
                  const liveLevels = buildGoldOrderLevels({
                    type: isBuyBias ? 'BUY' : 'SELL',
                    bid: bidPrice,
                    ask: askPrice,
                    atr: indicators.atrNow,
                    stopLossATR: strategyParams.stopLossATR,
                    takeProfitATR: strategyParams.takeProfitATR,
                    decimals: 3,
                  });
                  const liveTrail = roundGoldPrice(
                    isBuyBias
                      ? goldPrice - indicators.atrNow * strategyParams.trailingATR
                      : goldPrice + indicators.atrNow * strategyParams.trailingATR,
                    3
                  );
                  const rrText = `1:${Math.min(
                    MAX_RISK_REWARD,
                    liveLevels.tpDist / Math.max(0.01, liveLevels.stopDist)
                  ).toFixed(1)}`;
                  return (
                    <BotLiveChart
                      symbol="XAU/USD"
                      category="METALS"
                      timeframe={activeTfLabel}
                      digits={3}
                      livePrice={goldPrice}
                      entryPrice={liveLevels.entryPrice}
                      takeProfit={liveLevels.tp}
                      stopLoss={liveLevels.sl}
                      trailingStop={strategyParams.useTrailingStop ? liveTrail : undefined}
                      isBreakEvenArmed={positions.some((p) => p.breakEvenMoved)}
                      rrRatio={rrText}
                      height={360}
                    />
                  );
                })()}
              </div>
            </div>

            {/* COMPACT DOCKED OPEN POSITIONS / JOURNAL / BACKTEST DECK */}
            <div className="jarvis-hud-panel rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-[#041226] border-b border-cyan-500/25 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDeskTab('positions')}
                    className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer ${
                      deskTab === 'positions'
                        ? 'bg-cyan-400 text-[#020a18]'
                        : 'bg-[#020a18] text-slate-300 border border-cyan-500/25'
                    }`}
                  >
                    Positions ({positions.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeskTab('journal')}
                    className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer ${
                      deskTab === 'journal'
                        ? 'bg-cyan-400 text-[#020a18]'
                        : 'bg-[#020a18] text-slate-300 border border-cyan-500/25'
                    }`}
                  >
                    Journal ({closedTrades.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeskTab('backtest')}
                    className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer ${
                      deskTab === 'backtest'
                        ? 'bg-cyan-400 text-[#020a18]'
                        : 'bg-[#020a18] text-slate-300 border border-cyan-500/25'
                    }`}
                  >
                    Backtest & Auto-Tune
                  </button>
                </div>

                {isMt5TerminalActive ? (
                  <span className="text-[11px] font-mono text-emerald-400">
                    MT5 Bridge Live ({lastMt5ContactAgo != null ? `${lastMt5ContactAgo}s` : 'OK'})
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsMt5GuideOpen(true)}
                    className="text-[11px] font-semibold text-amber-300 hover:underline cursor-pointer"
                  >
                    MT5 Bridge Setup
                  </button>
                )}
              </div>

              <div className="p-3">
                {deskTab === 'positions' &&
                  (positions.length > 0 ? (
                    <div className="overflow-x-auto max-h-56 overflow-y-auto">
                      <table className="w-full text-left text-[11px] font-mono">
                        <thead>
                          <tr className="border-b border-cyan-500/20 text-slate-400">
                            <th className="py-2 px-2">Ticket</th>
                            <th className="py-2 px-2">Side</th>
                            <th className="py-2 px-2">Lots</th>
                            <th className="py-2 px-2">Entry</th>
                            <th className="py-2 px-2">Trail SL</th>
                            <th className="py-2 px-2 text-right">P/L</th>
                            <th className="py-2 px-2 text-right">Close</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-cyan-500/10 text-slate-200">
                          {positions.map((pos) => (
                            <tr key={pos.ticket}>
                              <td className="py-2 px-2 text-slate-400">
                                #{pos.ticket}
                                {pos.breakEvenMoved && <span className="ml-1 text-cyan-300">[BE]</span>}
                              </td>
                              <td className={`py-2 px-2 font-bold ${pos.type === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                                {pos.type}
                              </td>
                              <td className="py-2 px-2">{pos.volume.toFixed(2)}</td>
                              <td className="py-2 px-2">${pos.openPrice.toFixed(2)}</td>
                              <td className="py-2 px-2 text-amber-300">${pos.trailingSl.toFixed(2)}</td>
                              <td className={`py-2 px-2 text-right font-bold ${pos.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                {pos.profit >= 0 ? `+$${pos.profit.toFixed(2)}` : `-$${Math.abs(pos.profit).toFixed(2)}`}
                              </td>
                              <td className="py-2 px-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleClosePosition(pos.ticket)}
                                  className="px-2 py-0.5 rounded bg-[#071830] hover:bg-[#0d274d] border border-cyan-500/30 text-slate-200 cursor-pointer"
                                >
                                  Close
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="py-5 text-center text-xs text-slate-400">
                      {isBotRunning
                        ? `Cycle Armed (${strategyParams.maxEntriesPerSignal} trades/cycle) — scanning ${activeTfLabel} bars for qualified entry.`
                        : 'No active positions. Click START BOT or use the Direct Execution Pad.'}
                    </div>
                  ))}

                {deskTab === 'journal' && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                      <span>
                        Net:{' '}
                        <strong className={journalStats.netClosed >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {journalStats.netClosed >= 0 ? `+$${journalStats.netClosed.toFixed(2)}` : `-$${Math.abs(journalStats.netClosed).toFixed(2)}`}
                        </strong>{' '}
                        · Win {journalStats.winRate.toFixed(1)}% · PF {journalStats.profitFactor.toFixed(2)}
                      </span>
                      {closedTrades.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setClosedTrades([])}
                          className="text-rose-400 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    {closedTrades.length > 0 ? (
                      <div className="overflow-x-auto max-h-48 overflow-y-auto">
                        <table className="w-full text-left text-[11px] font-mono">
                          <tbody className="divide-y divide-cyan-500/10 text-slate-300">
                            {closedTrades.slice(0, 20).map((t) => (
                              <tr key={t.id}>
                                <td className={`py-1.5 px-2 font-bold ${t.type === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                                  {t.type} {t.volume.toFixed(2)}
                                </td>
                                <td className="py-1.5 px-2">${t.openPrice.toFixed(2)} → ${t.closePrice.toFixed(2)}</td>
                                <td className="py-1.5 px-2 text-amber-300">{t.exitReason}</td>
                                <td className={`py-1.5 px-2 text-right font-bold ${t.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                  {t.profit >= 0 ? `+$${t.profit.toFixed(2)}` : `-$${Math.abs(t.profit).toFixed(2)}`}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="py-4 text-center text-xs text-slate-500">No closed trades recorded yet.</div>
                    )}
                  </div>
                )}

                {deskTab === 'backtest' && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-slate-300">
                        PF <strong className="text-cyan-300">{backtestResult.profitFactor.toFixed(2)}</strong> · Win{' '}
                        <strong>{backtestResult.winRate.toFixed(1)}%</strong> · Net{' '}
                        <strong className={backtestResult.netProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {backtestResult.netProfit >= 0 ? `+$${backtestResult.netProfit.toFixed(2)}` : `-$${Math.abs(backtestResult.netProfit).toFixed(2)}`}
                        </strong>{' '}
                        <span className="text-[10px] text-slate-400">
                          (-${backtestResult.totalCommissionDollars.toFixed(2)} comm · -$
                          {(backtestResult.totalSlippageDollars ?? 0).toFixed(2)} slip)
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const startBal = broker?.balance && broker.balance > 0 ? broker.balance : 10000;
                          const res = optimizeGoldStrategyParams(liveBars, strategyParams, startBal);
                          setOptResult(res);
                          setStrategyParams(res.bestParams);
                          addLog(
                            `[AUTO-TUNE] Tested ${res.testedCount} setups (70/30 Walk-Forward) on ${liveBars.length} ${activeTfLabel} bars -> Best EMA ${res.bestParams.fastEMA}/${res.bestParams.slowEMA}, ADX ${res.bestParams.minAdxTrend}, BE ${res.bestParams.breakEvenTriggerR}R, Trail ${res.bestParams.trailingATR}x (PF ${res.bestResult.profitFactor.toFixed(2)}, OOS PF ${res.walkForwardSummary.outOfSampleProfitFactor.toFixed(2)}, Net $${res.bestResult.netProfit.toFixed(2)}).`,
                            'profit'
                          );
                        }}
                        disabled={liveBars.length < 30}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-cyan-400/20 hover:bg-cyan-400/30 text-cyan-200 border border-cyan-400/40 font-semibold cursor-pointer disabled:opacity-40"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Auto-Tune (72 Setups)</span>
                      </button>
                    </div>
                    {optResult && (
                      <div className="p-2 rounded bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-200 font-mono">
                        Applied EMA {optResult.bestParams.fastEMA}/{optResult.bestParams.slowEMA} · ADX {optResult.bestParams.minAdxTrend} · PF{' '}
                        {optResult.bestResult.profitFactor.toFixed(2)}
                        {optResult.walkForwardSummary?.enabled
                          ? ` · OOS 30%: PF ${optResult.walkForwardSummary.outOfSampleProfitFactor.toFixed(2)} (${optResult.walkForwardSummary.outOfSampleWinRate.toFixed(1)}% win)`
                          : ''}{' '}
                        ({optResult.testedCount} runs)
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* RIGHT TACTICAL OPERATIONS RAIL (CYCLE OPS + EXECUTION + CONSOLE + EMERGENCY) */}
          <div className="xl:col-span-3 space-y-3.5">
            {/* PANEL D: ACTIVE CYCLE & ACCOUNT OPERATIONS */}
            <div className="jarvis-hud-panel rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
                <span className="text-[11px] font-bold tracking-[0.16em] text-cyan-300 uppercase">
                  ACTIVE OPERATIONS
                </span>
                <div className="flex items-center gap-2 text-[10px] font-mono">
                  <span className="text-cyan-400/80 uppercase">
                    {daemonState.brokerEnvironment}
                    {daemonState.serverRunning ? ` · ${daemonState.ticksProcessed}t` : ''}
                  </span>
                  <span className="text-amber-300">
                    {positions.length}/{strategyParams.maxEntriesPerSignal} TRADES
                  </span>
                </div>
              </div>

              {/* Account Summary */}
              {broker ? (
                <div className="p-2.5 rounded-lg bg-[#041124] border border-cyan-500/25 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300 font-semibold truncate">{broker.brokerName}</span>
                    <span className="text-[10px] font-mono text-emerald-400">#{broker.loginId}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                    <div>
                      <div className="text-[10px] text-slate-400">EQUITY</div>
                      <div className="font-bold text-amber-300">
                        ${(broker.balance + basketProfit).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[10px] text-slate-400">FLOATING P/L</div>
                      <div className={`font-bold ${basketProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {basketProfit >= 0 ? `+$${basketProfit.toFixed(2)}` : `-$${Math.abs(basketProfit).toFixed(2)}`}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={handleSyncBalance}
                      disabled={isSyncingBalance}
                      className="flex-1 py-1 text-[10px] font-semibold rounded bg-[#071830] hover:bg-[#0d274d] text-cyan-200 border border-cyan-500/30 cursor-pointer"
                    >
                      {isSyncingBalance ? 'Sync...' : 'Sync Bal'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsConnectModalOpen(true)}
                      className="flex-1 py-1 text-[10px] font-semibold rounded bg-[#071830] hover:bg-[#0d274d] text-slate-300 border border-cyan-500/30 cursor-pointer"
                    >
                      Switch
                    </button>
                    <button
                      type="button"
                      onClick={handleDisconnectBroker}
                      className="px-2 py-1 text-[10px] font-semibold rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 cursor-pointer"
                    >
                      Drop
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setConnectError(null);
                    setIsConnectModalOpen(true);
                  }}
                  className="w-full py-2.5 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#020a18] text-xs font-black tracking-wide uppercase flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Server className="w-3.5 h-3.5" />
                  Connect Broker / MT5
                </button>
              )}

              {/* Live Glowing Progress Operations */}
              <div className="space-y-2.5 text-xs">
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="text-slate-300">
                      {basketEval.trailArmed ? 'Basket Trail Lock' : 'All-Green Basket Target'}
                    </span>
                    <span className="font-mono font-bold text-amber-300">{basketProgressPercent}%</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-[#071830] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        basketEval.trailArmed
                          ? 'bg-emerald-400 shadow-[0_0_10px_#34d399]'
                          : 'bg-cyan-400 shadow-[0_0_10px_#00e5ff]'
                      }`}
                      style={{ width: `${basketProgressPercent}%` }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="text-slate-300">Cycle Slot Fill</span>
                    <span className="font-mono font-bold text-cyan-300">
                      {positions.length}/{strategyParams.maxEntriesPerSignal}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-[#071830] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-cyan-400 shadow-[0_0_10px_#00e5ff] transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round((positions.length / Math.max(1, strategyParams.maxEntriesPerSignal)) * 100)
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* PANEL E: DIRECT EXECUTION & LIVE CONSOLE */}
            <div className="jarvis-hud-panel rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between border-b border-cyan-500/20 pb-2">
                <span className="text-[11px] font-bold tracking-[0.16em] text-amber-300 uppercase">
                  EXECUTION TERMINAL
                </span>
                <span className="text-[10px] font-mono text-emerald-400">R:R 1:{previewLevels.rr.toFixed(1)}</span>
              </div>

              <div className="grid grid-cols-5 gap-1">
                {[0.01, 0.05, 0.1, 0.25, 0.5].map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setTradeLot(l)}
                    className={`py-1 rounded text-[11px] font-mono font-bold cursor-pointer ${
                      tradeLot === l
                        ? 'bg-amber-400 text-[#020a18]'
                        : 'bg-[#041124] hover:bg-[#0d274d] text-cyan-200 border border-cyan-500/25'
                    }`}
                  >
                    {l.toFixed(2)}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                <input
                  type="number"
                  min="0.01"
                  max="10.0"
                  step="0.01"
                  value={tradeLot}
                  onChange={(e) => setTradeLot(Math.max(0.01, Number(e.target.value)))}
                  className="px-2 py-1 rounded bg-[#030b18] border border-cyan-500/30 text-white font-mono font-bold outline-none"
                />
                <div className="px-2 py-1 rounded bg-[#030b18] border border-rose-500/30 text-rose-400 font-mono font-bold text-center">
                  -${previewLevels.maxRiskUsd.toFixed(0)}
                </div>
                <div className="px-2 py-1 rounded bg-[#030b18] border border-emerald-500/30 text-emerald-400 font-mono font-bold text-center">
                  +${previewLevels.targetProfitUsd.toFixed(0)}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleExecuteTrade('SELL')}
                  disabled={isDispatchingOrder}
                  className="p-2.5 rounded-lg bg-[#1c0a16] hover:bg-[#2b1022] border border-rose-500/50 text-left transition-colors cursor-pointer disabled:opacity-50"
                >
                  <div className="flex items-center justify-between text-[10px] font-bold text-rose-300">
                    <span>SELL</span>
                    <span>BID</span>
                  </div>
                  <div className="text-base font-black font-mono text-white">${bidPrice.toFixed(2)}</div>
                </button>

                <button
                  type="button"
                  onClick={() => handleExecuteTrade('BUY')}
                  disabled={isDispatchingOrder}
                  className="p-2.5 rounded-lg bg-[#061c1a] hover:bg-[#0a2c29] border border-emerald-500/50 text-left transition-colors cursor-pointer disabled:opacity-50"
                >
                  <div className="flex items-center justify-between text-[10px] font-bold text-emerald-300">
                    <span>BUY</span>
                    <span>ASK</span>
                  </div>
                  <div className="text-base font-black font-mono text-white">${askPrice.toFixed(2)}</div>
                </button>
              </div>

              {/* Execution Log Feed */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>LIVE EA TELEMETRY LOG</span>
                  <button type="button" onClick={() => setEaLogs([])} className="hover:text-white cursor-pointer">
                    Clear
                  </button>
                </div>
                <div className="h-36 bg-[#020914] rounded-lg border border-cyan-500/20 p-2 font-mono text-[10px] overflow-y-auto space-y-1">
                  {eaLogs.map((log) => (
                    <div key={log.id} className="flex items-start gap-1.5">
                      <span className="text-slate-600 shrink-0">{log.time}</span>
                      <span
                        className={
                          log.type === 'profit'
                            ? 'text-emerald-400 font-semibold'
                            : log.type === 'trade'
                            ? 'text-cyan-300'
                            : log.type === 'alert'
                            ? 'text-rose-400'
                            : 'text-slate-400'
                        }
                      >
                        {log.text}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* PANEL F: EMERGENCY BOT CONTROL DECK */}
            <div className="rounded-xl p-4 bg-gradient-to-b from-[#1a0912] to-[#080914] border border-rose-500/45 shadow-[0_0_24px_-8px_rgba(244,63,94,0.35)] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-black tracking-[0.18em] text-rose-400 uppercase">
                  EMERGENCY CONTROL
                </span>
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
              </div>

              <button
                type="button"
                onClick={toggleBotRunning}
                className={`w-full py-2.5 px-3 rounded-lg font-black text-xs tracking-wider uppercase flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  isBotRunning
                    ? 'bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-500 hover:to-rose-400 text-white shadow-[0_0_18px_rgba(244,63,94,0.45)]'
                    : 'bg-[#0df2c9] hover:bg-[#40f8d9] text-[#020a18]'
                }`}
              >
                {isBotRunning ? (
                  <>
                    <Square className="w-4 h-4 fill-white" />
                    <span>EMERGENCY STOP BOT</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-[#020a18]" />
                    <span>ARM AUTONOMOUS BOT</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  positions.length > 0
                    ? handleCloseAllPositions('Emergency Manual Liquidation')
                    : setHudViewTab('chart')
                }
                className="w-full py-2 px-3 rounded-lg bg-[#071c36] hover:bg-[#0d2d54] text-cyan-200 border border-cyan-400/45 font-bold text-xs tracking-wider uppercase flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-cyan-400" />
                <span>
                  {positions.length > 0 ? `CLOSE ALL (${positions.length})` : 'TAKE MANUAL CONTROL'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* 3. FULL-FOCUS LIVE CHART WORKSPACE TAB                                */}
      {/* --------------------------------------------------------------------- */}
      {hudViewTab === 'chart' && (
        <div className="space-y-4">
          <div className="jarvis-hud-panel rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-[#041226] border-b border-cyan-500/25 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <BarChart2 className="w-4 h-4 text-cyan-400" />
                <span className="text-sm font-bold text-white">OANDA:XAUUSD PRECISION CHART</span>
                <span className="text-xs font-mono text-amber-300">
                  {activeTfLabel} · {indicators.barsCount} bars ({indicators.source})
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center bg-[#020a18] p-1 rounded-lg border border-cyan-500/25">
                  {[
                    { label: '1m', value: '1' },
                    { label: '5m', value: '5' },
                    { label: '15m', value: '15' },
                    { label: '1H', value: '60' },
                    { label: '4H', value: '240' },
                    { label: '1D', value: 'D' },
                  ].map((tf) => (
                    <button
                      key={tf.value}
                      type="button"
                      onClick={() => setTvInterval(tf.value)}
                      className={`px-2.5 py-1 text-xs font-mono rounded-md cursor-pointer ${
                        tvInterval === tf.value ? 'bg-cyan-400 text-[#020a18] font-bold' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {tf.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center bg-[#020a18] p-1 rounded-lg border border-cyan-500/25">
                  <button
                    type="button"
                    onClick={() => setChartViewMode('tradingview')}
                    className={`px-2.5 py-1 text-xs rounded-md font-semibold cursor-pointer ${
                      chartViewMode === 'tradingview' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400'
                    }`}
                  >
                    TradingView
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartViewMode('execution')}
                    className={`px-2.5 py-1 text-xs rounded-md font-semibold cursor-pointer ${
                      chartViewMode === 'execution' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'
                    }`}
                  >
                    Stops Overlay
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setIsChartFullscreen(!isChartFullscreen)}
                  className="p-1.5 rounded-lg bg-[#020a18] text-cyan-300 border border-cyan-500/25 cursor-pointer"
                  title={isChartFullscreen ? 'Standard Height' : 'Max Height'}
                >
                  {isChartFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                </button>

                <a
                  href="https://www.tradingview.com/symbols/XAUUSD/"
                  target="_blank"
                  rel="noreferrer"
                  className="p-1.5 rounded-lg bg-[#020a18] text-cyan-300 border border-cyan-500/25"
                  title="Open in TradingView"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>

            <div className="p-3">
              {chartViewMode === 'tradingview' ? (
                <TradingViewGoldChart
                  symbol="OANDA:XAUUSD"
                  interval={tvInterval}
                  height={isChartFullscreen ? 650 : 540}
                />
              ) : (() => {
                const isBuyBias = indicators.alignment === 'BULLISH';
                const liveLevels = buildGoldOrderLevels({
                  type: isBuyBias ? 'BUY' : 'SELL',
                  bid: bidPrice,
                  ask: askPrice,
                  atr: indicators.atrNow,
                  stopLossATR: strategyParams.stopLossATR,
                  takeProfitATR: strategyParams.takeProfitATR,
                  decimals: 3,
                });
                const liveTrail = roundGoldPrice(
                  isBuyBias
                    ? goldPrice - indicators.atrNow * strategyParams.trailingATR
                    : goldPrice + indicators.atrNow * strategyParams.trailingATR,
                  3
                );
                const rrText = `1:${Math.min(
                  MAX_RISK_REWARD,
                  liveLevels.tpDist / Math.max(0.01, liveLevels.stopDist)
                ).toFixed(1)}`;
                return (
                  <BotLiveChart
                    symbol="XAU/USD"
                    category="METALS"
                    timeframe={activeTfLabel}
                    digits={3}
                    livePrice={goldPrice}
                    entryPrice={liveLevels.entryPrice}
                    takeProfit={liveLevels.tp}
                    stopLoss={liveLevels.sl}
                    trailingStop={strategyParams.useTrailingStop ? liveTrail : undefined}
                    isBreakEvenArmed={positions.some((p) => p.breakEvenMoved)}
                    rrRatio={rrText}
                    height={isChartFullscreen ? 620 : 510}
                  />
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* 4. FULL TRADE JOURNAL TAB                                             */}
      {/* --------------------------------------------------------------------- */}
      {hudViewTab === 'journal' && (
        <div className="jarvis-hud-panel rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-cyan-500/20">
            <h3 className="text-sm font-bold tracking-wider text-cyan-300 uppercase flex items-center gap-2">
              <History className="w-4 h-4" />
              Closed Trade Journal ({closedTrades.length})
            </h3>
            {closedTrades.length > 0 && (
              <button
                type="button"
                onClick={() => setClosedTrades([])}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#071830] hover:bg-[#0d274d] text-rose-300 border border-rose-500/30 flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear History
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 border border-cyan-500/25 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-cyan-500/20 bg-[#041022]">
            <div className="p-3">
              <div className="text-[11px] text-slate-400">Net Closed P/L</div>
              <div className={`text-base font-bold font-mono mt-0.5 ${journalStats.netClosed >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {journalStats.netClosed >= 0 ? `+$${journalStats.netClosed.toFixed(2)}` : `-$${Math.abs(journalStats.netClosed).toFixed(2)}`}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-slate-400">Win Rate</div>
              <div className="text-base font-bold font-mono text-white mt-0.5">
                {journalStats.winRate.toFixed(1)}% ({journalStats.wins}W / {journalStats.losses}L)
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-slate-400">Profit Factor</div>
              <div className="text-base font-bold font-mono text-cyan-300 mt-0.5">{journalStats.profitFactor.toFixed(2)}</div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-slate-400">Total Executed</div>
              <div className="text-base font-bold font-mono text-slate-200 mt-0.5">{journalStats.total} Trades</div>
            </div>
          </div>

          {closedTrades.length > 0 ? (
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead>
                  <tr className="border-b border-cyan-500/25 text-slate-400">
                    <th className="py-2 px-3">Ticket</th>
                    <th className="py-2 px-3">Side</th>
                    <th className="py-2 px-3">Lots</th>
                    <th className="py-2 px-3">Entry</th>
                    <th className="py-2 px-3">Exit</th>
                    <th className="py-2 px-3">Reason</th>
                    <th className="py-2 px-3">Closed</th>
                    <th className="py-2 px-3 text-right">P/L ($)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-cyan-500/10 text-slate-300">
                  {closedTrades.map((t) => (
                    <tr key={t.id} className="hover:bg-[#071830]">
                      <td className="py-2 px-3 text-slate-400">#{t.ticket}</td>
                      <td className={`py-2 px-3 font-bold ${t.type === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {t.type}
                      </td>
                      <td className="py-2 px-3">{t.volume.toFixed(2)}</td>
                      <td className="py-2 px-3">${t.openPrice.toFixed(3)}</td>
                      <td className="py-2 px-3">${t.closePrice.toFixed(3)}</td>
                      <td className="py-2 px-3 text-amber-300">{t.exitReason}</td>
                      <td className="py-2 px-3 text-slate-500">{t.closeTime}</td>
                      <td className={`py-2 px-3 text-right font-bold ${t.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {t.profit >= 0 ? `+$${t.profit.toFixed(2)}` : `-$${Math.abs(t.profit).toFixed(2)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-slate-500">
              No closed Gold Scalper trades logged yet. Completed TP, SL, Trailing Stop, and Basket exits appear here automatically.
            </div>
          )}
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* 5. FULL OHLCV BACKTEST & AUTO-TUNER TAB                               */}
      {/* --------------------------------------------------------------------- */}
      {hudViewTab === 'backtest' && (
        <div className="jarvis-hud-panel rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-cyan-500/20 text-xs">
            <span className="text-slate-300">
              Simulated on <strong className="text-white">{liveBars.length} real TradingView OANDA:XAUUSD {activeTfLabel} bars</strong> using active Strategy Inputs.
            </span>
            <button
              type="button"
              onClick={() => {
                const startBal = broker?.balance && broker.balance > 0 ? broker.balance : 10000;
                const res = optimizeGoldStrategyParams(liveBars, strategyParams, startBal);
                setOptResult(res);
                setStrategyParams(res.bestParams);
                addLog(
                  `[AUTO-TUNE] Tested ${res.testedCount} setups on ${liveBars.length} ${activeTfLabel} bars -> Best EMA ${res.bestParams.fastEMA}/${res.bestParams.slowEMA}, ADX ${res.bestParams.minAdxTrend}, BE ${res.bestParams.breakEvenTriggerR}R, Trail ${res.bestParams.trailingATR}x, Ext ${res.bestParams.maxEmaExtensionATR}x (PF ${res.bestResult.profitFactor.toFixed(2)}, Net $${res.bestResult.netProfit.toFixed(2)}).`,
                  'profit'
                );
              }}
              disabled={liveBars.length < 30}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-400/20 hover:bg-cyan-400/30 text-cyan-200 border border-cyan-400/45 font-bold cursor-pointer disabled:opacity-40"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Auto-Tune on Live Bars (72 Setups)</span>
            </button>
          </div>

          {optResult && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-emerald-200 space-y-1">
                <div>
                  <strong className="text-emerald-300">Auto-Tuned & Applied ({optResult.testedCount} runs):</strong>{' '}
                  EMA {optResult.bestParams.fastEMA}/{optResult.bestParams.slowEMA} · ADX {optResult.bestParams.minAdxTrend} · BE{' '}
                  {optResult.bestParams.breakEvenTriggerR}R · Trail {optResult.bestParams.trailingATR}x · Max Stretch{' '}
                  {optResult.bestParams.maxEmaExtensionATR}x —{' '}
                  <span className="font-mono text-white font-semibold">
                    PF {optResult.bestResult.profitFactor.toFixed(2)} · Win {optResult.bestResult.winRate.toFixed(1)}% · Net{' '}
                    {optResult.bestResult.netProfit >= 0
                      ? `+$${optResult.bestResult.netProfit.toFixed(2)}`
                      : `-$${Math.abs(optResult.bestResult.netProfit).toFixed(2)}`}
                  </span>
                </div>
                {optResult.walkForwardSummary?.enabled && (
                  <div className="text-[11px] font-mono text-cyan-200/90">
                    70/30 Walk-Forward Verification — In-Sample (70%, {optResult.walkForwardSummary.inSampleBars} bars):{' '}
                    {optResult.walkForwardSummary.inSampleNetProfit >= 0
                      ? `+$${optResult.walkForwardSummary.inSampleNetProfit.toFixed(2)}`
                      : `-$${Math.abs(optResult.walkForwardSummary.inSampleNetProfit).toFixed(2)}`}{' '}
                    | Out-of-Sample (30%, {optResult.walkForwardSummary.outOfSampleBars} bars):{' '}
                    {optResult.walkForwardSummary.outOfSampleNetProfit >= 0
                      ? `+$${optResult.walkForwardSummary.outOfSampleNetProfit.toFixed(2)}`
                      : `-$${Math.abs(optResult.walkForwardSummary.outOfSampleNetProfit).toFixed(2)}`}{' '}
                    · PF {optResult.walkForwardSummary.outOfSampleProfitFactor.toFixed(2)} · Win{' '}
                    {optResult.walkForwardSummary.outOfSampleWinRate.toFixed(1)}%
                  </div>
                )}
              </div>
              <button type="button" onClick={() => setOptResult(null)} className="text-slate-400 hover:text-white cursor-pointer">
                Dismiss
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 border border-cyan-500/25 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-cyan-500/20 bg-[#041022]">
            <div className="p-3">
              <div className="text-[11px] text-slate-400">Net (After Fees)</div>
              <div className={`text-base font-bold font-mono mt-0.5 ${backtestResult.netProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {backtestResult.netProfit >= 0 ? `+$${backtestResult.netProfit.toFixed(2)}` : `-$${Math.abs(backtestResult.netProfit).toFixed(2)}`}
              </div>
              <div className="text-[10px] text-slate-500">
                {backtestResult.netReturnPercent.toFixed(2)}% (-${backtestResult.totalCommissionDollars.toFixed(2)} comm · -$
                {(backtestResult.totalSlippageDollars ?? 0).toFixed(2)} slip)
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-slate-400">Win Rate</div>
              <div className="text-base font-bold font-mono text-white mt-0.5">{backtestResult.winRate.toFixed(1)}%</div>
              <div className="text-[10px] text-slate-500">
                {backtestResult.wins}W / {backtestResult.losses}L ({backtestResult.totalTrades})
              </div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-slate-400">Profit Factor</div>
              <div className="text-base font-bold font-mono text-cyan-300 mt-0.5">{backtestResult.profitFactor.toFixed(2)}</div>
              <div className="text-[10px] text-slate-500">Gross win / loss</div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-slate-400">Max Drawdown</div>
              <div className="text-base font-bold font-mono text-amber-300 mt-0.5">{backtestResult.maxDrawdownPercent.toFixed(2)}%</div>
              <div className="text-[10px] text-slate-500">Peak-to-trough</div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-slate-400">Expectancy</div>
              <div className="text-base font-bold font-mono text-slate-200 mt-0.5">
                {backtestResult.expectancyDollars >= 0 ? `+$${backtestResult.expectancyDollars.toFixed(2)}` : `-$${Math.abs(backtestResult.expectancyDollars).toFixed(2)}`}
              </div>
              <div className="text-[10px] text-slate-500">Avg per fill</div>
            </div>
            <div className="p-3">
              <div className="text-[11px] text-slate-400">Ending Equity</div>
              <div className="text-base font-bold font-mono text-white mt-0.5">
                ${backtestResult.endingBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-[10px] text-slate-500">From ${backtestResult.startingBalance.toLocaleString()}</div>
            </div>
          </div>

          {backtestResult.trades.length > 0 ? (
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead>
                  <tr className="border-b border-cyan-500/25 text-slate-400">
                    <th className="py-2 px-3">Side</th>
                    <th className="py-2 px-3">Lots</th>
                    <th className="py-2 px-3">Entry</th>
                    <th className="py-2 px-3">Exit</th>
                    <th className="py-2 px-3">Exit Reason</th>
                    <th className="py-2 px-3 text-right">P/L ($)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-cyan-500/10 text-slate-300">
                  {backtestResult.trades.map((bt) => (
                    <tr key={bt.id} className="hover:bg-[#071830]">
                      <td className={`py-1.5 px-3 font-bold ${bt.type === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {bt.type}
                      </td>
                      <td className="py-1.5 px-3">{bt.volume.toFixed(2)}</td>
                      <td className="py-1.5 px-3">${bt.openPrice.toFixed(3)}</td>
                      <td className="py-1.5 px-3">${bt.closePrice.toFixed(3)}</td>
                      <td className="py-1.5 px-3 text-amber-300">{bt.exitReason}</td>
                      <td className={`py-1.5 px-3 text-right font-bold ${bt.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {bt.profit >= 0 ? `+$${bt.profit.toFixed(2)}` : `-$${Math.abs(bt.profit).toFixed(2)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="py-6 text-center text-xs text-slate-500">
              No crossovers matched current RSI/EMA filters within the fetched {activeTfLabel} window.
            </div>
          )}
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* MODAL 1: REAL BROKER & 24/7 BRIDGE CONNECT                            */}
      {/* --------------------------------------------------------------------- */}
      {isConnectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="bg-[#0b1120] border border-cyan-500/30 rounded-2xl w-full max-w-xl p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                  <Server className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Real Broker & 24/7 Daemon Bridge</h3>
                  <p className="text-xs text-slate-400">
                    Connect OANDA v20, MetaApi Cloud MT5, Desktop MT5 Two-Way EA, or 24/7 Server Vault
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsConnectModalOpen(false);
                  setConnectError(null);
                }}
                className="w-8 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            {connectError && (
              <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div>{connectError}</div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-[#070b14] p-1.5 rounded-xl border border-slate-800">
              {(
                [
                  { id: 'oanda', label: 'OANDA v20', icon: Server },
                  { id: 'metaapi', label: 'MetaApi MT5', icon: Radio },
                  { id: 'mt5_ea', label: 'Desktop MT5', icon: ExternalLink },
                  { id: 'paper', label: '24/7 Vault', icon: ShieldCheck },
                ] as const
              ).map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setConnectMethod(m.id);
                      setConnectError(null);
                    }}
                    className={`py-2 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      connectMethod === m.id
                        ? 'bg-amber-500 text-slate-950 font-bold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{m.label}</span>
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleConnectBroker} className="space-y-4 text-xs">
              {connectMethod === 'oanda' && (
                <div className="space-y-3">
                  <div
                    className={`p-3.5 rounded-xl border flex items-center justify-between ${
                      daemonState.oandaConfigured
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                        : 'bg-[#070b14] border-slate-800 text-slate-300'
                    }`}
                  >
                    <div>
                      <div className="font-bold">
                        {daemonState.oandaConfigured
                          ? `OANDA v20 Ready (${daemonState.oandaEnv.toUpperCase()})`
                          : 'OANDA Server Secrets Not Configured'}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Direct REST execution + sub-second XAU_USD pricing stream managed securely on the server.
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                        daemonState.oandaConfigured ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {daemonState.oandaConfigured ? 'ONLINE' : 'PENDING'}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#070b14] border border-slate-800 space-y-2 text-slate-300">
                    <div className="font-semibold text-amber-300">Server Environment Variables Required (Zero Browser Keys)</div>
                    <div className="font-mono text-[11px] text-cyan-300 space-y-1 bg-black/60 p-2.5 rounded-lg border border-slate-800">
                      <div>OANDA_API_KEY=&lt;your_oanda_personal_token&gt;</div>
                      <div>OANDA_ACCOUNT_ID=&lt;e.g._101-004-1234567-001&gt;</div>
                      <div>OANDA_ENV=practice | live</div>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Set these variables in your server secrets, then click Verify below to bind live equity & 24/7 XAU/USD order routing.
                    </p>
                  </div>
                </div>
              )}

              {connectMethod === 'metaapi' && (
                <div className="space-y-3">
                  <div
                    className={`p-3.5 rounded-xl border flex items-center justify-between ${
                      daemonState.metaApiConfigured
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                        : 'bg-[#070b14] border-slate-800 text-slate-300'
                    }`}
                  >
                    <div>
                      <div className="font-bold">
                        {daemonState.metaApiConfigured ? 'MetaApi Cloud MT5 Ready' : 'MetaApi Server Secrets Not Configured'}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Supports Exness, IC Markets, FTMO, Deriv MT5, Pepperstone & Prop Firm MT5 servers via cloud API.
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                        daemonState.metaApiConfigured ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {daemonState.metaApiConfigured ? 'ONLINE' : 'PENDING'}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#070b14] border border-slate-800 space-y-2 text-slate-300">
                    <div className="font-semibold text-amber-300">Server Environment Variables Required (Zero Passwords in Browser)</div>
                    <div className="font-mono text-[11px] text-cyan-300 space-y-1 bg-black/60 p-2.5 rounded-lg border border-slate-800">
                      <div>METAAPI_TOKEN=&lt;your_metaapi_jwt_token&gt;</div>
                      <div>METAAPI_ACCOUNT_ID=&lt;your_provisioned_mt5_account_id&gt;</div>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      MT5 passwords stay encrypted inside MetaApi Cloud; only your server daemon communicates with MetaApi.
                    </p>
                  </div>
                </div>
              )}

              {connectMethod === 'mt5_ea' && (
                <div className="space-y-3">
                  <div
                    className={`p-3 rounded-xl border flex items-center justify-between ${
                      daemonState.mt5DesktopActive
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                        : 'bg-[#070b14] border-slate-800 text-slate-300'
                    }`}
                  >
                    <div>
                      <div className="font-bold">
                        {daemonState.mt5DesktopActive ? 'Desktop MT5 Heartbeat LIVE' : 'Waiting for MT5 WebRequest Heartbeat'}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Two-way bridge: executes BUY, SELL, CLOSE & CLOSE_ALL orders on your local MetaTrader 5 terminal.
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                        daemonState.mt5DesktopActive ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {daemonState.mt5DesktopActive ? 'SYNCED' : 'STANDBY'}
                    </span>
                  </div>

                  <div className="bg-[#070b14] p-3 rounded-xl border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400 font-medium">WebRequest Endpoint URL:</span>
                      <button
                        type="button"
                        onClick={handleDownloadCode}
                        className="text-[11px] font-semibold text-amber-300 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3 h-3" /> Download .mq5 v4.50
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={`${
                          typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3000'
                        }/api/ea/webrequest`}
                        className="w-full px-3 py-2 rounded-lg bg-black border border-slate-800 text-amber-300 font-mono text-[11px] select-all outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const url = `${
                            typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3000'
                          }/api/ea/webrequest`;
                          navigator.clipboard.writeText(url);
                          addLog('[BRIDGE] WebRequest URL copied to clipboard.', 'info');
                        }}
                        className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium cursor-pointer flex items-center gap-1 shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" /> Copy
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">MT5 Account # (Label)</label>
                      <input
                        type="text"
                        value={mt5LoginInput}
                        onChange={(e) => setMt5LoginInput(e.target.value)}
                        placeholder="e.g. 5218903"
                        className="w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">Terminal Balance ($)</label>
                      <input
                        type="number"
                        min={10}
                        step="1"
                        value={mt5BalInput}
                        onChange={(e) => setMt5BalInput(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {connectMethod === 'paper' && (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-xl bg-[#070b14] border border-cyan-500/25 space-y-2 text-slate-300">
                    <div className="font-bold text-cyan-300">24/7 Autonomous Server Paper Vault</div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Runs continuously inside the Node server daemon even when your browser closes, simulating XAU/USD spread,
                      ${strategyParams.commissionPerLotDollars.toFixed(2)}/lot commission, and {strategyParams.slippagePoints ?? 12}pt slippage against live market prices.
                    </p>
                  </div>
                  <div>
                    <label className="block text-slate-400 font-medium mb-1">Starting Capital ($50 – $1,000,000)</label>
                    <input
                      type="number"
                      min={50}
                      max={1000000}
                      step="100"
                      value={paperVaultBalance}
                      onChange={(e) => setPaperVaultBalance(Number(e.target.value))}
                      className="w-full px-3 py-2.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsConnectModalOpen(false);
                    setConnectError(null);
                  }}
                  className="px-4 py-2 rounded-xl text-slate-400 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isConnecting}
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold cursor-pointer flex items-center gap-2"
                >
                  {isConnecting ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin text-slate-950" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <span>
                      {connectMethod === 'oanda'
                        ? 'Verify & Activate OANDA v20'
                        : connectMethod === 'metaapi'
                        ? 'Verify & Activate MetaApi MT5'
                        : connectMethod === 'mt5_ea'
                        ? 'Link Desktop MT5 EA'
                        : 'Activate 24/7 Server Vault'}
                    </span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* MODAL 2: MQL5 SOURCE CODE MODAL                                       */}
      {/* --------------------------------------------------------------------- */}
      {isCodeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#0b1120] border border-slate-800 rounded-2xl w-full max-w-4xl p-6 shadow-2xl space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 shrink-0">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Flame className="w-4 h-4 text-amber-400" />
                  MQL5 Expert Advisor · Gold Scalper EA v4.50 Two-Way
                </h3>
                <p className="text-xs text-slate-400">
                  Synchronized with your live Strategy Inputs, Break-Even, Trailing SL, Prop Cap & Two-Way WebRequest Bridge.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 cursor-pointer"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCode ? 'Copied!' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCode}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .mq5</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsCodeModalOpen(false)}
                  className="text-slate-500 hover:text-slate-300 text-lg leading-none ml-2 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto bg-[#070b14] p-4 rounded-lg border border-slate-800/80 font-mono text-xs text-slate-300 leading-relaxed">
              <pre>{generatedMql5Code}</pre>
            </div>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* MODAL 3: MT5 TERMINAL TWO-WAY SETUP GUIDE                             */}
      {/* --------------------------------------------------------------------- */}
      {isMt5GuideOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="bg-[#0b1120] border border-slate-800 rounded-2xl w-full max-w-xl p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div>
                <h3 className="text-base font-bold text-white">Link Desktop MetaTrader 5</h3>
                <p className="text-xs text-slate-400">3 steps to sync live MT5 XAUUSD positions with this terminal</p>
              </div>
              <button
                type="button"
                onClick={() => setIsMt5GuideOpen(false)}
                className="w-8 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3.5 rounded-xl bg-[#070b14] border border-slate-800 space-y-1.5">
                <div className="font-bold text-white">1. Allow WebRequest in MT5</div>
                <p className="text-slate-400 text-[11px]">
                  Press <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 font-mono">Ctrl + O</kbd> &gt;{' '}
                  <strong className="text-slate-200">Expert Advisors</strong> &gt; enable{' '}
                  <strong className="text-emerald-400">Allow Algo Trading</strong> and{' '}
                  <strong className="text-emerald-400">Allow WebRequest for listed URL</strong>.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-[#070b14] border border-slate-800 space-y-2">
                <div className="font-bold text-white">2. Add WebRequest Bridge URL</div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={`${
                      typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3000'
                    }/api/ea/webrequest`}
                    className="w-full px-3 py-2 rounded-lg bg-black border border-slate-800 text-amber-300 font-mono text-[11px] select-all outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const url = `${
                        typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3000'
                      }/api/ea/webrequest`;
                      navigator.clipboard.writeText(url);
                      addLog('[SETUP] MT5 WebRequest URL copied to clipboard.', 'info');
                    }}
                    className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold cursor-pointer flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-[#070b14] border border-slate-800 space-y-1.5">
                <div className="font-bold text-white">3. Compile &amp; Attach .mq5 EA</div>
                <p className="text-slate-400 text-[11px]">
                  Download the <strong className="text-amber-300">.mq5</strong> file, compile in MetaEditor (<kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-200 font-mono">F4</kbd>), and attach it to your XAUUSD {activeTfLabel} chart.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setIsMt5GuideOpen(false);
                  setIsCodeModalOpen(true);
                }}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download .mq5 EA
              </button>
              <button
                type="button"
                onClick={() => setIsMt5GuideOpen(false)}
                className="px-3 py-2 rounded-xl text-slate-400 hover:text-white text-xs cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
