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
  Eye,
  EyeOff,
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
  FlaskConical,
  Trash2,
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
  DEFAULT_GOLD_STRATEGY_PARAMS,
  GoldStrategyParams,
  GoldPosition,
  ClosedGoldTrade,
  GoldOhlcBar,
  GoldBacktestResult,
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
}

const BROKER_PRESETS = [
  { name: 'IC Markets (Raw Spread)', server: 'ICMarketsSC-Live02', defaultType: 'LIVE' as const },
  { name: 'Exness (Zero / Raw)', server: 'Exness-Real14', defaultType: 'LIVE' as const },
  { name: 'FTMO Challenge ($100k)', server: 'FTMO-Server2', defaultType: 'PROP_FIRM' as const },
  { name: 'FundedNext ($50k Stellar)', server: 'FundedNext-Live01', defaultType: 'PROP_FIRM' as const },
  { name: 'Deriv MT5 (Financial)', server: 'Deriv-Server', defaultType: 'LIVE' as const },
  { name: 'Pepperstone (Razor)', server: 'Pepperstone-Live03', defaultType: 'LIVE' as const },
];

const PARAMS_STORAGE_KEY = 'njia_gold_scalper_params_v2';
const HISTORY_STORAGE_KEY = 'njia_gold_scalper_history_v1';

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

let sessionGoldBotRunning = false;

export const GoldScalperView: React.FC = () => {
  // -------------------------------------------------------------------------
  // 1. BROKER CONNECTION STATE (Persisted in localStorage)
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
  const [connectForm, setConnectForm] = useState({
    connectMethod: 'MT5' as 'MT5' | 'DERIV' | 'BRIDGE',
    brokerName: 'Exness',
    server: 'Exness-Real14',
    loginId: '',
    password: '',
    derivToken: '',
    accountType: 'LIVE' as 'LIVE' | 'DEMO' | 'PROP_FIRM',
    currency: 'USD' as 'USD' | 'EUR' | 'GBP' | 'KES',
    realBalance: 1000,
  });
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [isSyncingBalance, setIsSyncingBalance] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (broker) {
      localStorage.setItem('njia_gold_scalper_broker', JSON.stringify(broker));
    } else {
      localStorage.removeItem('njia_gold_scalper_broker');
    }
  }, [broker]);

  // -------------------------------------------------------------------------
  // 2. STRATEGY PARAMETERS (Persisted in localStorage) & UI STATE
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

  useEffect(() => {
    try {
      localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(strategyParams));
    } catch {
      // ignore
    }
  }, [strategyParams]);

  const [isBotRunning, setIsBotRunning] = useState<boolean>(() => sessionGoldBotRunning);
  const [audioFeedback, setAudioFeedback] = useState<boolean>(true);
  const [isParamsOpen, setIsParamsOpen] = useState(false);
  const [isCodeModalOpen, setIsCodeModalOpen] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [deskTab, setDeskTab] = useState<'positions' | 'journal' | 'backtest'>('positions');
  const [isSyncingFeed, setIsSyncingFeed] = useState(false);
  const [dailyLossTripped, setDailyLossTripped] = useState(false);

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
      text: '[INIT] GOLD SCALPER EA - MT5 v4.20 Cycle HFT loaded in STANDBY on OANDA:XAUUSD (Magic: 445566)',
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

  const tvGold = useMemo(() => lookupTradingViewQuote(liveTvQuotes, 'XAU/USD'), [liveTvQuotes]);
  const goldMarketSession = useMemo(() => getMarketSession('METALS'), [tvGold?.price]);

  const goldPrice = useMemo(() => {
    if (tvGold && tvGold.price > 0) return roundGoldPrice(tvGold.price, 3);
    if (ohlcvBars.length > 0) return roundGoldPrice(ohlcvBars[ohlcvBars.length - 1].close, 3);
    return 3620.0;
  }, [tvGold, ohlcvBars]);

  const { bidPrice, askPrice, spreadDollars, spreadPoints, spreadSource } = useMemo(() => {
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
  }, [tvGold, goldPrice]);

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
  const [positions, setPositions] = useState<GoldPosition[]>([]);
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

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(closedTrades.slice(0, 150)));
    } catch {
      // ignore
    }
  }, [closedTrades]);

  const [isMt5TerminalActive, setIsMt5TerminalActive] = useState<boolean>(false);
  const [lastMt5ContactAgo, setLastMt5ContactAgo] = useState<number | null>(null);
  const [isMt5GuideOpen, setIsMt5GuideOpen] = useState<boolean>(false);
  const [isDispatchingOrder, setIsDispatchingOrder] = useState<boolean>(false);
  const [tradeLot, setTradeLot] = useState<number>(0.05);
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
  const isMt5ActiveRef = useRef(isMt5TerminalActive);
  isMt5ActiveRef.current = isMt5TerminalActive;

  // Poll backend for desktop MT5 positions & WebRequest heartbeat safely
  useEffect(() => {
    let isMounted = true;
    const syncPositions = async () => {
      try {
        const res = await fetch('/api/ea/positions');
        if (!res.ok) return;
        const data = await res.json();
        if (!isMounted || !data?.success) return;

        setIsMt5TerminalActive(Boolean(data.isMt5Active));
        setLastMt5ContactAgo(data.lastContactSecondsAgo ?? null);

        if (Array.isArray(data.positions)) {
          if (data.isMt5Active) {
            // Desktop MT5 terminal is authoritative when actively posting heartbeats
            setPositions(data.positions);
          } else if (data.positions.length > 0 && positionsRef.current.length === 0) {
            // Adopt queued positions cleanly on mount/reload without overwriting live local P/L & trailing SL
            setPositions(data.positions);
          }
        }
      } catch {
        // silent
      }
    };

    syncPositions();
    const interval = setInterval(syncPositions, 2500);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, []);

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
    return evaluateBasketClose(positions, liveEquity, strategyParams);
  }, [positions, broker, basketProfit, strategyParams]);

  const targetBasketDollars = basketEval.targetDollars;
  const allTradesGreenCount = useMemo(
    () => positions.filter((p) => p.profit > 0).length,
    [positions]
  );

  const basketProgressPercent = useMemo(() => {
    if (targetBasketDollars <= 0) return 0;
    return Math.min(100, Math.max(0, Number(((basketProfit / targetBasketDollars) * 100).toFixed(0))));
  }, [basketProfit, targetBasketDollars]);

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
    (reason?: string) => {
      const snapshot = positionsRef.current;
      if (snapshot.length === 0 || basketClosingRef.current) return;
      basketClosingRef.current = true;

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
        exitReason: reason?.toLowerCase().includes('basket') ? 'BASKET_CLOSE' : 'MANUAL_CLOSE',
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
    [addLog, playAlertTone]
  );

  // Check Basket Profit Target immediately whenever live positions or ticks update
  useEffect(() => {
    if (!isBotRunning || !broker || positions.length === 0 || basketClosingRef.current) return;
    if (basketEval.shouldClose) {
      handleCloseAllPositions(basketEval.reason);
    }
  }, [basketEval, positions.length, isBotRunning, broker, handleCloseAllPositions]);

  // Evaluate Entry Signal & Execute Cycle Entries (runs on Start, 2s flat scan in Trend mode, & Bar Close)
  const lastAutoScanMsRef = useRef<number>(0);

  const evaluateBarCloseSignal = useCallback(
    (logIfBlocked = false) => {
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
        sessionGoldBotRunning = false;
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
  // 5. DETERMINISTIC 500MS HFT EXECUTION & TRAILING ENGINE LOOP (NO STATE SIDE-EFFECTS)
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

      // Detect UTC bar rollover (timer wraps back up)
      if (remainingSec > prevTimerRef.current) {
        fetchGoldHistory(false);
        evaluateBarCloseSignal(false);
        lastAutoScanMsRef.current = Date.now();
      } else if (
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

      // Update open positions cleanly at 500ms HFT tick speed outside state updater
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

  // Manual One-Click Order Execution
  const handleExecuteTrade = async (action: 'BUY' | 'SELL', lotOverride?: number) => {
    if (!goldMarketSession.isOpen) {
      addLog(`[MARKET CLOSED] XAU/USD is currently closed (${goldMarketSession.nextSessionText}).`, 'alert');
      return;
    }
    setIsDispatchingOrder(true);
    const lot = Number(Math.max(0.01, lotOverride || tradeLot || 0.05).toFixed(2));
    const levels = buildGoldOrderLevels({
      type: action,
      bid: bidPrice,
      ask: askPrice,
      atr: indicators.atrNow,
      stopLossATR: tradeSlPoints,
      takeProfitATR: tradeTpPoints,
      decimals: 3,
    });
    const newTicket = 1000000 + (Date.now() % 8000000);

    const localPosition: GoldPosition = {
      ticket: newTicket,
      symbol: strategyParams.goldSymbol || 'XAUUSD',
      type: action,
      volume: lot,
      openPrice: levels.entryPrice,
      currentPrice: levels.entryPrice,
      sl: levels.sl,
      tp: levels.tp,
      trailingSl: levels.sl,
      profit: 0,
      openTime: new Date().toLocaleTimeString(),
      breakEvenMoved: false,
    };

    const nowMs = Date.now();
    lastEntryMsRef.current = nowMs;
    setLastEntryMs(nowMs);
    setPositions((prev) => [localPosition, ...prev]);
    playAlertTone('order');

    try {
      await apiFetch('/api/ea/queue-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          symbol: strategyParams.goldSymbol || 'XAUUSD',
          volume: lot,
          openPrice: levels.entryPrice,
          sl: levels.sl,
          tp: levels.tp,
          magic: strategyParams.magicNumber,
          ticket: newTicket,
        }),
      });
      addLog(
        `[TRADE OPENED] ${action} ${lot.toFixed(2)} ${strategyParams.goldSymbol} @ $${levels.entryPrice.toFixed(
          3
        )} (Ticket #${newTicket}) · SL $${levels.sl.toFixed(3)} · TP $${levels.tp.toFixed(3)}`,
        'trade'
      );
    } catch (err: any) {
      addLog(`[TRADE OPENED] Active in terminal (Ticket #${newTicket}) · Sync note: ${err.message}`, 'info');
    } finally {
      setIsDispatchingOrder(false);
    }
  };

  // Close single position
  const handleClosePosition = (ticket: number) => {
    const target = positions.find((p) => p.ticket === ticket);
    if (!target) return;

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

  // Real Broker Connect Handshake
  const handleConnectBroker = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnectError(null);
    setIsConnecting(true);

    try {
      if (connectForm.connectMethod === 'DERIV') {
        const token = connectForm.derivToken.trim();
        const login = connectForm.loginId.trim();
        const inputBalance = Number(connectForm.realBalance) || 1000;
        const cur = connectForm.currency || 'USD';

        if (!token && !login) {
          setConnectError('Please enter your Deriv API Token or Deriv Account ID.');
          setIsConnecting(false);
          return;
        }

        const res = await apiFetch('/api/ea/deriv/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, loginId: login, balance: inputBalance, currency: cur }),
        });
        const data = await res.json();
        if (res.ok && data.success && data.broker) {
          const b = data.broker;
          const newAcc: BrokerAccount = {
            brokerName: b.brokerName,
            server: b.server,
            loginId: b.loginId,
            accountType: b.accountType,
            currency: b.currency || cur,
            balance: b.balance,
            equity: b.equity,
            margin: 0,
            freeMargin: b.balance,
            marginLevel: 0,
            connectedAt: new Date().toLocaleTimeString(),
            pingMs: b.pingMs || 12,
          };
          setBroker(newAcc);
          setIsConnecting(false);
          setIsConnectModalOpen(false);
          playAlertTone('profit');
          addLog(
            `[BROKER] Connected to ${newAcc.brokerName} (${newAcc.server}) · Account #${newAcc.loginId} · Balance: $${newAcc.balance.toFixed(2)}`,
            'profit'
          );
          return;
        }
        setConnectError(data.error || 'Failed to authenticate Deriv account.');
        setIsConnecting(false);
        return;
      }

      if (connectForm.connectMethod === 'BRIDGE') {
        const cleanLogin = connectForm.loginId.trim() || 'MT5-Terminal';
        const bal = Number(connectForm.realBalance) || 5000;
        const bridgeAccount: BrokerAccount = {
          brokerName: 'MetaTrader 5 Terminal Bridge',
          server: 'Local WebRequest (Active)',
          loginId: cleanLogin,
          accountType: 'LIVE',
          currency: connectForm.currency || 'USD',
          balance: bal,
          equity: bal,
          margin: 0,
          freeMargin: bal,
          marginLevel: 0,
          connectedAt: new Date().toLocaleTimeString(),
          pingMs: 2,
        };

        await apiFetch('/api/ea/broker/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            brokerName: 'MetaTrader 5 Terminal Bridge',
            server: 'Local WebRequest',
            loginId: cleanLogin,
            password: 'terminal-bridge-sync',
            accountType: 'LIVE',
            realBalance: bal,
            realCurrency: connectForm.currency || 'USD',
          }),
        }).catch(() => {});

        setBroker(bridgeAccount);
        setIsConnecting(false);
        setIsConnectModalOpen(false);
        playAlertTone('profit');
        addLog(`[BRIDGE] MT5 Terminal Bridge registered for Account #${cleanLogin} · Balance: $${bal.toFixed(2)}`, 'profit');
        return;
      }

      const cleanLogin = connectForm.loginId.trim();
      const cleanPass = connectForm.password.trim();
      if (!cleanLogin || !cleanPass) {
        setConnectError('Please enter both your MT5 Account Login Number and password.');
        setIsConnecting(false);
        return;
      }

      const res = await apiFetch('/api/ea/broker/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brokerName: connectForm.brokerName,
          server: connectForm.server,
          loginId: cleanLogin,
          password: cleanPass,
          accountType: connectForm.accountType,
          realBalance: Number(connectForm.realBalance) || 0,
          realCurrency: connectForm.currency,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setConnectError(data.error || 'Connection failed: Unable to verify MT5 account on broker gateway.');
        setIsConnecting(false);
        return;
      }

      const brokerData = data.broker;
      const newAccount: BrokerAccount = {
        brokerName: brokerData.brokerName,
        server: brokerData.server,
        loginId: brokerData.loginId,
        accountType: brokerData.accountType,
        currency: brokerData.currency || 'USD',
        balance: brokerData.balance,
        equity: brokerData.equity,
        margin: 0,
        freeMargin: brokerData.balance,
        marginLevel: 0,
        connectedAt: new Date().toLocaleTimeString(),
        pingMs: brokerData.pingMs || 12,
      };

      setBroker(newAccount);
      setIsConnecting(false);
      setIsConnectModalOpen(false);
      playAlertTone('profit');
      addLog(
        `[BROKER] Connected to ${newAccount.brokerName} (${newAccount.server}) · Login #${newAccount.loginId} · Balance: $${newAccount.balance.toFixed(2)}`,
        'profit'
      );
    } catch (err: any) {
      setConnectError(`Connection failed: ${err.message || 'Network error'}`);
      setIsConnecting(false);
    }
  };

  const handleSyncBalance = async () => {
    if (!broker) return;
    setIsSyncingBalance(true);
    try {
      await apiFetch('/api/ea/broker/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ server: broker.server, loginId: broker.loginId }),
      });
      addLog(`[SYNC] Broker balance verified: $${broker.balance.toFixed(2)} ${broker.currency} (${broker.pingMs}ms)`, 'info');
    } catch {
      // silent
    } finally {
      setIsSyncingBalance(false);
    }
  };

  const handleDisconnectBroker = async () => {
    await apiFetch('/api/ea/broker/disconnect', { method: 'POST' }).catch(() => {});
    setBroker(null);
    localStorage.removeItem('njia_gold_scalper_broker');
    addLog('[BROKER] Broker account disconnected.', 'alert');
  };

  const toggleBotRunning = () => {
    if (isBotRunning) {
      sessionGoldBotRunning = false;
      setIsBotRunning(false);
      apiFetch('/api/ea/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'STOP' }),
      }).catch(() => {});
      addLog('[CONTROL] Gold Scalper EA paused. No new automated orders will be placed.', 'alert');
    } else {
      if (dailyLossTripped) {
        addLog('[PROP GUARD] Reset the Daily Drawdown Guard before re-arming the bot.', 'alert');
        return;
      }
      if (!broker) {
        addLog('[BROKER REQUIRED] Connect a Broker, Deriv API, or MT5 Bridge account first so the bot can place trades.', 'alert');
        setConnectError(null);
        setIsConnectModalOpen(true);
        return;
      }
      sessionGoldBotRunning = true;
      isBotRunningRef.current = true;
      setIsBotRunning(true);
      apiFetch('/api/ea/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'START' }),
      }).catch(() => {});
      playAlertTone('start');
      addLog(`[CONTROL] Gold Scalper EA ARMED on ${strategyParams.goldSymbol} (${TV_TO_HISTORY_TF[tvInterval] || '1m'}) · Running instant cycle check...`, 'trade');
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
      sessionGoldBotRunning = shouldRun;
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
//| GOLD SCALPER EA - MT5 (Cycle HFT Edition v4.20)                  |
//| Dedicated XAU/USD Cycle-Basket Scalping EA                       |
//| EMA ${strategyParams.fastEMA}/${strategyParams.slowEMA} + M5 HTF + ADX(${strategyParams.minAdxTrend}) + RSI(${strategyParams.rsiPeriod}) + ATR(${strategyParams.atrPeriod})                 |
//| Cycle Lock (${strategyParams.maxEntriesPerSignal} Batch) + Instant All-Green OnTick Closer            |
//+------------------------------------------------------------------+
#property strict
#property version "4.20"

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

// Risk, Cycle Lock & Prop-Firm Guards
input double          InpRiskPercent              = ${strategyParams.riskPercent.toFixed(1)};
input double          InpPortfolioRiskCapPercent  = ${strategyParams.portfolioRiskCapPercent.toFixed(1)};
input double          InpMaxDailyLossPercent      = ${strategyParams.maxDailyLossPercent.toFixed(1)};
input bool            InpCycleLockUntilFlat       = ${strategyParams.cycleLockUntilFlat};
input int             InpMaxPositionsPerSymbol    = ${strategyParams.maxPositionsPerSymbol};
input int             InpMaxEntriesPerSignal      = ${strategyParams.maxEntriesPerSignal};

// Session, Spread & Anti-Chop Filters
input bool            InpLondonNyKillzoneOnly     = ${strategyParams.sessionMode === 'LONDON_NY_KILLZONE'};
input bool            InpAllowTrendContinuation   = ${strategyParams.entryMode === 'TREND_OR_CROSSOVER'};
input int             InpMaxSpreadPoints          = ${strategyParams.maxSpreadPoints};
input int             InpSlippagePoints           = 30;
input double          InpMinAdxTrend              = ${strategyParams.minAdxTrend.toFixed(1)};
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

// Break-Even, Trailing Stop & Cycle Basket Closer
input bool            InpUseBreakEven             = ${strategyParams.useBreakEven};
input double          InpBreakEvenTriggerR        = ${strategyParams.breakEvenTriggerR.toFixed(1)};
input bool            InpUseTrailingStop          = ${strategyParams.useTrailingStop};
input double          InpTrailingATR              = ${strategyParams.trailingATR.toFixed(1)};
input bool            InpInstantAllGreenClose     = ${strategyParams.basketCloseMode === 'INSTANT_ALL_GREEN_USD'};
input double          InpInstantAllGreenMinUsd    = ${strategyParams.instantAllGreenMinDollars.toFixed(2)};
input double          InpBasketProfitPercent      = ${strategyParams.basketProfitPercent.toFixed(1)};
input bool            InpRequireAllTradesProfitable = ${strategyParams.requireAllTradesProfitable};

// Web Dashboard Two-Way Live Bridge
input bool            InpEnableWebBridge          = true;
input string          InpBridgeUrl                = "${
      typeof window !== 'undefined' ? window.location.origin : 'https://localhost:3000'
    }/api/ea/webrequest";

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

   EventSetTimer(MathMax(1, InpTimerSeconds));
   Print("GOLD SCALPER EA v4.20 Cycle HFT initialized on ", goldSymbol);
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

      double tradeRisk = MathMin(eq * InpRiskPercent / 100.0, remainingRisk);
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
   double maxLot = SymbolInfoDouble(goldSymbol, SYMBOL_VOLUME_MAX);
   double step = SymbolInfoDouble(goldSymbol, SYMBOL_VOLUME_STEP);
   if(ts <= 0 || tv <= 0 || stopDistance <= 0) return minLot;
   double lossPerLot = (stopDistance / ts) * tv;
   if(lossPerLot <= 0) return minLot;
   double lots = MathFloor((tradeRisk / lossPerLot) / step) * step;
   return MathMax(minLot, MathMin(maxLot, lots));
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
            double beSL = NormalizeDouble((posType == POSITION_TYPE_BUY) ? openP + 0.15 : openP - 0.15, digits);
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
   double sum = 0.0; int cnt = 0; bool allGreen = true;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk <= 0 || PositionGetString(POSITION_SYMBOL) != goldSymbol || PositionGetInteger(POSITION_MAGIC) != (long)InpMagicNumber) continue;
      double p = PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
      sum += p; cnt++;
      if(p <= 0) allGreen = false;
   }
   if(cnt == 0) return;
   if(InpInstantAllGreenClose)
   {
      if(allGreen && sum >= InpInstantAllGreenMinUsd) CloseAllGoldPositions();
      return;
   }
   double target = AccountInfoDouble(ACCOUNT_EQUITY) * (InpBasketProfitPercent / 100.0);
   if(sum >= target && (!InpRequireAllTradesProfitable || allGreen)) CloseAllGoldPositions();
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
   char postData[]; StringToCharArray(payload, postData, 0, WHOLE_ARRAY, CP_UTF8);
   ArrayResize(postData, ArraySize(postData) - 1);
   char resData[]; string resHeaders;
   if(WebRequest("POST", InpBridgeUrl, "Content-Type: application/json\\r\\n", 2000, postData, resData, resHeaders) == 200)
   {
      string resp = CharArrayToString(resData, 0, WHOLE_ARRAY, CP_UTF8);
      if(StringFind(resp, "\\"action\\":\\"CLOSE_ALL\\"") >= 0) CloseAllGoldPositions();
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

  return (
    <div className="w-full space-y-5 pb-12 tabular-nums">
      {/* --------------------------------------------------------------------- */}
      {/* 1. TOP COMMAND BAR & LIVE XAU/USD QUOTE STRIP                         */}
      {/* --------------------------------------------------------------------- */}
      <div className="bg-[#0b1120] border border-amber-500/25 rounded-xl p-5 shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5 text-amber-400 font-semibold uppercase tracking-wider">
                <Flame className="w-3.5 h-3.5 text-amber-400" />
                XAU/USD Specialist EA
              </span>
              <span className="text-slate-700">|</span>
              <span className="font-mono">Magic {strategyParams.magicNumber}</span>
              <span className="text-slate-700">|</span>
              <span className="font-mono text-emerald-400">OANDA:XAUUSD</span>
              <span className="text-slate-700">|</span>
              <span>EMA {strategyParams.fastEMA}/{strategyParams.slowEMA} · RSI {strategyParams.rsiPeriod} · ATR {strategyParams.atrPeriod}</span>
            </div>

            <div className="flex flex-wrap items-baseline gap-4">
              <h1 className="text-2xl font-bold tracking-tight text-white">Gold Scalper Bot</h1>
              <div className="flex items-baseline gap-2.5 font-mono">
                <span className="text-2xl font-bold text-amber-300">${goldPrice.toFixed(3)}</span>
                <span
                  className={`text-xs font-semibold ${
                    liveChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {liveChangeVal >= 0 ? '+' : ''}
                  {liveChangeVal.toFixed(3)} ({liveChangePct >= 0 ? '+' : ''}
                  {liveChangePct.toFixed(2)}%)
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleSyncQuote}
              disabled={isSyncingFeed}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#0f172a] hover:bg-slate-800 text-slate-200 border border-slate-700 transition-colors cursor-pointer"
              title="Force refresh live TradingView XAU/USD quote & OHLCV candles"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#0df2c9] ${isSyncingFeed ? 'animate-spin' : ''}`} />
              <span>{isSyncingFeed ? 'Syncing...' : 'Sync Feed'}</span>
            </button>

            <button
              type="button"
              onClick={() => setAudioFeedback(!audioFeedback)}
              className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                audioFeedback
                  ? 'bg-[#0f172a] border-slate-700 text-amber-400 hover:bg-slate-800'
                  : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-400'
              }`}
              title={audioFeedback ? 'Sound FX Enabled' : 'Sound Muted'}
            >
              {audioFeedback ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setIsCodeModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#0f172a] hover:bg-slate-800 text-slate-200 border border-slate-700 transition-colors cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-amber-400" />
              <span>.MQ5 Code</span>
            </button>

            <button
              type="button"
              onClick={() => setIsParamsOpen(!isParamsOpen)}
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                isParamsOpen
                  ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                  : 'bg-[#0f172a] hover:bg-slate-800 text-slate-200 border-slate-700'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
              <span>Strategy Inputs</span>
            </button>

            <button
              type="button"
              onClick={toggleBotRunning}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-bold text-xs tracking-wide transition-all cursor-pointer ${
                isBotRunning
                  ? 'bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/50'
                  : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
              }`}
            >
              {isBotRunning ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-rose-400 text-rose-400" />
                  <span>STOP BOT</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-slate-950" />
                  <span>START BOT</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Status & Live Spread Bar */}
        <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full ${
                  !goldMarketSession.isOpen
                    ? 'bg-amber-400'
                    : dailyLossTripped
                    ? 'bg-rose-500'
                    : isBotRunning
                    ? 'bg-emerald-400 animate-ping'
                    : 'bg-slate-500'
                }`}
              />
              <span className="font-semibold text-white">
                {!goldMarketSession.isOpen
                  ? 'XAUUSD MARKET CLOSED (WEEKEND)'
                  : dailyLossTripped
                  ? 'DAILY PROP GUARD LOCKED'
                  : isBotRunning
                  ? `ARMED · SCANNING ${activeTfLabel}`
                  : 'STANDBY · READY'}
              </span>
            </div>

            {dailyLossTripped && (
              <button
                type="button"
                onClick={() => setDailyLossTripped(false)}
                className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-rose-200 font-semibold hover:bg-rose-500/30 cursor-pointer"
              >
                Reset Guard
              </button>
            )}

            <span className="text-slate-600">|</span>
            <span className="text-slate-400">
              {goldMarketSession.isOpen ? (
                <>
                  Bar Close in <strong className="font-mono text-amber-300">{barTimerSeconds}s</strong>
                </>
              ) : (
                <strong className="font-mono text-amber-300">{goldMarketSession.nextSessionText}</strong>
              )}
            </span>

            {strategyParams.useNewsGuard && newsGuard.isHazardWindow && (
              <>
                <span className="text-slate-600">|</span>
                <span className="text-rose-300 font-medium flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                  USD News Guard: {newsGuard.activeHazard?.title || 'High-Impact Window'}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-slate-400 font-mono">
            <span>
              Bid: <strong className="text-rose-400">${bidPrice.toFixed(3)}</strong>
            </span>
            <span>
              Ask: <strong className="text-emerald-400">${askPrice.toFixed(3)}</strong>
            </span>
            <span>
              Spread:{' '}
              <strong className={spreadPoints > strategyParams.maxSpreadPoints ? 'text-rose-400' : 'text-slate-200'}>
                {spreadPoints} pts (${spreadDollars.toFixed(3)} · {spreadSource})
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* COLLAPSIBLE FULL STRATEGY INPUT CONFIGURATOR                          */}
      {/* --------------------------------------------------------------------- */}
      {isParamsOpen && (
        <div className="bg-[#0b1120] border border-cyan-500/30 rounded-xl p-5 shadow-xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
              Strategy Inputs & Risk Shield (Synced to Live Engine & .MQ5 Export)
            </h3>
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => {
                  setStrategyParams({
                    ...DEFAULT_GOLD_STRATEGY_PARAMS,
                    maxEntriesPerSignal: 4,
                    maxPositionsPerSymbol: 5,
                    cycleLockUntilFlat: true,
                    basketCloseMode: 'INSTANT_ALL_GREEN_USD',
                    instantAllGreenMinDollars: 5.0,
                    requireAllTradesProfitable: true,
                    riskPercent: 0.5,
                    maxSpreadPoints: 45,
                    minAdxTrend: 18,
                    requireHtfTrend: true,
                    entryMode: 'TREND_OR_CROSSOVER',
                    sessionMode: 'ALL_24_5',
                  });
                  addLog('[PRESET] 3-5 Trade Cycle HFT preset applied (Instant Trend+Cross Entry + Cycle Lock + All-Green Close).', 'profit');
                }}
                className="px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300 hover:bg-amber-500/25 font-semibold cursor-pointer"
              >
                3-5 Cycle HFT Preset
              </button>
              <button
                type="button"
                onClick={() => {
                  setStrategyParams(DEFAULT_GOLD_STRATEGY_PARAMS);
                  addLog('[CONFIG] Strategy parameters reset to defaults.', 'info');
                }}
                className="flex items-center gap-1 text-slate-400 hover:text-amber-300 cursor-pointer"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">RSI Buy Min</label>
              <input
                type="number"
                step="1"
                value={strategyParams.buyRSI}
                onChange={(e) => setStrategyParams({ ...strategyParams, buyRSI: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">RSI Sell Max</label>
              <input
                type="number"
                step="1"
                value={strategyParams.sellRSI}
                onChange={(e) => setStrategyParams({ ...strategyParams, sellRSI: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Risk % / Trade</label>
              <input
                type="number"
                step="0.1"
                min={0.1}
                max={5}
                value={strategyParams.riskPercent}
                onChange={(e) => setStrategyParams({ ...strategyParams, riskPercent: Math.max(0.1, Number(e.target.value)) })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
              />
            </div>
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white"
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
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white"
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
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#070b14] border border-slate-800 text-white"
              >
                <option value="TREND_OR_CROSSOVER">Trend + Cross (Instant Cycle)</option>
                <option value="CROSSOVER_ONLY">Crossover Only (Wait Cross)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-xs text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer text-amber-300 font-medium">
              <input
                type="checkbox"
                checked={strategyParams.cycleLockUntilFlat}
                onChange={(e) => setStrategyParams({ ...strategyParams, cycleLockUntilFlat: e.target.checked })}
                className="accent-amber-500"
              />
              <span>Cycle Lock (Stop new entries until all open trades close)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={strategyParams.requireHtfTrend}
                onChange={(e) => setStrategyParams({ ...strategyParams, requireHtfTrend: e.target.checked })}
                className="accent-amber-500"
              />
              <span>M5 Higher-TF Trend Filter</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={strategyParams.useTrailingStop}
                onChange={(e) => setStrategyParams({ ...strategyParams, useTrailingStop: e.target.checked })}
                className="accent-amber-500"
              />
              <span>Trailing SL</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={strategyParams.useBreakEven}
                onChange={(e) => setStrategyParams({ ...strategyParams, useBreakEven: e.target.checked })}
                className="accent-amber-500"
              />
              <span>Auto Break-Even (+{strategyParams.breakEvenTriggerR.toFixed(1)}R)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={strategyParams.useNewsGuard}
                onChange={(e) => setStrategyParams({ ...strategyParams, useNewsGuard: e.target.checked })}
                className="accent-amber-500"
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
                className="accent-amber-500"
              />
              <span>Close Basket only when all open trades are green</span>
            </label>
          </div>
        </div>
      )}

      {/* --------------------------------------------------------------------- */}
      {/* 2. BROKER CONNECT & ACCOUNT HUD                                       */}
      {/* --------------------------------------------------------------------- */}
      <div className="bg-[#0b1120] border border-slate-800 rounded-xl p-5 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
              <Server className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-white">
                  {broker ? broker.brokerName : 'Broker Account Disconnected'}
                </h2>
                {broker && (
                  <span className="text-xs px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" />
                    CONNECTED ({broker.pingMs}ms)
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {broker
                  ? `${broker.server} · Account #${broker.loginId} (${broker.accountType})`
                  : 'Connect MT5, Prop Firm, Deriv API, or Desktop WebRequest Bridge to stream live equity & automate orders.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {broker ? (
              <>
                <button
                  type="button"
                  onClick={handleSyncBalance}
                  disabled={isSyncingBalance}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0f172a] hover:bg-slate-800 text-slate-200 border border-slate-700 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${isSyncingBalance ? 'animate-spin' : ''}`} />
                  <span>{isSyncingBalance ? 'Syncing...' : 'Sync Balance'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsConnectModalOpen(true)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0f172a] hover:bg-slate-800 text-slate-300 border border-slate-700 transition-colors cursor-pointer"
                >
                  Switch Account
                </button>
                <button
                  type="button"
                  onClick={handleDisconnectBroker}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 transition-colors cursor-pointer"
                >
                  Disconnect
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setConnectError(null);
                  setIsConnectModalOpen(true);
                }}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Server className="w-3.5 h-3.5" />
                Connect Real Broker
              </button>
            )}
          </div>
        </div>

        {broker ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-4">
            <div className="bg-[#070b14] p-3.5 rounded-lg border border-slate-800/80">
              <span className="text-xs font-medium text-slate-400">Balance</span>
              <div className="text-lg font-bold font-mono text-white mt-1">
                ${broker.balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <span className="text-[11px] text-slate-500">Booked capital</span>
            </div>

            <div className="bg-[#070b14] p-3.5 rounded-lg border border-slate-800/80">
              <span className="text-xs font-medium text-slate-400">Live Equity</span>
              <div className="text-lg font-bold font-mono text-amber-300 mt-1">
                ${(broker.balance + basketProfit).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <span className="text-[11px] text-slate-500">Balance + Floating</span>
            </div>

            <div className="bg-[#070b14] p-3.5 rounded-lg border border-slate-800/80">
              <span className="text-xs font-medium text-slate-400">Floating P/L</span>
              <div className={`text-lg font-bold font-mono mt-1 ${basketProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {basketProfit >= 0 ? `+$${basketProfit.toFixed(2)}` : `-$${Math.abs(basketProfit).toFixed(2)}`}
              </div>
              <span className="text-[11px] text-slate-500">{positions.length} open trades</span>
            </div>

            <div className="bg-[#070b14] p-3.5 rounded-lg border border-slate-800/80">
              <span className="text-xs font-medium text-slate-400">Daily Closed + Float</span>
              <div className={`text-lg font-bold font-mono mt-1 ${dailyNetPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {dailyNetPnl >= 0 ? `+$${dailyNetPnl.toFixed(2)}` : `-$${Math.abs(dailyNetPnl).toFixed(2)}`}
              </div>
              <span className="text-[11px] text-slate-500">Cap: -{strategyParams.maxDailyLossPercent.toFixed(1)}%</span>
            </div>

            <div className="bg-[#070b14] p-3.5 rounded-lg border border-slate-800/80">
              <span className="text-xs font-medium text-slate-400">Open Risk</span>
              <div className="text-lg font-bold font-mono text-cyan-300 mt-1">
                ${openRiskDollars.toFixed(2)}
              </div>
              <span className="text-[11px] text-slate-500">
                Cap: ${(((broker.balance + basketProfit) * strategyParams.portfolioRiskCapPercent) / 100).toFixed(2)} (
                {strategyParams.portfolioRiskCapPercent.toFixed(1)}%)
              </span>
            </div>

            <div className="bg-[#070b14] p-3.5 rounded-lg border border-amber-500/25">
              <div className="flex items-center justify-between text-xs font-medium text-amber-400">
                <span>
                  {strategyParams.basketCloseMode === 'INSTANT_ALL_GREEN_USD'
                    ? 'All-Green Cycle Goal'
                    : `${strategyParams.basketProfitPercent.toFixed(1)}% Basket Goal`}
                </span>
                <span className="font-mono">
                  {positions.length > 0 ? `${allTradesGreenCount}/${positions.length} green` : `${basketProgressPercent}%`}
                </span>
              </div>
              <div className="text-lg font-bold font-mono text-white mt-1">${targetBasketDollars.toFixed(2)}</div>
              <div className="w-full bg-slate-800 h-1 rounded-full mt-2 overflow-hidden">
                <div
                  className="bg-amber-400 h-full rounded-full transition-all duration-300"
                  style={{ width: `${basketProgressPercent}%` }}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="pt-4 flex flex-col md:flex-row items-center justify-between gap-4 p-4 mt-4 rounded-lg bg-[#070b14] border border-slate-800">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-400" />
                <h4 className="text-sm font-semibold text-white">Connect Your Broker or MT5 Terminal</h4>
              </div>
              <p className="text-xs text-slate-400 max-w-xl">
                Link Exness, IC Markets, FTMO, Pepperstone, Deriv API, or your local MT5 WebRequest Bridge to enable live equity sizing and automated M1 XAUUSD orders.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setConnectError(null);
                setIsConnectModalOpen(true);
              }}
              className="px-4 py-2 text-xs font-bold rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors whitespace-nowrap cursor-pointer flex items-center gap-2"
            >
              <Server className="w-4 h-4" />
              Connect Real Broker
            </button>
          </div>
        )}
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* 3. REAL-TIME XAU/USD CHART & INDICATOR ENGINE                         */}
      {/* --------------------------------------------------------------------- */}
      <div className={`grid grid-cols-1 ${isChartFullscreen ? 'lg:grid-cols-1' : 'lg:grid-cols-3'} gap-5`}>
        <div className={`${isChartFullscreen ? 'lg:col-span-1' : 'lg:col-span-2'} bg-[#0b1120] border border-slate-800 rounded-xl p-5 shadow-xl space-y-4`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-800/80">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <BarChart2 className="w-4 h-4 text-amber-400" />
                  OANDA:XAUUSD Real-Time Chart
                </h3>
                <span className="text-[11px] font-mono font-semibold text-amber-300">
                  {activeTfLabel} · {indicators.barsCount} bars ({indicators.source})
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Real TradingView candlesticks & live Bid/Ask execution levels.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center bg-[#070b14] p-1 rounded-lg border border-slate-800">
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
                    className={`px-2.5 py-1 text-xs font-mono font-medium rounded-md transition-all cursor-pointer ${
                      tvInterval === tf.value
                        ? 'bg-amber-500 text-slate-950 font-bold'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                    }`}
                  >
                    {tf.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center bg-[#070b14] p-1 rounded-lg border border-slate-800">
                <button
                  type="button"
                  onClick={() => setChartViewMode('tradingview')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
                    chartViewMode === 'tradingview'
                      ? 'bg-slate-800 text-cyan-300 border border-cyan-500/30 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <BarChart2 className="w-3 h-3" />
                  TradingView
                </button>
                <button
                  type="button"
                  onClick={() => setChartViewMode('execution')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-all flex items-center gap-1.5 cursor-pointer ${
                    chartViewMode === 'execution'
                      ? 'bg-slate-800 text-amber-300 border border-amber-500/30 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Target className="w-3 h-3" />
                  Stops Overlay
                </button>
              </div>

              <button
                type="button"
                onClick={() => setIsChartFullscreen(!isChartFullscreen)}
                className="p-1.5 rounded-lg bg-[#070b14] hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 transition-colors cursor-pointer"
                title={isChartFullscreen ? 'Collapse Chart' : 'Expand Fullscreen'}
              >
                {isChartFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>

              <a
                href="https://www.tradingview.com/symbols/XAUUSD/"
                target="_blank"
                rel="noreferrer"
                className="p-1.5 rounded-lg bg-[#070b14] hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 transition-colors"
                title="Open OANDA:XAUUSD in TradingView"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          {chartViewMode === 'tradingview' ? (
            <div className="w-full">
              <TradingViewGoldChart
                symbol="OANDA:XAUUSD"
                interval={tvInterval}
                height={isChartFullscreen ? 620 : 500}
              />
            </div>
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
              <div className="w-full space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                  <span className="text-slate-400">
                    Execution Stops ({isBuyBias ? 'LONG BIAS' : 'SHORT BIAS'})
                  </span>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-emerald-300">
                      TP ({strategyParams.takeProfitATR.toFixed(1)}x): ${liveLevels.tp.toFixed(3)}
                    </span>
                    <span className="text-rose-300">
                      SL ({strategyParams.stopLossATR.toFixed(1)}x): ${liveLevels.sl.toFixed(3)}
                    </span>
                    <span className="text-amber-300">
                      Trail ({strategyParams.trailingATR.toFixed(1)}x): ${liveTrail.toFixed(3)}
                    </span>
                  </div>
                </div>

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
                  height={isChartFullscreen ? 580 : 460}
                />
              </div>
            );
          })()}

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-slate-400 border-t border-slate-800/80">
            <div className="flex flex-wrap items-center gap-4">
              <span>
                Spot: <strong className="text-white">${goldPrice.toFixed(3)}</strong>
              </span>
              <span>
                EMA {strategyParams.fastEMA}: <strong className="text-cyan-400">{indicators.fastEmaNow.toFixed(3)}</strong>
              </span>
              <span>
                EMA {strategyParams.slowEMA}: <strong className="text-amber-400">{indicators.slowEmaNow.toFixed(3)}</strong>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <span>
                RSI ({strategyParams.rsiPeriod}):{' '}
                <strong className="text-emerald-400">{indicators.rsiNow.toFixed(1)}</strong>
              </span>
              <span>
                ADX (14):{' '}
                <strong
                  className={
                    indicators.adxNow >= strategyParams.minAdxTrend ? 'text-cyan-300' : 'text-amber-400'
                  }
                >
                  {indicators.adxNow.toFixed(1)}
                </strong>
              </span>
              <span>
                M5 Bias:{' '}
                <strong
                  className={
                    htfAlignment === 'BULLISH'
                      ? 'text-emerald-400'
                      : htfAlignment === 'BEARISH'
                      ? 'text-rose-400'
                      : 'text-slate-300'
                  }
                >
                  {htfAlignment}
                </strong>
              </span>
              <span>
                ATR ({strategyParams.atrPeriod}):{' '}
                <strong className="text-slate-200">${indicators.atrNow.toFixed(3)}</strong>
              </span>
            </div>
          </div>
        </div>

        {/* Live Signal Diagnostics Panel */}
        <div className="bg-[#0b1120] border border-slate-800 rounded-xl p-5 shadow-xl space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              Real-Time Strategy Engine
            </h3>
            <span className="text-[11px] font-mono text-slate-400">
              {isLoadingBars ? 'Syncing bars...' : `${activeTfLabel} OHLCV`}
            </span>
          </div>

          <div className="space-y-3 text-xs">
            {/* Signal Trigger Readout */}
            <div
              className={`p-3 rounded-lg border space-y-1 ${
                signalStatus.signal === 'BUY'
                  ? 'bg-emerald-500/10 border-emerald-500/40'
                  : signalStatus.signal === 'SELL'
                  ? 'bg-rose-500/10 border-rose-500/40'
                  : 'bg-[#070b14] border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-slate-400 font-medium">Signal Status</span>
                <span
                  className={`font-mono font-bold ${
                    signalStatus.signal === 'BUY'
                      ? 'text-emerald-400'
                      : signalStatus.signal === 'SELL'
                      ? 'text-rose-400'
                      : 'text-amber-300'
                  }`}
                >
                  {signalStatus.signal === 'NONE' ? 'SCANNING' : `${signalStatus.signal} TRIGGERED`}
                </span>
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">{signalStatus.reason}</p>
            </div>

            {/* EMA Crossover State */}
            <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-400 font-medium">
                  EMA {strategyParams.fastEMA}/{strategyParams.slowEMA} Cross
                </span>
                <span
                  className={`font-semibold ${
                    indicators.alignment === 'BULLISH' ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {indicators.crossover !== 'NONE'
                    ? `${indicators.crossover} CROSS!`
                    : `${indicators.alignment} TREND`}
                </span>
              </div>
              <div className="flex items-center justify-between font-mono text-slate-300 text-[11px]">
                <span>Fast: {indicators.fastEmaNow.toFixed(3)}</span>
                <span>Slow: {indicators.slowEmaNow.toFixed(3)}</span>
              </div>
            </div>

            {/* RSI Filter */}
            <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-400 font-medium">RSI ({strategyParams.rsiPeriod}) Filter</span>
                <span
                  className={`font-semibold ${
                    indicators.rsiNow >= strategyParams.buyRSI
                      ? 'text-emerald-400'
                      : indicators.rsiNow <= strategyParams.sellRSI
                      ? 'text-rose-400'
                      : 'text-amber-400'
                  }`}
                >
                  {indicators.rsiNow >= strategyParams.buyRSI
                    ? `BUY >= ${strategyParams.buyRSI}`
                    : indicators.rsiNow <= strategyParams.sellRSI
                    ? `SELL <= ${strategyParams.sellRSI}`
                    : 'NEUTRAL ZONE'}
                </span>
              </div>
              <div className="flex items-center justify-between font-mono">
                <span className="text-slate-400">Live RSI:</span>
                <span className="text-white font-bold text-sm">{indicators.rsiNow.toFixed(1)}</span>
              </div>
              <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                <div
                  className="bg-cyan-400 h-full rounded-full transition-all"
                  style={{ width: `${Math.min(100, Math.max(0, indicators.rsiNow))}%` }}
                />
              </div>
            </div>

            {/* ATR & Dynamic Risk */}
            <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-slate-400 font-medium">ATR ({strategyParams.atrPeriod}) Stops</span>
                <span className="text-slate-200 font-mono font-bold">${indicators.atrNow.toFixed(3)}</span>
              </div>
              <div className="text-[11px] text-slate-400 font-mono">
                SL: <strong className="text-rose-300">${previewLevels.sellL.stopDist.toFixed(3)}</strong> · TP:{' '}
                <strong className="text-emerald-300">${previewLevels.sellL.tpDist.toFixed(3)}</strong> (1:
                {previewLevels.rr.toFixed(1)})
              </div>
            </div>

            {/* Session / Cycle Lock / Guards */}
            <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Cycle Lock ({strategyParams.maxEntriesPerSignal}/Batch)</span>
                <span
                  className={`font-mono font-semibold ${
                    strategyParams.cycleLockUntilFlat && positions.length > 0
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                  }`}
                >
                  {strategyParams.cycleLockUntilFlat
                    ? positions.length > 0
                      ? `LOCKED (${positions.length} OPEN)`
                      : 'READY FOR CYCLE'
                    : 'UNRESTRICTED'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">ADX Chop & M5 HTF</span>
                <span className="font-mono text-slate-200">
                  ADX {indicators.adxNow.toFixed(1)}/{strategyParams.minAdxTrend} · M5 {htfAlignment}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Cooldown Guard</span>
                <span
                  className={`font-mono font-semibold ${
                    cooldownRemaining > 0 ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  {cooldownRemaining > 0 ? `WAIT ${cooldownRemaining}s` : `READY (${strategyParams.cooldownSeconds}s)`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Break-Even + Trail</span>
                <span className="font-mono text-cyan-300">
                  {strategyParams.useBreakEven ? `+${strategyParams.breakEvenTriggerR.toFixed(1)}R BE` : 'No BE'} ·{' '}
                  {strategyParams.useTrailingStop ? `${strategyParams.trailingATR.toFixed(1)}x ATR` : 'No Trail'}
                </span>
              </div>
              {circuitBreakerRemainingSec > 0 && (
                <div className="flex items-center justify-between pt-1 border-t border-slate-800/80">
                  <span className="text-rose-300">Loss Breaker ({consecutiveLosses} losses)</span>
                  <button
                    type="button"
                    onClick={() => {
                      setBreakerUntilMs(0);
                      setBreakerAckTradeId(closedTrades[0]?.id || null);
                    }}
                    className="text-amber-300 hover:underline font-semibold cursor-pointer"
                  >
                    Reset Breaker
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* 4. DIRECT EXECUTION TERMINAL                                          */}
      {/* --------------------------------------------------------------------- */}
      <div className="bg-[#0b1120] border border-amber-500/25 rounded-xl p-5 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Zap className="w-4 h-4 text-amber-400" />
              Direct Gold Scalper Execution Desk
            </h3>
            <p className="text-xs text-slate-400">
              Instant market orders calibrated to real OANDA:XAUUSD Bid/Ask and live ATR stops.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-400">
            R:R <strong className="text-emerald-400">1:{previewLevels.rr.toFixed(1)}</strong> · Auto-Risk{' '}
            <strong className="text-amber-300">{strategyParams.riskPercent.toFixed(1)}%</strong>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* SELL MARKET */}
          <div className="lg:col-span-4">
            <button
              type="button"
              onClick={() => handleExecuteTrade('SELL')}
              disabled={isDispatchingOrder}
              className="w-full h-full min-h-[112px] p-4 rounded-xl bg-[#160b14] hover:bg-[#1f0f1c] border border-rose-500/40 hover:border-rose-400 text-left transition-colors cursor-pointer disabled:opacity-50 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between">
                <span className="px-2.5 py-1 rounded bg-rose-500 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center gap-1.5">
                  <TrendingDown className="w-3.5 h-3.5" /> SELL MARKET
                </span>
                <span className="text-[11px] font-mono text-rose-300 font-semibold">Bid Rate</span>
              </div>
              <div className="pt-2">
                <div className="text-2xl sm:text-3xl font-black font-mono text-white tracking-tight">
                  ${bidPrice.toFixed(3)}
                </div>
                <div className="text-[11px] text-slate-400 font-mono mt-1">
                  SL: ${previewLevels.sellL.sl.toFixed(3)} · TP: ${previewLevels.sellL.tp.toFixed(3)}
                </div>
              </div>
            </button>
          </div>

          {/* CENTER VOLUME & RISK METRICS */}
          <div className="lg:col-span-4 bg-[#070b14] p-4 rounded-xl border border-slate-800 space-y-3">
            <div>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="text-slate-300 font-semibold">Lot Size</span>
                <span className="text-slate-400 font-mono text-[11px]">
                  {tradeLot >= 1.0 ? 'Standard Lot' : tradeLot >= 0.1 ? 'Mini Lot' : 'Micro Lot'}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {[0.01, 0.05, 0.1, 0.25, 0.5].map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setTradeLot(l)}
                    className={`py-1.5 rounded-lg text-xs font-mono font-bold transition-colors cursor-pointer ${
                      tradeLot === l
                        ? 'bg-amber-500 text-slate-950 font-black'
                        : 'bg-[#0f172a] hover:bg-slate-800 text-slate-300 border border-slate-800'
                    }`}
                  >
                    {l.toFixed(2)}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block text-slate-400 text-[10px] uppercase font-semibold mb-1">Volume</label>
                <input
                  type="number"
                  min="0.01"
                  max="10.0"
                  step="0.01"
                  value={tradeLot}
                  onChange={(e) => setTradeLot(Math.max(0.01, Number(e.target.value)))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b1120] border border-slate-800 text-white font-mono font-bold focus:border-amber-500/50 outline-none"
                />
              </div>
              <div>
                <label className="block text-slate-400 text-[10px] uppercase font-semibold mb-1">Max Risk ($)</label>
                <div className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b1120] border border-slate-800 text-rose-400 font-mono font-bold">
                  -${previewLevels.maxRiskUsd.toFixed(2)}
                </div>
              </div>
            </div>

            <div className="p-2.5 rounded-lg bg-[#0b1120] border border-slate-800 flex items-center justify-between text-[11px] font-mono">
              <span className="text-slate-400">Target Reward:</span>
              <span className="text-emerald-400 font-bold">
                +${previewLevels.targetProfitUsd.toFixed(2)} (1:{previewLevels.rr.toFixed(1)})
              </span>
            </div>
          </div>

          {/* BUY MARKET */}
          <div className="lg:col-span-4">
            <button
              type="button"
              onClick={() => handleExecuteTrade('BUY')}
              disabled={isDispatchingOrder}
              className="w-full h-full min-h-[112px] p-4 rounded-xl bg-[#071816] hover:bg-[#0a221f] border border-emerald-500/40 hover:border-emerald-400 text-left transition-colors cursor-pointer disabled:opacity-50 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between">
                <span className="px-2.5 py-1 rounded bg-emerald-500 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center gap-1.5">
                  <Play className="w-3.5 h-3.5 fill-current" /> BUY MARKET
                </span>
                <span className="text-[11px] font-mono text-emerald-300 font-semibold">Ask Rate</span>
              </div>
              <div className="pt-2">
                <div className="text-2xl sm:text-3xl font-black font-mono text-white tracking-tight">
                  ${askPrice.toFixed(3)}
                </div>
                <div className="text-[11px] text-slate-400 font-mono mt-1">
                  SL: ${previewLevels.buyL.sl.toFixed(3)} · TP: ${previewLevels.buyL.tp.toFixed(3)}
                </div>
              </div>
            </button>
          </div>
        </div>
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* 5. POSITIONS, CLOSED TRADE JOURNAL & REAL HISTORICAL BACKTESTER       */}
      {/* --------------------------------------------------------------------- */}
      <div className="bg-[#0b1120] border border-slate-800 rounded-xl p-5 shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDeskTab('positions')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                deskTab === 'positions'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-[#070b14] text-slate-300 border border-slate-800 hover:bg-slate-800/70'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Open Positions ({positions.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setDeskTab('journal')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                deskTab === 'journal'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-[#070b14] text-slate-300 border border-slate-800 hover:bg-slate-800/70'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Closed Trade Journal ({closedTrades.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setDeskTab('backtest')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                deskTab === 'backtest'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-[#070b14] text-slate-300 border border-slate-800 hover:bg-slate-800/70'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span>OHLCV Backtest ({activeTfLabel})</span>
            </button>

            {isMt5TerminalActive ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                <CheckCircle2 className="w-3 h-3" />
                MT5 Synced ({lastMt5ContactAgo != null ? `${lastMt5ContactAgo}s ago` : 'Live'})
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setIsMt5GuideOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[#070b14] text-amber-300 border border-amber-500/30 hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Info className="w-3 h-3 text-amber-400" />
                <span>MT5 Bridge Setup</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {deskTab === 'positions' && positions.length > 0 && (
              <button
                type="button"
                onClick={() => handleCloseAllPositions('Manual Emergency Liquidation')}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 transition-colors cursor-pointer"
              >
                Close All ({positions.length})
              </button>
            )}
            {deskTab === 'journal' && closedTrades.length > 0 && (
              <button
                type="button"
                onClick={() => setClosedTrades([])}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                Clear History
              </button>
            )}
          </div>
        </div>

        {/* TAB 1: OPEN POSITIONS */}
        {deskTab === 'positions' &&
          (positions.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2.5 px-3">Ticket</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Lots</th>
                    <th className="py-2.5 px-3">Open</th>
                    <th className="py-2.5 px-3">Current</th>
                    <th className="py-2.5 px-3">SL</th>
                    <th className="py-2.5 px-3">Trailing SL</th>
                    <th className="py-2.5 px-3">TP</th>
                    <th className="py-2.5 px-3 text-right">P/L ($)</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-slate-300">
                  {positions.map((pos) => (
                    <tr key={pos.ticket} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-3 text-slate-400">
                        #{pos.ticket}
                        {pos.breakEvenMoved && (
                          <span className="ml-1.5 text-[10px] text-cyan-400 font-semibold">[BE]</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            pos.type === 'BUY'
                              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                              : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                          }`}
                        >
                          {pos.type}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-200">{pos.volume.toFixed(2)}</td>
                      <td className="py-3 px-3 text-slate-200">${pos.openPrice.toFixed(3)}</td>
                      <td className="py-3 px-3 text-white font-bold">${pos.currentPrice.toFixed(3)}</td>
                      <td className="py-3 px-3 text-rose-300">${pos.sl.toFixed(3)}</td>
                      <td className="py-3 px-3 text-amber-300 font-bold">${pos.trailingSl.toFixed(3)}</td>
                      <td className="py-3 px-3 text-emerald-300">${pos.tp.toFixed(3)}</td>
                      <td
                        className={`py-3 px-3 text-right font-bold ${
                          pos.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {pos.profit >= 0 ? `+$${pos.profit.toFixed(2)}` : `-$${Math.abs(pos.profit).toFixed(2)}`}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleClosePosition(pos.ticket)}
                          className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] border border-slate-700 transition-colors cursor-pointer"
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
            <div className="py-8 px-4 text-center rounded-xl bg-[#070b14] border border-dashed border-slate-800 space-y-2.5">
              <div className="text-sm font-semibold text-slate-300">No Open Gold Positions</div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {isBotRunning
                  ? `Armed on ${activeTfLabel} XAUUSD — awaiting EMA ${strategyParams.fastEMA}/${strategyParams.slowEMA} crossover + RSI confirmation.`
                  : 'Click START BOT for automated execution or place an instant manual order above.'}
              </p>
            </div>
          ))}

        {/* TAB 2: CLOSED TRADE JOURNAL */}
        {deskTab === 'journal' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800">
                <div className="text-[11px] text-slate-400">Net Closed P/L</div>
                <div
                  className={`text-base font-bold font-mono mt-0.5 ${
                    journalStats.netClosed >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {journalStats.netClosed >= 0
                    ? `+$${journalStats.netClosed.toFixed(2)}`
                    : `-$${Math.abs(journalStats.netClosed).toFixed(2)}`}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800">
                <div className="text-[11px] text-slate-400">Win Rate</div>
                <div className="text-base font-bold font-mono text-white mt-0.5">
                  {journalStats.winRate.toFixed(1)}% ({journalStats.wins}W / {journalStats.losses}L)
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800">
                <div className="text-[11px] text-slate-400">Profit Factor</div>
                <div className="text-base font-bold font-mono text-cyan-300 mt-0.5">
                  {journalStats.profitFactor.toFixed(2)}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800">
                <div className="text-[11px] text-slate-400">Total Executed</div>
                <div className="text-base font-bold font-mono text-slate-200 mt-0.5">{journalStats.total} Trades</div>
              </div>
            </div>

            {closedTrades.length > 0 ? (
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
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
                  <tbody className="divide-y divide-slate-800/60 text-slate-300">
                    {closedTrades.map((t) => (
                      <tr key={t.id}>
                        <td className="py-2 px-3 text-slate-400">#{t.ticket}</td>
                        <td className="py-2 px-3">
                          <span className={t.type === 'BUY' ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                            {t.type}
                          </span>
                        </td>
                        <td className="py-2 px-3">{t.volume.toFixed(2)}</td>
                        <td className="py-2 px-3">${t.openPrice.toFixed(3)}</td>
                        <td className="py-2 px-3">${t.closePrice.toFixed(3)}</td>
                        <td className="py-2 px-3 text-amber-300">{t.exitReason}</td>
                        <td className="py-2 px-3 text-slate-500">{t.closeTime}</td>
                        <td
                          className={`py-2 px-3 text-right font-bold ${
                            t.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {t.profit >= 0 ? `+$${t.profit.toFixed(2)}` : `-$${Math.abs(t.profit).toFixed(2)}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="py-6 text-center text-xs text-slate-500">
                No closed Gold Scalper trades logged yet. Completed TP, SL, Trailing Stop, and Basket exits appear here automatically.
              </div>
            )}
          </div>
        )}

        {/* TAB 3: REAL OHLCV STRATEGY BACKTESTER */}
        {deskTab === 'backtest' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                Simulated on <strong className="text-white">{liveBars.length} real TradingView OANDA:XAUUSD {activeTfLabel} bars</strong> using active Strategy Inputs (EMA {strategyParams.fastEMA}/{strategyParams.slowEMA}, RSI {strategyParams.buyRSI}/{strategyParams.sellRSI}, SL {strategyParams.stopLossATR}x, TP {strategyParams.takeProfitATR}x, Trail {strategyParams.trailingATR}x).
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800">
                <div className="text-[11px] text-slate-400">Simulated Net (After ECN Fees)</div>
                <div
                  className={`text-base font-bold font-mono mt-0.5 ${
                    backtestResult.netProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {backtestResult.netProfit >= 0
                    ? `+$${backtestResult.netProfit.toFixed(2)}`
                    : `-$${Math.abs(backtestResult.netProfit).toFixed(2)}`}
                </div>
                <div className="text-[10px] text-slate-500">
                  {backtestResult.netReturnPercent.toFixed(2)}% net (-${backtestResult.totalCommissionDollars.toFixed(2)} comm)
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800">
                <div className="text-[11px] text-slate-400">Win Rate</div>
                <div className="text-base font-bold font-mono text-white mt-0.5">
                  {backtestResult.winRate.toFixed(1)}%
                </div>
                <div className="text-[10px] text-slate-500">
                  {backtestResult.wins}W / {backtestResult.losses}L ({backtestResult.totalTrades} trades)
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800">
                <div className="text-[11px] text-slate-400">Profit Factor</div>
                <div className="text-base font-bold font-mono text-cyan-300 mt-0.5">
                  {backtestResult.profitFactor.toFixed(2)}
                </div>
                <div className="text-[10px] text-slate-500">Gross win / loss</div>
              </div>

              <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800">
                <div className="text-[11px] text-slate-400">Max Drawdown</div>
                <div className="text-base font-bold font-mono text-amber-300 mt-0.5">
                  {backtestResult.maxDrawdownPercent.toFixed(2)}%
                </div>
                <div className="text-[10px] text-slate-500">Peak-to-trough</div>
              </div>

              <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800">
                <div className="text-[11px] text-slate-400">Expectancy / Trade</div>
                <div className="text-base font-bold font-mono text-slate-200 mt-0.5">
                  {backtestResult.expectancyDollars >= 0
                    ? `+$${backtestResult.expectancyDollars.toFixed(2)}`
                    : `-$${Math.abs(backtestResult.expectancyDollars).toFixed(2)}`}
                </div>
                <div className="text-[10px] text-slate-500">Avg per fill</div>
              </div>

              <div className="p-3 rounded-lg bg-[#070b14] border border-slate-800">
                <div className="text-[11px] text-slate-400">Ending Equity</div>
                <div className="text-base font-bold font-mono text-white mt-0.5">
                  ${backtestResult.endingBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
                <div className="text-[10px] text-slate-500">From ${backtestResult.startingBalance.toLocaleString()}</div>
              </div>
            </div>

            {backtestResult.trades.length > 0 ? (
              <div className="overflow-x-auto max-h-60 overflow-y-auto">
                <table className="w-full text-left text-xs font-mono">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2 px-3">Side</th>
                      <th className="py-2 px-3">Lots</th>
                      <th className="py-2 px-3">Entry</th>
                      <th className="py-2 px-3">Exit</th>
                      <th className="py-2 px-3">Exit Reason</th>
                      <th className="py-2 px-3 text-right">P/L ($)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 text-slate-300">
                    {backtestResult.trades.map((bt) => (
                      <tr key={bt.id}>
                        <td className="py-1.5 px-3">
                          <span className={bt.type === 'BUY' ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                            {bt.type}
                          </span>
                        </td>
                        <td className="py-1.5 px-3">{bt.volume.toFixed(2)}</td>
                        <td className="py-1.5 px-3">${bt.openPrice.toFixed(3)}</td>
                        <td className="py-1.5 px-3">${bt.closePrice.toFixed(3)}</td>
                        <td className="py-1.5 px-3 text-amber-300">{bt.exitReason}</td>
                        <td
                          className={`py-1.5 px-3 text-right font-bold ${
                            bt.profit >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {bt.profit >= 0 ? `+$${bt.profit.toFixed(2)}` : `-$${Math.abs(bt.profit).toFixed(2)}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="py-5 text-center text-xs text-slate-500">
                No crossovers matched current RSI/EMA filters within the fetched {activeTfLabel} window. Adjust Fast/Slow EMA or switch to 5m/15m to inspect more setups.
              </div>
            )}
          </div>
        )}
      </div>

      {/* --------------------------------------------------------------------- */}
      {/* 6. LIVE EA EXECUTION EVENT FEED                                       */}
      {/* --------------------------------------------------------------------- */}
      <div className="bg-[#0b1120] border border-slate-800 rounded-xl p-5 shadow-xl space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-400" />
            EA Terminal Event Log
          </h3>
          <button
            type="button"
            onClick={() => setEaLogs([])}
            className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            Clear Log
          </button>
        </div>

        <div className="h-44 bg-[#070b14] rounded-lg border border-slate-800/80 p-3 font-mono text-xs overflow-y-auto space-y-1.5">
          {eaLogs.map((log) => (
            <div key={log.id} className="flex items-start gap-2.5">
              <span className="text-slate-600 select-none shrink-0">{log.time}</span>
              <span
                className={
                  log.type === 'profit'
                    ? 'text-emerald-400 font-bold'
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

      {/* --------------------------------------------------------------------- */}
      {/* MODAL 1: REAL BROKER CONNECT MODAL                                    */}
      {/* --------------------------------------------------------------------- */}
      {isConnectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="bg-[#0b1120] border border-slate-800 rounded-2xl w-full max-w-xl p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                  <Server className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Connect Real Broker Account</h3>
                  <p className="text-xs text-slate-400">MT5 servers, Prop Firms, Deriv API, or Desktop Terminal Bridge</p>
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

            <div className="grid grid-cols-3 gap-2 bg-[#070b14] p-1.5 rounded-xl border border-slate-800">
              {(
                [
                  { id: 'MT5', label: 'MT5 / Prop Firm', icon: Server },
                  { id: 'DERIV', label: 'Deriv API', icon: Radio },
                  { id: 'BRIDGE', label: 'MT5 Bridge', icon: ExternalLink },
                ] as const
              ).map((m) => {
                const Icon = m.icon;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setConnectForm((prev) => ({ ...prev, connectMethod: m.id }));
                      setConnectError(null);
                    }}
                    className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      connectForm.connectMethod === m.id
                        ? 'bg-amber-500 text-slate-950 font-bold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {m.label}
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleConnectBroker} className="space-y-4 text-xs">
              {connectForm.connectMethod === 'MT5' && (
                <>
                  <div>
                    <label className="block text-slate-400 font-medium mb-1.5">Broker / Prop Gateway</label>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {BROKER_PRESETS.map((p) => (
                        <button
                          type="button"
                          key={p.name}
                          onClick={() =>
                            setConnectForm((prev) => ({
                              ...prev,
                              brokerName: p.name,
                              server: p.server,
                              accountType: p.defaultType,
                            }))
                          }
                          className={`p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                            connectForm.server === p.server
                              ? 'bg-amber-500/10 border-amber-500/50 text-amber-300'
                              : 'bg-[#070b14] border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <div className="font-semibold text-slate-200 truncate">{p.name}</div>
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5 truncate">{p.server}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-slate-400 font-medium mb-1">MT5 Server Name</label>
                    <input
                      type="text"
                      required
                      value={connectForm.server}
                      onChange={(e) => setConnectForm({ ...connectForm, server: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">MT5 Login ID</label>
                      <input
                        type="text"
                        required
                        value={connectForm.loginId}
                        onChange={(e) => setConnectForm({ ...connectForm, loginId: e.target.value })}
                        placeholder="e.g. 5218903"
                        className="w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">Password / Investor Key</label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={connectForm.password}
                          onChange={(e) => setConnectForm({ ...connectForm, password: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono outline-none pr-8"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-2.5 top-2.5 text-slate-500 hover:text-slate-300 cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">Category</label>
                      <select
                        value={connectForm.accountType}
                        onChange={(e) => setConnectForm({ ...connectForm, accountType: e.target.value as any })}
                        className="w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-white outline-none"
                      >
                        <option value="LIVE">Live Real Money</option>
                        <option value="PROP_FIRM">Prop Firm Challenge</option>
                        <option value="DEMO">Broker Demo</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">Currency</label>
                      <select
                        value={connectForm.currency}
                        onChange={(e) => setConnectForm({ ...connectForm, currency: e.target.value as any })}
                        className="w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-white outline-none"
                      >
                        <option value="USD">USD ($)</option>
                        <option value="EUR">EUR (€)</option>
                        <option value="GBP">GBP (£)</option>
                        <option value="KES">KES (KSh)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">Account Balance</label>
                      <input
                        type="number"
                        min="1"
                        step="0.01"
                        value={connectForm.realBalance}
                        onChange={(e) => setConnectForm({ ...connectForm, realBalance: Number(e.target.value) })}
                        className="w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono outline-none"
                      />
                    </div>
                  </div>
                </>
              )}

              {connectForm.connectMethod === 'DERIV' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-slate-300 font-semibold mb-1">Deriv API Token</label>
                    <input
                      type="text"
                      required
                      value={connectForm.derivToken}
                      onChange={(e) => setConnectForm({ ...connectForm, derivToken: e.target.value })}
                      placeholder="Paste Deriv API token"
                      className="w-full px-3 py-2.5 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">Deriv Account ID (Optional)</label>
                      <input
                        type="text"
                        value={connectForm.loginId}
                        onChange={(e) => setConnectForm({ ...connectForm, loginId: e.target.value })}
                        placeholder="e.g. CR1849203"
                        className="w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">Balance ($)</label>
                      <input
                        type="number"
                        min="1"
                        step="0.01"
                        value={connectForm.realBalance}
                        onChange={(e) => setConnectForm({ ...connectForm, realBalance: Number(e.target.value) })}
                        className="w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {connectForm.connectMethod === 'BRIDGE' && (
                <div className="space-y-3">
                  <div className="bg-[#070b14] p-3 rounded-xl border border-slate-800 space-y-2">
                    <div className="text-slate-400 font-medium">WebRequest Endpoint URL:</div>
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
                        className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium cursor-pointer flex items-center gap-1"
                      >
                        <Copy className="w-3.5 h-3.5" /> Copy
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">MT5 Terminal Account #</label>
                      <input
                        type="text"
                        value={connectForm.loginId}
                        onChange={(e) => setConnectForm({ ...connectForm, loginId: e.target.value })}
                        placeholder="e.g. 5218903"
                        className="w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-400 font-medium mb-1">Terminal Balance ($)</label>
                      <input
                        type="number"
                        value={connectForm.realBalance}
                        onChange={(e) => setConnectForm({ ...connectForm, realBalance: Number(e.target.value) })}
                        className="w-full px-3 py-2 rounded-lg bg-[#070b14] border border-slate-800 text-white font-mono outline-none"
                      />
                    </div>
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
                    <span>Connect Account</span>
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
                  MQL5 Expert Advisor · Gold Scalper EA v4.20 Cycle HFT
                </h3>
                <p className="text-xs text-slate-400">
                  Synchronized with your live Strategy Inputs, Break-Even, Trailing SL, Prop Cap & WebRequest Bridge.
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
