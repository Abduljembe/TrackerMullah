import React, { useState, useEffect, useRef } from 'react';
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  ShieldCheck,
  ShieldAlert,
  Target,
  Crosshair,
  CheckCircle2,
  XCircle,
  RotateCcw,
  History,
  Activity,
  Zap,
  Server,
  Radio,
  Layers,
  Shield,
  Check,
  Copy,
  Scale,
  Lock,
  X,
  ChevronRight,
  AlertTriangle,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { getAssetMarketSession } from '../../utils/marketHours.ts';
import { evaluatePortfolioExposure, emitPaperPositionsUpdated, PAPER_POSITIONS_EVENT } from '../../utils/portfolioGuard.ts';
import { scheduleTradingCloudPush, CLOUD_TRADING_HYDRATED_EVENT } from '../../utils/tradingCloudSync.ts';
import { evaluatePropTradeBlock, syncRealizedTradePnlToProp, PROP_GUARD_EVENT, PropBlockStatus } from '../../utils/propGuardian.ts';
import {
  calculatePositionPnL,
  getAssetPriceDigits,
  getAssetSpread,
  isAutoOpenOnSignalEnabled,
  setAutoOpenOnSignalEnabled,
  AUTO_SIGNAL_PAPER_TOGGLE_EVENT,
  CloseReason,
} from '../../utils/paperTradeManager.ts';
import { apiFetch } from '../../utils/apiClient.ts';

let paperDeskUidCounter = 0;
function nextPaperDeskUid(prefix: string): string {
  paperDeskUidCounter += 1;
  return `${prefix}-${Date.now()}-${paperDeskUidCounter}`;
}

export type TradeMindset = 'DISCIPLINED' | 'FOMO' | 'REVENGE' | 'TIRED';
export type SetupGrade = 'A+' | 'B' | 'C';

export interface Position {
  id: string;
  ticket: number;
  ticker: string;
  name: string;
  currency: string;
  market: 'NSE' | 'US' | 'FOREX' | 'METALS' | 'INDICES';
  direction: 'LONG' | 'SHORT';
  lots: number;
  entryPrice: number;
  currentPrice: number;
  stopLoss?: number;
  tp1?: number;
  takeProfit?: number;
  pnl: number;
  pnlPercent: number;
  timestamp: string;
  executionType?: string;
  brokerServer?: string;
  isBreakEvenLocked?: boolean;
  isAutoSignal?: boolean;
  strategy?: string;
  timeframe?: string;
  signalId?: string;
  confidenceScore?: number;
  mindset?: TradeMindset;
  setupGrade?: SetupGrade;
}

export interface ClosedTrade {
  id: string;
  ticker: string;
  direction: 'LONG' | 'SHORT';
  lots: number;
  entryPrice: number;
  exitPrice: number;
  currency: string;
  pnl: number;
  pnlPercent: number;
  timestamp: string;
  outcome: 'WIN' | 'LOSS';
  isAutoSignal?: boolean;
  strategy?: string;
  timeframe?: string;
  signalId?: string;
  confidenceScore?: number;
  closeReason?: CloseReason;
  mindset?: TradeMindset;
  setupGrade?: SetupGrade;
}

export interface PrefillOrderData {
  direction: 'LONG' | 'SHORT';
  lots: number;
  sl: string;
  tp: string;
  timestamp: number;
  autoExecuted?: boolean;
}

interface PaperTradingDeskProps {
  ticker: string;
  name: string;
  market: 'NSE' | 'US' | 'FOREX' | 'METALS' | 'INDICES';
  currency: string;
  currentPrice: number;
  defaultSl?: string;
  defaultTp?: string;
  pipSpread?: string;
  prefillOrder?: PrefillOrderData | null;
}

// Simple synthesizer chime via Web Audio API
function playTradeSound(type: 'open' | 'win' | 'loss') {
  try {
    const AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: typeof window.AudioContext }).webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === 'open') {
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } else if (type === 'win') {
      osc.frequency.setValueAtTime(523.25, ctx.currentTime); // C5
      osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.1); // E5
      osc.frequency.setValueAtTime(783.99, ctx.currentTime + 0.2); // G5
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } else {
      osc.frequency.setValueAtTime(320, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(200, ctx.currentTime + 0.2);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
      osc.start();
      osc.stop(ctx.currentTime + 0.2);
    }
  } catch {
    // Audio context not allowed without interaction
  }
}

export const PaperTradingDesk: React.FC<PaperTradingDeskProps> = ({
  ticker,
  name,
  market,
  currency,
  currentPrice,
  defaultSl,
  defaultTp,
  pipSpread: _pipSpread,
  prefillOrder,
}) => {
  // Virtual balance
  const [balance, setBalance] = useState<number>(() => {
    const saved = localStorage.getItem('njia_paper_balance');
    return saved ? parseFloat(saved) : 10000;
  });

  const [activeBroker, setActiveBroker] = useState<string>('JustMarkets (Raw Spread / Pro)');
  const [executionSlip, setExecutionSlip] = useState<{
    ticket: number;
    side: 'BUY' | 'SELL';
    lots: number;
    symbol: string;
    fillPrice: number;
    sl?: number;
    tp?: number;
    time: string;
    broker: string;
  } | null>(null);

  const [positions, setPositions] = useState<Position[]>(() => {
    const saved = localStorage.getItem('njia_paper_positions');
    return saved ? JSON.parse(saved) : [];
  });

  const [closedTrades, setClosedTrades] = useState<ClosedTrade[]>(() => {
    const saved = localStorage.getItem('njia_paper_trades');
    return saved ? JSON.parse(saved) : [];
  });

  const balanceRef = useRef<number>(balance);
  balanceRef.current = balance;
  const positionsJsonRef = useRef<string>(JSON.stringify(positions));
  const closedTradesJsonRef = useRef<string>(JSON.stringify(closedTrades));
  const lastExternalSyncPosJsonRef = useRef<string>(positionsJsonRef.current);

  // Order inputs & Pre-Trade Discipline Gate
  const [direction, setDirection] = useState<'LONG' | 'SHORT'>('LONG');
  const [orderLots, setOrderLots] = useState<number>(market === 'FOREX' || market === 'METALS' ? 0.1 : 10);
  const [customSl, setCustomSl] = useState<string>('');
  const [customTp, setCustomTp] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'order' | 'positions' | 'history'>('order');
  const [tradeMindset, setTradeMindset] = useState<TradeMindset>('DISCIPLINED');
  const [setupGrade, setSetupGrade] = useState<SetupGrade>('A+');
  const [preFlightChecks, setPreFlightChecks] = useState({
    htfAligned: true,
    newsClear: true,
    killzoneActive: true,
    slPlaced: true,
  });

  // React to prefill orders from Institutional Signal card
  useEffect(() => {
    if (prefillOrder) {
      setDirection(prefillOrder.direction);
      if (prefillOrder.lots > 0) setOrderLots(prefillOrder.lots);
      if (prefillOrder.sl) setCustomSl(prefillOrder.sl);
      if (prefillOrder.tp) setCustomTp(prefillOrder.tp);
      setActiveTab(prefillOrder.autoExecuted ? 'positions' : 'order');
    }
  }, [prefillOrder]);

  const [propBlock, setPropBlock] = useState<PropBlockStatus>(() => evaluatePropTradeBlock());
  const [autoSignalEnabled, setAutoSignalEnabled] = useState<boolean>(() => isAutoOpenOnSignalEnabled());

  // Reload from localStorage whenever cloud state hydrates or external watchdog updates positions
  useEffect(() => {
    const syncStorage = () => {
      try {
        const bal = localStorage.getItem('njia_paper_balance');
        if (bal !== null) {
          const parsedBal = parseFloat(bal);
          if (!Number.isNaN(parsedBal) && parsedBal !== balanceRef.current) {
            setBalance(parsedBal);
          }
        }
        const pos = localStorage.getItem('njia_paper_positions');
        if (pos !== null && pos !== positionsJsonRef.current) {
          lastExternalSyncPosJsonRef.current = pos;
          positionsJsonRef.current = pos;
          setPositions(JSON.parse(pos));
        }
        const tr = localStorage.getItem('njia_paper_trades');
        if (tr !== null && tr !== closedTradesJsonRef.current) {
          closedTradesJsonRef.current = tr;
          setClosedTrades(JSON.parse(tr));
        }
      } catch {
        // ignore storage parse failure
      }
    };
    const syncProp = () => setPropBlock(evaluatePropTradeBlock());
    const syncAutoToggle = () => setAutoSignalEnabled(isAutoOpenOnSignalEnabled());
    window.addEventListener(CLOUD_TRADING_HYDRATED_EVENT, syncStorage);
    window.addEventListener(PAPER_POSITIONS_EVENT, syncStorage);
    window.addEventListener(PROP_GUARD_EVENT, syncProp);
    window.addEventListener(AUTO_SIGNAL_PAPER_TOGGLE_EVENT, syncAutoToggle);
    return () => {
      window.removeEventListener(CLOUD_TRADING_HYDRATED_EVENT, syncStorage);
      window.removeEventListener(PAPER_POSITIONS_EVENT, syncStorage);
      window.removeEventListener(PROP_GUARD_EVENT, syncProp);
      window.removeEventListener(AUTO_SIGNAL_PAPER_TOGGLE_EVENT, syncAutoToggle);
    };
  }, []);

  // Sync to localStorage, notify Portfolio Guard & schedule Firestore sync (strictly skip no-op & self-echo writes)
  useEffect(() => {
    const balStr = balance.toString();
    if (localStorage.getItem('njia_paper_balance') !== balStr) {
      localStorage.setItem('njia_paper_balance', balStr);
      scheduleTradingCloudPush();
    }
  }, [balance]);

  useEffect(() => {
    const serialized = JSON.stringify(positions);
    positionsJsonRef.current = serialized;
    const isSelfWrite = serialized === lastExternalSyncPosJsonRef.current;
    if (localStorage.getItem('njia_paper_positions') !== serialized) {
      localStorage.setItem('njia_paper_positions', serialized);
      scheduleTradingCloudPush();
    }
    if (!isSelfWrite) {
      lastExternalSyncPosJsonRef.current = serialized;
      emitPaperPositionsUpdated();
    }
  }, [positions]);

  useEffect(() => {
    const serialized = JSON.stringify(closedTrades);
    closedTradesJsonRef.current = serialized;
    if (localStorage.getItem('njia_paper_trades') !== serialized) {
      localStorage.setItem('njia_paper_trades', serialized);
      scheduleTradingCloudPush();
    }
  }, [closedTrades]);

  // Calculate live Ask and Bid with authentic broker spreads
  const isGold = ticker.includes('XAU');
  const digits = getAssetPriceDigits(ticker, market, currentPrice);
  const spread = getAssetSpread(ticker, market, currentPrice);
  const liveAsk = Number((currentPrice + spread / 2).toFixed(digits));
  const liveBid = Number((currentPrice - spread / 2).toFixed(digits));

  const assetSession = getAssetMarketSession(ticker, market);

  // Update open positions matching current active ticker when its market is open
  useEffect(() => {
    if (!assetSession.isOpen) return;
    setPositions((prevPositions) => {
      if (prevPositions.length === 0) return prevPositions;
      let didChange = false;
      const next = prevPositions.map((pos) => {
        if (pos.ticker.toUpperCase().replace(/[/_\s-]/g, '') !== ticker.toUpperCase().replace(/[/_\s-]/g, '')) return pos;
        const marketExitPrice = pos.direction === 'LONG' ? liveBid : liveAsk;
        const { pnl, pnlPercent } = calculatePositionPnL(
          pos.ticker,
          pos.market,
          pos.direction,
          pos.lots,
          pos.entryPrice,
          marketExitPrice
        );

        if (pos.currentPrice === marketExitPrice && pos.pnl === pnl && pos.pnlPercent === pnlPercent) {
          return pos;
        }
        didChange = true;
        return {
          ...pos,
          currentPrice: marketExitPrice,
          pnl,
          pnlPercent,
        };
      });
      return didChange ? next : prevPositions;
    });
  }, [currentPrice, liveAsk, liveBid, ticker, assetSession.isOpen]);

  // Handle open real-style MT5 trade
  const handleExecuteOrder = (dir: 'LONG' | 'SHORT') => {
    if (!getAssetMarketSession(ticker, market).isOpen) {
      return;
    }
    if (evaluatePropTradeBlock().blocked) {
      return;
    }
    const sl = parseFloat(customSl) || (defaultSl ? parseFloat(defaultSl.replace(/[^0-9.]/g, '')) : undefined);
    const tp = parseFloat(customTp) || (defaultTp ? parseFloat(defaultTp.replace(/[^0-9.]/g, '')) : undefined);

    const fillPrice = dir === 'LONG' ? liveAsk : liveBid;
    const marketMark = dir === 'LONG' ? liveBid : liveAsk;
    const ticket = 98000000 + (Date.now() % 900000);
    const { pnl: initialSpreadPnl, pnlPercent } = calculatePositionPnL(
      ticker,
      market,
      dir,
      orderLots,
      fillPrice,
      marketMark
    );

    const newPos: Position = {
      id: `pos-${ticket}`,
      ticket,
      ticker,
      name,
      currency,
      market,
      direction: dir,
      lots: orderLots,
      entryPrice: fillPrice,
      currentPrice: marketMark,
      stopLoss: sl,
      takeProfit: tp,
      pnl: initialSpreadPnl,
      pnlPercent,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      executionType: 'Market Execution',
      brokerServer: activeBroker,
      isAutoSignal: false,
      strategy: 'Manual Terminal Order',
      mindset: tradeMindset,
      setupGrade,
    };

    setPositions((prev) => [newPos, ...prev]);
    playTradeSound('open');
    setActiveTab('positions');

    // Show MT5 execution slip toast
    setExecutionSlip({
      ticket,
      side: dir === 'LONG' ? 'BUY' : 'SELL',
      lots: orderLots,
      symbol: ticker,
      fillPrice,
      sl,
      tp,
      time: new Date().toLocaleTimeString(),
      broker: activeBroker,
    });
    setTimeout(() => setExecutionSlip(null), 5000);

    // Synchronize asynchronously with server MT5 webhook bridge
    apiFetch('/api/ea/open-trade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: ticker.replace('/', ''),
        type: dir === 'LONG' ? 'BUY' : 'SELL',
        lots: orderLots,
        price: fillPrice,
        sl,
        tp,
      }),
    }).catch(() => {});
  };

  // MT5 Position Action: Move SL to Break-Even (BE + Spread)
  const handleLockBreakEven = (id: string) => {
    setPositions((prev) =>
      prev.map((pos) => {
        if (pos.id !== id) return pos;
        const rowDigits = getAssetPriceDigits(pos.ticker, pos.market, pos.entryPrice);
        const rowSpread = getAssetSpread(pos.ticker, pos.market, pos.entryPrice);
        const newSl = pos.direction === 'LONG' ? pos.entryPrice + rowSpread : pos.entryPrice - rowSpread;
        playTradeSound('open');
        return {
          ...pos,
          stopLoss: Number(newSl.toFixed(rowDigits)),
          isBreakEvenLocked: true,
        };
      })
    );
  };

  // MT5 Position Action: Partial Close (Bank 70% at TP1)
  const handlePartialClose = (id: string) => {
    const pos = positions.find((p) => p.id === id);
    if (!pos || pos.lots <= 0.01) return;

    const closeLots = Math.max(0.01, Math.round(pos.lots * 0.70 * 100) / 100);
    const remainingLots = Math.max(0.01, Math.round((pos.lots - closeLots) * 100) / 100);
    const realizedPortionPnl = Math.round(pos.pnl * (closeLots / pos.lots) * 100) / 100;

    setBalance((prev) => Math.round((prev + realizedPortionPnl) * 100) / 100);
    syncRealizedTradePnlToProp(realizedPortionPnl);
    playTradeSound('win');
    confetti({ particleCount: 30, spread: 50, origin: { y: 0.8 } });

    const partialClosed: ClosedTrade = {
      id: nextPaperDeskUid('closed-partial'),
      ticker: `${pos.ticker} (#${pos.ticket} 70% TP1)`,
      direction: pos.direction,
      lots: closeLots,
      entryPrice: pos.entryPrice,
      exitPrice: pos.currentPrice,
      currency: pos.currency,
      pnl: realizedPortionPnl,
      pnlPercent: pos.pnlPercent,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      outcome: realizedPortionPnl >= 0 ? 'WIN' : 'LOSS',
      isAutoSignal: pos.isAutoSignal,
      strategy: pos.strategy,
      timeframe: pos.timeframe,
      signalId: pos.signalId,
      confidenceScore: pos.confidenceScore,
      closeReason: 'TP1_PARTIAL',
      mindset: pos.mindset || 'DISCIPLINED',
      setupGrade: pos.setupGrade || 'A+',
    };
    setClosedTrades((prev) => [partialClosed, ...prev]);

    setPositions((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p;
        return {
          ...p,
          lots: remainingLots,
          pnl: Math.round(p.pnl * (remainingLots / p.lots) * 100) / 100,
        };
      })
    );
  };

  // Close trade at market
  const handleClosePosition = (id: string) => {
    const pos = positions.find((p) => p.id === id);
    if (!pos) return;

    const newBalance = Math.round((balance + pos.pnl) * 100) / 100;
    setBalance(newBalance);
    syncRealizedTradePnlToProp(pos.pnl);

    const isWin = pos.pnl >= 0;
    if (isWin) {
      playTradeSound('win');
      confetti({ particleCount: 40, spread: 60, origin: { y: 0.8 } });
    } else {
      playTradeSound('loss');
    }

    const closed: ClosedTrade = {
      id: nextPaperDeskUid('closed'),
      ticker: `${pos.ticker} (#${pos.ticket})`,
      direction: pos.direction,
      lots: pos.lots,
      entryPrice: pos.entryPrice,
      exitPrice: pos.currentPrice,
      currency: pos.currency,
      pnl: pos.pnl,
      pnlPercent: pos.pnlPercent,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      outcome: isWin ? 'WIN' : 'LOSS',
      isAutoSignal: pos.isAutoSignal,
      strategy: pos.strategy,
      timeframe: pos.timeframe,
      signalId: pos.signalId,
      confidenceScore: pos.confidenceScore,
      closeReason: 'MANUAL',
      mindset: pos.mindset || 'DISCIPLINED',
      setupGrade: pos.setupGrade || 'A+',
    };

    setClosedTrades((prev) => [closed, ...prev]);
    setPositions((prev) => prev.filter((p) => p.id !== id));
  };

  // Reset balance
  const handleResetBalance = () => {
    setBalance(10000);
    setPositions([]);
    setClosedTrades([]);
  };

  // Floating PnL
  const totalFloatingPnl = positions.reduce((acc, p) => acc + p.pnl, 0);
  const winCount = closedTrades.filter((t) => t.outcome === 'WIN').length;
  const winRate = closedTrades.length > 0 ? Math.round((winCount / closedTrades.length) * 100) : 0;

  return (
    <div className="rounded-2xl bg-[#0c1322] border border-[#18253b] overflow-hidden">
      {/* Execution Slip Toast Notification */}
      {executionSlip && (
        <div className="bg-gradient-to-r from-emerald-950/90 via-[#0a1828] to-[#081220] border-b border-emerald-500/40 p-3 flex items-center justify-between animate-fadeIn">
          <div className="flex items-center gap-3">
            <span className="flex h-2.5 w-2.5 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
            </span>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono font-black text-emerald-400 uppercase tracking-wide">
                  MT5 ORDER FILLED & CONFIRMED
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/40">
                  Ticket #{executionSlip.ticket}
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-teal-500/10 text-teal-300 border border-teal-500/20">
                  {executionSlip.broker}
                </span>
              </div>
              <p className="text-xs text-slate-200 font-mono mt-0.5">
                <strong className={executionSlip.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}>
                  {executionSlip.side} {executionSlip.lots} Lots {executionSlip.symbol}
                </strong>{' '}
                filled @ <span className="text-white font-bold">{executionSlip.fillPrice.toFixed(digits)}</span> •
                Latency: <span className="text-cyan-400">12ms</span> (Instant Market Fill)
              </p>
            </div>
          </div>
          <button
            onClick={() => setExecutionSlip(null)}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Header bar */}
      <div className="p-4 border-b border-[#141f33] flex flex-wrap items-center justify-between gap-3 bg-[#080d18]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Zap className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-white">Institutional MT5 Live Trading Desk</h3>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                <Radio className="w-2.5 h-2.5 text-emerald-400 animate-pulse" />
                BROKER CONNECTED
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Real MT5 ticket execution, broker spreads & dynamic multi-target trade management
            </p>
          </div>
        </div>

        {/* Auto-Signal Toggle + Virtual Account Balance */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              const next = !autoSignalEnabled;
              setAutoOpenOnSignalEnabled(next);
              setAutoSignalEnabled(next);
            }}
            title="Automatically open a Paper Trade whenever a BUY/SELL signal is indicated and log outcomes to Forex Journal"
            className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-mono font-bold transition-colors cursor-pointer flex items-center gap-1.5 ${
              autoSignalEnabled
                ? 'bg-[#0df2c9]/15 text-[#0df2c9] border-[#0df2c9]/40'
                : 'bg-[#121c2e] text-slate-400 border-[#223454] hover:text-white'
            }`}
          >
            <Zap className="w-3 h-3" />
            <span>Auto-Open Signals: {autoSignalEnabled ? 'ON' : 'OFF'}</span>
          </button>

          <div className="text-right">
            <span className="text-[10px] text-slate-500 uppercase block font-mono">Demo MT5 Equity</span>
            <div className="flex items-baseline gap-1.5">
              <span className="text-base font-bold font-mono text-white">
                ${balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
              {totalFloatingPnl !== 0 && (
                <span
                  className={`text-xs font-mono font-bold ${
                    totalFloatingPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  ({totalFloatingPnl >= 0 ? '+' : ''}${totalFloatingPnl.toFixed(2)})
                </span>
              )}
            </div>
          </div>

          <button
            onClick={handleResetBalance}
            title="Reset Demo Balance to $10,000"
            className="p-1.5 rounded-lg bg-[#142036] hover:bg-[#1b2b48] text-slate-400 hover:text-white transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Mini Navigation Tabs */}
      <div className="flex items-center border-b border-[#141f33] px-4 bg-[#0a101d]">
        <button
          onClick={() => setActiveTab('order')}
          className={`py-2.5 px-3 text-xs font-semibold border-b-2 transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'order'
              ? 'border-[#0df2c9] text-[#0df2c9]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Crosshair className="w-3.5 h-3.5" />
          <span>New Order</span>
        </button>

        <button
          onClick={() => setActiveTab('positions')}
          className={`py-2.5 px-3 text-xs font-semibold border-b-2 transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'positions'
              ? 'border-[#0df2c9] text-[#0df2c9]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          <span>Open Positions ({positions.length})</span>
          {positions.length > 0 && (
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('history')}
          className={`py-2.5 px-3 text-xs font-semibold border-b-2 transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'history'
              ? 'border-[#0df2c9] text-[#0df2c9]'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>Trade Log ({closedTrades.length})</span>
          {closedTrades.length > 0 && (
            <span className="text-[10px] font-mono text-slate-400">[{winRate}% Win]</span>
          )}
        </button>
      </div>

      {/* Tab 1: New Order Panel */}
      {activeTab === 'order' && (
        <div className="p-4 space-y-4">
          {/* MT5 Broker Route Selection */}
          <div className="p-2.5 rounded-xl bg-[#080d18] border border-[#162540] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Server className="w-4 h-4 text-teal-400" />
              <span className="text-xs font-mono font-bold text-slate-300">Execution Server:</span>
            </div>
            <div className="flex items-center gap-1.5">
              {[
                'JustMarkets (Raw Spread / Pro)',
                'FxPesa (Executive Live)',
                'Exness (Zero Spread)',
                'IC Markets (Raw cTrader/MT5)',
              ].map((broker) => (
                <button
                  key={broker}
                  type="button"
                  onClick={() => setActiveBroker(broker)}
                  className={`px-2 py-1 rounded text-[10px] font-mono font-bold transition-all cursor-pointer ${
                    activeBroker === broker
                      ? 'bg-teal-500/20 text-[#0df2c9] border border-teal-500/50'
                      : 'bg-[#121c2d] text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {broker.split(' ')[0]}
                </button>
              ))}
            </div>
          </div>

          {!assetSession.isOpen && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-2 text-xs text-amber-200">
              <span>
                <strong>Market Closed ({assetSession.exchangeName}):</strong> New market orders for{' '}
                <strong>{ticker}</strong> are disabled until session reopens ({assetSession.nextSessionText}).
              </span>
              <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold shrink-0">
                CLOSED
              </span>
            </div>
          )}

          {(() => {
            const exposure = evaluatePortfolioExposure(ticker, direction, orderLots, positions);
            if (exposure.level === 'CLEAR') return null;
            return (
              <div
                className={`p-3 rounded-xl border flex items-center justify-between gap-2 text-xs font-mono ${
                  exposure.level === 'WARNING'
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                    : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                }`}
              >
                <span className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{exposure.message}</span>
                </span>
                <span className="text-[10px] font-black px-2 py-0.5 rounded bg-black/30 shrink-0">
                  {exposure.level}
                </span>
              </div>
            );
          })()}

          {propBlock.blocked && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/45 flex items-center justify-between gap-2 text-xs font-mono text-rose-200">
              <span className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{propBlock.reason}</span>
              </span>
              <span className="text-[10px] font-black px-2 py-0.5 rounded bg-rose-500/25 text-rose-300 shrink-0">
                LOCKED
              </span>
            </div>
          )}

          {/* Pre-Trade Discipline Checklist, Grade & Mindset Tag */}
          <div className="p-3 rounded-xl bg-[#080d18] border border-[#162540] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                <span className="text-slate-400 font-semibold">Mindset:</span>
                {(['DISCIPLINED', 'FOMO', 'REVENGE', 'TIRED'] as TradeMindset[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setTradeMindset(m)}
                    className={`px-2 py-0.5 rounded border cursor-pointer transition-colors ${
                      tradeMindset === m
                        ? m === 'DISCIPLINED'
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                        : 'bg-[#0f1829] text-slate-400 border-[#1a2b46] hover:text-white'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 text-[11px] font-mono">
                <span className="text-slate-400 font-semibold">Setup:</span>
                {(['A+', 'B', 'C'] as SetupGrade[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setSetupGrade(g)}
                    className={`px-2 py-0.5 rounded border cursor-pointer transition-colors ${
                      setupGrade === g
                        ? 'bg-[#0df2c9]/20 text-[#0df2c9] border-[#0df2c9]/40'
                        : 'bg-[#0f1829] text-slate-400 border-[#1a2b46] hover:text-white'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-300">
              {(
                [
                  { key: 'htfAligned', label: 'HTF Bias Aligned' },
                  { key: 'killzoneActive', label: 'Liquid Session' },
                  { key: 'newsClear', label: 'No Red News <30m' },
                  { key: 'slPlaced', label: 'Hard SL Defined' },
                ] as const
              ).map((item) => (
                <label key={item.key} className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={preFlightChecks[item.key]}
                    onChange={(e) =>
                      setPreFlightChecks((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="accent-[#0df2c9] rounded"
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>

            {(tradeMindset === 'FOMO' || tradeMindset === 'REVENGE' || tradeMindset === 'TIRED') && (
              <div className="text-[11px] font-mono text-rose-300 flex items-center gap-1.5 pt-0.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Tilt Warning: Emotional {tradeMindset} entries are logged separately in your Journal &amp; hurt long-term expectancy.
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* 1-Click BUY Button (Executes at live Ask) */}
            <button
              onClick={() => handleExecuteOrder('LONG')}
              disabled={!assetSession.isOpen || propBlock.blocked}
              className={`p-3.5 rounded-xl bg-gradient-to-br from-emerald-600/30 to-emerald-950/60 border border-emerald-500/50 text-left transition-all group ${
                assetSession.isOpen && !propBlock.blocked
                  ? 'hover:border-emerald-400 cursor-pointer hover:shadow-lg hover:shadow-emerald-500/10'
                  : 'opacity-45 cursor-not-allowed'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1">
                  <TrendingUp className="w-4 h-4" />
                  BUY / LONG (Ask)
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">
                  {propBlock.blocked ? 'Prop Locked' : assetSession.isOpen ? 'Instant MT5 Fill' : 'Market Closed'}
                </span>
              </div>
              <div className="text-xl font-extrabold font-mono text-white group-hover:text-emerald-300 transition-colors">
                {currency} {liveAsk.toFixed(digits)}
              </div>
              <div className="text-[10px] text-slate-400 mt-1 flex items-center justify-between">
                <span>Spread: {(spread * (isGold ? 10 : 10000)).toFixed(1)} pips</span>
                <span className="text-emerald-400 font-medium">Fills at Ask</span>
              </div>
            </button>

            {/* 1-Click SELL Button (Executes at live Bid) */}
            <button
              onClick={() => handleExecuteOrder('SHORT')}
              disabled={!assetSession.isOpen || propBlock.blocked}
              className={`p-3.5 rounded-xl bg-gradient-to-br from-rose-600/30 to-rose-950/60 border border-rose-500/50 text-left transition-all group ${
                assetSession.isOpen && !propBlock.blocked
                  ? 'hover:border-rose-400 cursor-pointer hover:shadow-lg hover:shadow-rose-500/10'
                  : 'opacity-45 cursor-not-allowed'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-bold text-rose-400 uppercase tracking-wider flex items-center gap-1">
                  <TrendingDown className="w-4 h-4" />
                  SELL / SHORT (Bid)
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold">
                  {propBlock.blocked ? 'Prop Locked' : assetSession.isOpen ? 'Instant MT5 Fill' : 'Market Closed'}
                </span>
              </div>
              <div className="text-xl font-extrabold font-mono text-white group-hover:text-rose-300 transition-colors">
                {currency} {liveBid.toFixed(digits)}
              </div>
              <div className="text-[10px] text-slate-400 mt-1 flex items-center justify-between">
                <span>Spread: {(spread * (isGold ? 10 : 10000)).toFixed(1)} pips</span>
                <span className="text-rose-400 font-medium">Fills at Bid</span>
              </div>
            </button>
          </div>

          {/* Sizing & Risk Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <div>
              <label className="text-[11px] text-slate-400 font-medium block mb-1">
                {market === 'FOREX' || market === 'METALS' ? 'Lot Size (Volume)' : 'Number of Shares'}
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  step={market === 'FOREX' || market === 'METALS' ? '0.01' : '1'}
                  min={market === 'FOREX' || market === 'METALS' ? '0.01' : '1'}
                  value={orderLots}
                  onChange={(e) => setOrderLots(Math.max(0.01, parseFloat(e.target.value) || 0.01))}
                  className="w-full px-3 py-2 rounded-xl bg-[#080d18] border border-[#162540] text-xs font-mono text-white focus:outline-none focus:border-teal-500"
                />
              </div>
              {(market === 'FOREX' || market === 'METALS') && (
                <div className="flex gap-1 mt-1.5">
                  {[0.01, 0.05, 0.1, 0.5, 1.0].map((lot) => (
                    <button
                      key={lot}
                      type="button"
                      onClick={() => setOrderLots(lot)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer ${
                        orderLots === lot
                          ? 'bg-teal-500/30 text-[#0df2c9] border border-teal-500/40'
                          : 'bg-[#142036] text-slate-400 hover:text-white'
                      }`}
                    >
                      {lot}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="text-[11px] text-slate-400 font-medium block mb-1 flex items-center justify-between">
                <span>Take Profit Price</span>
                <span className="text-emerald-400 text-[10px] font-mono">{defaultTp || 'Target TP'}</span>
              </label>
              <input
                type="text"
                placeholder={`e.g. ${(currentPrice * 1.015).toFixed(digits)}`}
                value={customTp}
                onChange={(e) => setCustomTp(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#080d18] border border-[#162540] text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="text-[11px] text-slate-400 font-medium block mb-1 flex items-center justify-between">
                <span>Stop Loss Price</span>
                <span className="text-rose-400 text-[10px] font-mono">{defaultSl || 'Risk SL'}</span>
              </label>
              <input
                type="text"
                placeholder={`e.g. ${(currentPrice * 0.99).toFixed(digits)}`}
                value={customSl}
                onChange={(e) => setCustomSl(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#080d18] border border-[#162540] text-xs font-mono text-white focus:outline-none focus:border-rose-500"
              />
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Open Positions Table */}
      {activeTab === 'positions' && (
        <div className="p-4">
          {positions.length === 0 ? (
            <div className="text-center py-8 text-slate-400">
              <Activity className="w-8 h-8 text-slate-600 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-300">No Open Positions</p>
              <p className="text-xs text-slate-500 mt-1">
                Execute a BUY or SELL order to practice live MT5 market execution.
              </p>
              <button
                onClick={() => setActiveTab('order')}
                className="mt-4 px-4 py-1.5 rounded-lg bg-teal-500/20 text-[#0df2c9] border border-teal-500/40 text-xs font-bold hover:bg-teal-500/30 cursor-pointer"
              >
                Place Your First MT5 Trade
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#162540] text-slate-400 font-mono text-[10px] uppercase">
                    <th className="pb-2">Order / Server</th>
                    <th className="pb-2">Side</th>
                    <th className="pb-2">Volume</th>
                    <th className="pb-2">Open Price</th>
                    <th className="pb-2">Current</th>
                    <th className="pb-2">SL / TP</th>
                    <th className="pb-2 text-right">Floating P&L</th>
                    <th className="pb-2 text-right">Trade Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#141f33] font-mono">
                  {positions.map((pos) => {
                    const isProfit = pos.pnl >= 0;
                    const rowDigits = getAssetPriceDigits(pos.ticker, pos.market, pos.entryPrice);
                    return (
                      <tr key={pos.id} className="hover:bg-[#080d18]/50">
                        <td className="py-2.5">
                          <div className="font-bold text-white flex items-center gap-1.5 flex-wrap">
                            <span>{pos.ticker}</span>
                            <span className="text-[10px] text-teal-400 font-mono">#{pos.ticket}</span>
                            {pos.isAutoSignal && (
                              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#0df2c9]/15 text-[#0df2c9] border border-[#0df2c9]/30">
                                AUTO {pos.timeframe || ''}
                              </span>
                            )}
                          </div>
                          <span className="text-[9px] text-slate-500 block truncate max-w-[170px]">
                            {pos.strategy || pos.brokerServer?.split(' ')[0] || 'MT5-Live'} • {pos.timestamp}
                          </span>
                        </td>
                        <td className="py-2.5">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              pos.direction === 'LONG'
                                ? 'bg-emerald-500/20 text-emerald-400'
                                : 'bg-rose-500/20 text-rose-400'
                            }`}
                          >
                            {pos.direction === 'LONG' ? 'BUY' : 'SELL'}
                          </span>
                        </td>
                        <td className="py-2.5 text-slate-300">
                          {pos.lots} {pos.market === 'FOREX' || pos.market === 'METALS' || pos.market === 'INDICES' ? 'Lots' : 'shs'}
                        </td>
                        <td className="py-2.5 text-slate-400">
                          {pos.entryPrice.toFixed(rowDigits)}
                        </td>
                        <td className="py-2.5 text-white font-semibold">
                          {pos.currentPrice.toFixed(rowDigits)}
                        </td>
                        <td className="py-2.5 text-[10px]">
                          {pos.isBreakEvenLocked ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400 font-bold px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30">
                              <Lock className="w-2.5 h-2.5" /> BE LOCKED
                            </span>
                          ) : (
                            <div className="space-y-0.5 text-slate-400">
                              <div>SL: {pos.stopLoss ? pos.stopLoss.toFixed(rowDigits) : 'None'}</div>
                              {pos.tp1 && <div>TP1: {pos.tp1.toFixed(rowDigits)}</div>}
                              <div>TP: {pos.takeProfit ? pos.takeProfit.toFixed(rowDigits) : 'None'}</div>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 text-right font-bold">
                          <span className={isProfit ? 'text-emerald-400' : 'text-rose-400'}>
                            {isProfit ? '+' : ''}${pos.pnl.toFixed(2)} ({isProfit ? '+' : ''}
                            {pos.pnlPercent.toFixed(2)}%)
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            {!pos.isBreakEvenLocked && (
                              <button
                                onClick={() => handleLockBreakEven(pos.id)}
                                title="Move Stop Loss to Break-Even + Spread"
                                className="px-2 py-1 rounded bg-[#102035] hover:bg-emerald-500/20 hover:text-emerald-300 text-slate-300 font-bold text-[9px] transition-all cursor-pointer border border-[#1b3456]"
                              >
                                BE Lock
                              </button>
                            )}
                            <button
                              onClick={() => handlePartialClose(pos.id)}
                              title="Bank 70% Profit at Target and let runner ride"
                              className="px-2 py-1 rounded bg-[#102035] hover:bg-teal-500/20 hover:text-teal-300 text-slate-300 font-bold text-[9px] transition-all cursor-pointer border border-[#1b3456]"
                            >
                              70% Bank
                            </button>
                            <button
                              onClick={() => handleClosePosition(pos.id)}
                              title="Close entire position at market"
                              className="px-2 py-1 rounded bg-[#18253b] hover:bg-rose-500/20 hover:text-rose-400 text-slate-300 font-bold text-[9px] transition-all cursor-pointer border border-[#223654]"
                            >
                              Close
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Trade History */}
      {activeTab === 'history' && (
        <div className="p-4">
          {closedTrades.length === 0 ? (
            <div className="text-center py-8 text-slate-400">
              <History className="w-8 h-8 text-slate-600 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-300">No Closed Trades Yet</p>
              <p className="text-xs text-slate-500 mt-1">Closed positions will appear here with win/loss telemetry.</p>
            </div>
          ) : (
            <div className="overflow-x-auto space-y-2">
              <div className="flex items-center justify-between text-xs pb-2 border-b border-[#141f33]">
                <span className="text-slate-400">Total Closed: {closedTrades.length}</span>
                <span className="text-emerald-400 font-bold">Win Rate: {winRate}%</span>
                <span className="text-slate-300 font-mono">
                  Net Realized:{' '}
                  <span
                    className={
                      closedTrades.reduce((acc, t) => acc + t.pnl, 0) >= 0
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }
                  >
                    ${closedTrades.reduce((acc, t) => acc + t.pnl, 0).toFixed(2)}
                  </span>
                </span>
              </div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {closedTrades.map((trade) => (
                  <div
                    key={trade.id}
                    className="p-2 rounded-xl bg-[#080d18] border border-[#141f33] flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          trade.outcome === 'WIN' ? 'bg-emerald-400' : 'bg-rose-400'
                        }`}
                      />
                      <span className="font-bold text-white font-mono truncate">{trade.ticker}</span>
                      <span className="text-[10px] text-slate-400">{trade.direction}</span>
                      {trade.isAutoSignal && (
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#0df2c9]/15 text-[#0df2c9] border border-[#0df2c9]/30">
                          AUTO {trade.timeframe || ''}
                        </span>
                      )}
                      <span className="text-[10px] text-slate-500">• {trade.timestamp}</span>
                    </div>
                    <div className="flex items-center gap-3 font-mono shrink-0">
                      <span className="text-[11px] text-slate-400">
                        {trade.entryPrice.toFixed(trade.entryPrice < 10 ? 5 : 2)} → {trade.exitPrice.toFixed(trade.exitPrice < 10 ? 5 : 2)}
                      </span>
                      <span
                        className={`font-bold ${
                          trade.outcome === 'WIN' ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {trade.pnl >= 0 ? '+' : '-'}${Math.abs(trade.pnl).toFixed(2)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
