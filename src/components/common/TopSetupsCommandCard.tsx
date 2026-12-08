import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookmarkCheck,
  BookmarkPlus,
  Compass,
  Radar,
  ShieldAlert,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useFinance } from '../../context/FinanceContext.tsx';
import {
  extractMacroCorrelationContext,
  lookupTradingViewQuote,
  useTradingViewQuotes,
} from '../../utils/tradingViewSync.ts';
import {
  computeCurrencyStrengthFromQuotes,
  findBestPairSignal,
  getHigherTimeframeChain,
  getSymbolPrecision,
  type BestPairSignalResult,
} from '../../utils/signalEngine.ts';
import {
  fetchServerSignalLeaderboard,
  recordTrackedSignal,
  type ServerLeaderboardPayload,
} from '../../utils/signalScorecard.ts';
import { useVerifiedOhlcvMap } from '../../utils/ohlcvScannerCache.ts';
import { detectRealOrderBlocksAndPools } from '../../utils/orderFlowEngine.ts';
import type { Candle } from '../../utils/stockCandles.ts';

interface WatchlistInstrument {
  symbol: string;
  label: string;
  market: 'FOREX' | 'METALS' | 'INDICES' | 'CRYPTO';
}

const COMMAND_WATCHLIST: WatchlistInstrument[] = [
  { symbol: 'XAU/USD', label: 'Gold Spot', market: 'METALS' },
  { symbol: 'EUR/USD', label: 'Euro / US Dollar', market: 'FOREX' },
  { symbol: 'GBP/USD', label: 'British Pound', market: 'FOREX' },
  { symbol: 'USD/JPY', label: 'US Dollar / Yen', market: 'FOREX' },
  { symbol: 'GBP/JPY', label: 'Pound / Yen', market: 'FOREX' },
  { symbol: 'EUR/JPY', label: 'Euro / Yen', market: 'FOREX' },
  { symbol: 'AUD/USD', label: 'Aussie / Dollar', market: 'FOREX' },
  { symbol: 'USD/CAD', label: 'Dollar / Loonie', market: 'FOREX' },
  { symbol: 'USD/CHF', label: 'Dollar / Franc', market: 'FOREX' },
  { symbol: 'USD/KES', label: 'Dollar / Kenyan Shilling', market: 'FOREX' },
  { symbol: 'NAS100', label: 'Nasdaq 100', market: 'INDICES' },
  { symbol: 'US30', label: 'Dow Jones 30', market: 'INDICES' },
  { symbol: 'BTC/USD', label: 'Bitcoin Spot', market: 'CRYPTO' },
];

interface EvaluatedSetupItem {
  instrument: WatchlistInstrument;
  price: number;
  isLiveQuote: boolean;
  changePercent: number;
  bestMatch: BestPairSignalResult;
  decimals: number;
  verifiedWinRate: number | null;
  verifiedResolved: number;
}

export const TopSetupsCommandCard: React.FC = () => {
  const { setActiveTab } = useFinance();
  const liveQuotes = useTradingViewQuotes(3000);
  const [leaderboard, setLeaderboard] = useState<ServerLeaderboardPayload | null>(null);
  const [auditedSymbols, setAuditedSymbols] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    const syncBoard = () => {
      fetchServerSignalLeaderboard()
        .then((res) => {
          if (active && res) setLeaderboard(res);
        })
        .catch(() => {});
    };
    syncBoard();
    const timer = setInterval(syncBoard, 20000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const macroEnriched = useMemo(() => {
    const macroBase = extractMacroCorrelationContext(liveQuotes);
    const currencyStrengths = computeCurrencyStrengthFromQuotes(liveQuotes, '1H');
    return { ...(macroBase || {}), currencyStrengths };
  }, [liveQuotes]);

  // Pass 1: rank live quote candidates to decide which top 5 instruments to verify with real multi-TF OHLCV candles
  const ohlcvVerificationRequests = useMemo(() => {
    const preRanked: Array<{ inst: WatchlistInstrument; bestTf: string; rankScore: number }> = [];
    for (const inst of COMMAND_WATCHLIST) {
      const cleanSym = inst.symbol.replace('/', '').toUpperCase();
      const q = lookupTradingViewQuote(liveQuotes, inst.symbol) || lookupTradingViewQuote(liveQuotes, cleanSym);
      if (!q || !(q.price > 0) || q.isFallback === true) continue;
      const quickBest = findBestPairSignal({
        symbol: cleanSym,
        spotPrice: q.price,
        quote: q,
        market: inst.market,
        macroContext: macroEnriched,
      });
      preRanked.push({
        inst,
        bestTf: quickBest.bestTimeframe,
        rankScore:
          quickBest.rankScore +
          quickBest.bestSignal.confidenceScore +
          (quickBest.bestSignal.isTradeable ? 25 : 0),
      });
    }
    preRanked.sort((a, b) => b.rankScore - a.rankScore);
    return preRanked.slice(0, 5).map(({ inst, bestTf }) => {
      const htf = getHigherTimeframeChain(bestTf)[0];
      const timeframes = Array.from(new Set([bestTf, htf || '1H', '4H'])).slice(0, 2);
      return { symbol: inst.symbol, timeframes };
    });
  }, [liveQuotes, macroEnriched]);

  const verifiedOhlcvBySymbol = useVerifiedOhlcvMap(ohlcvVerificationRequests);

  const evaluated = useMemo(() => {
    const byPairMap = new Map<string, { winRate: number; resolved: number }>();
    if (leaderboard?.byPair) {
      for (const row of leaderboard.byPair) {
        byPairMap.set(row.symbol.toUpperCase(), {
          winRate: row.winRate,
          resolved: (row.wins || 0) + (row.losses || 0),
        });
      }
    }

    const items: EvaluatedSetupItem[] = [];
    for (const inst of COMMAND_WATCHLIST) {
      const cleanSym = inst.symbol.replace('/', '').toUpperCase();
      const q = lookupTradingViewQuote(liveQuotes, inst.symbol) || lookupTradingViewQuote(liveQuotes, cleanSym);
      if (!q || !(q.price > 0)) continue;

      const isLiveQuote = q.isFallback !== true;
      const spot = q.price;
      const pairHtfCandles = verifiedOhlcvBySymbol[inst.symbol] || verifiedOhlcvBySymbol[cleanSym];

      const bestMatch = findBestPairSignal({
        symbol: cleanSym,
        spotPrice: spot,
        quote: q,
        market: inst.market,
        macroContext: macroEnriched,
        htfCandles: pairHtfCandles,
        resolveOrderFlowZones: (_tf, bars) =>
          detectRealOrderBlocksAndPools(bars as Candle[], spot, inst.symbol),
        bid: q.bid,
        ask: q.ask,
      });
      const decimals = getSymbolPrecision(inst.symbol, spot, inst.market);
      const pairStats = byPairMap.get(inst.symbol.toUpperCase()) || byPairMap.get(cleanSym);

      items.push({
        instrument: inst,
        price: spot,
        isLiveQuote,
        changePercent: Number(q.changePercent || 0),
        bestMatch,
        decimals,
        verifiedWinRate: pairStats && pairStats.resolved > 0 ? pairStats.winRate : null,
        verifiedResolved: pairStats?.resolved || 0,
      });
    }

    items.sort((a, b) => {
      if (a.isLiveQuote !== b.isLiveQuote) return a.isLiveQuote ? -1 : 1;
      const aTrade = a.bestMatch.bestSignal.isTradeable ? 1 : 0;
      const bTrade = b.bestMatch.bestSignal.isTradeable ? 1 : 0;
      if (aTrade !== bTrade) return bTrade - aTrade;
      const aScore = a.bestMatch.rankScore + a.bestMatch.bestSignal.confidenceScore;
      const bScore = b.bestMatch.rankScore + b.bestMatch.bestSignal.confidenceScore;
      return bScore - aScore;
    });

    const liveCount = items.filter((i) => i.isLiveQuote).length;
    const confirmedCount = items.filter((i) => i.isLiveQuote && i.bestMatch.bestSignal.isTradeable).length;

    return {
      topThree: items.slice(0, 3),
      totalScanned: items.length,
      liveCount,
      confirmedCount,
    };
  }, [liveQuotes, leaderboard, macroEnriched, verifiedOhlcvBySymbol]);

  const handleOpenChart = (symbol: string, timeframe: string) => {
    try {
      sessionStorage.setItem(
        'njia_jarvis_pending_focus',
        JSON.stringify({ symbol, timeframe })
      );
    } catch {
      // ignore sessionStorage quota errors
    }
    setActiveTab('stocks');
    setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent('njia-jarvis-focus-asset', {
          detail: { symbol, timeframe },
        })
      );
    }, 60);
  };

  const handleAuditSetup = (item: EvaluatedSetupItem) => {
    const sig = item.bestMatch.bestSignal;
    const recorded = recordTrackedSignal({
      symbol: item.instrument.symbol,
      market: item.instrument.market,
      timeframe: sig.timeframeLabel || item.bestMatch.bestTimeframe,
      source: 'RADAR',
      direction: sig.direction,
      action: sig.action,
      entryPrice: sig.entryPrice,
      sl: sig.sl,
      tp1: sig.tp1,
      tp2: sig.tp2,
      riskReward: sig.riskReward,
      confidenceScore: sig.confidenceScore,
    });
    if (recorded) {
      setAuditedSymbols((prev) => ({ ...prev, [item.instrument.symbol]: true }));
      setTimeout(() => {
        setAuditedSymbols((prev) => ({ ...prev, [item.instrument.symbol]: false }));
      }, 3000);
    }
  };

  return (
    <div className="rounded-2xl bg-[#0c1424] border border-[#182844] p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#142036] pb-3">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-teal-500/10 border border-teal-500/30 flex items-center justify-center text-[#0df2c9] shrink-0 mt-0.5">
            <Radar className="w-4 h-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm sm:text-base font-bold text-white">
                Today&apos;s Top Verified Setups
              </h2>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-[#080f1d] border border-[#1a2c4a] text-[#0df2c9]">
                {evaluated.liveCount}/{evaluated.totalScanned || COMMAND_WATCHLIST.length} Live Feeds
              </span>
              {evaluated.confirmedCount > 0 && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                  {evaluated.confirmedCount} Confirmed
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Live cross-market scan pairing each instrument with its highest-conviction timeframe and 24/7 audited history.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('forex-suite')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#080f1d] hover:bg-[#111e36] border border-[#1d3052] text-slate-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Compass className="w-3.5 h-3.5 text-cyan-400" />
            <span>Forex Suite</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('stocks')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0df2c9]/15 hover:bg-[#0df2c9]/25 border border-[#0df2c9]/40 text-[#0df2c9] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>All Markets</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {evaluated.topThree.length === 0 ? (
        <div className="rounded-xl bg-[#080f1d] border border-[#142036] p-5 text-center space-y-1.5">
          <p className="text-sm font-semibold text-slate-200">
            Syncing real-time TradingView market quotes...
          </p>
          <p className="text-xs text-slate-400">
            Live cross-market setups appear here automatically as soon as non-fallback quotes arrive.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          {evaluated.topThree.map((item) => {
            const sig = item.bestMatch.bestSignal;
            const isBuy = sig.direction === 'BUY';
            const isConfirmed = item.isLiveQuote && sig.isTradeable;
            const wasAudited = Boolean(auditedSymbols[item.instrument.symbol]);

            return (
              <div
                key={item.instrument.symbol}
                className={`rounded-xl bg-[#080f1d] border p-3.5 flex flex-col justify-between gap-3 transition-colors ${
                  isConfirmed
                    ? 'border-emerald-500/35 hover:border-emerald-400/60'
                    : 'border-[#16243d] hover:border-amber-500/40'
                }`}
              >
                <div className="space-y-2.5">
                  {/* Card Top Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-extrabold text-white tracking-tight">
                          {item.instrument.symbol}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
                            item.isLiveQuote
                              ? 'bg-teal-500/15 text-[#0df2c9] border-teal-500/35'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                          }`}
                        >
                          {!item.isLiveQuote
                            ? 'FALLBACK'
                            : sig.feedStatus === 'OHLCV'
                            ? 'OHLCV+OB'
                            : 'TV LIVE'}
                        </span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-[#101c33] text-cyan-300 border border-[#1d3258]">
                          {item.bestMatch.bestTimeframe}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">
                        {sig.pairProfileLabel || item.instrument.label}
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold font-mono tabular-nums text-white">
                        {item.price.toFixed(item.decimals)}
                      </div>
                      <div
                        className={`text-[11px] font-mono tabular-nums ${
                          item.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {item.changePercent >= 0 ? '+' : ''}
                        {item.changePercent.toFixed(2)}%
                      </div>
                    </div>
                  </div>

                  {/* Direction + Grade + Conviction */}
                  <div className="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg bg-[#0c1628] border border-[#15243e]">
                    <div className="flex items-center gap-1.5">
                      {isBuy ? (
                        <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <TrendingDown className="w-3.5 h-3.5 text-rose-400" />
                      )}
                      <span
                        className={`text-xs font-extrabold tracking-wide ${
                          isBuy ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {sig.action}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
                          isConfirmed
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                        }`}
                      >
                        {isConfirmed ? `Grade ${sig.signalGrade}` : 'Early Bias'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 font-mono tabular-nums text-xs">
                      {item.verifiedWinRate !== null && (
                        <span
                          className="text-[10px] text-cyan-300"
                          title={`24/7 server audit win rate across ${item.verifiedResolved} resolved signals`}
                        >
                          {item.verifiedWinRate}% WR
                        </span>
                      )}
                      <span
                        className={`font-extrabold ${
                          isConfirmed ? 'text-[#0df2c9]' : 'text-amber-300'
                        }`}
                      >
                        {sig.confidenceScore}%
                      </span>
                    </div>
                  </div>

                  {/* Levels Grid */}
                  <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono tabular-nums">
                    <div className="p-2 rounded-lg bg-[#050b16] border border-[#122038]">
                      <span className="text-[10px] text-slate-400 block">Entry</span>
                      <span className="text-slate-100 font-bold truncate block">
                        {sig.entryPrice.toFixed(item.decimals)}
                      </span>
                    </div>
                    <div className="p-2 rounded-lg bg-rose-950/20 border border-rose-500/25">
                      <span className="text-[10px] text-rose-300 block">Stop Loss</span>
                      <span className="text-rose-200 font-bold truncate block">
                        {sig.sl.toFixed(item.decimals)}
                      </span>
                    </div>
                    <div className="p-2 rounded-lg bg-emerald-950/20 border border-emerald-500/25">
                      <span className="text-[10px] text-emerald-300 block">
                        TP1 ({sig.riskReward})
                      </span>
                      <span className="text-emerald-200 font-bold truncate block">
                        {sig.tp1.toFixed(item.decimals)}
                      </span>
                    </div>
                  </div>

                  {/* Reason / Edge Line */}
                  {!item.isLiveQuote ? (
                    <div className="flex items-center gap-1.5 text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        Fallback quote — wait for live tick stream before entering.
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-300 truncate">
                      <Sparkles className="w-3 h-3 text-[#0df2c9] shrink-0" />
                      <span className="truncate" title={item.bestMatch.summaryReason}>
                        {sig.currencyEdgeNote || item.bestMatch.summaryReason}
                      </span>
                    </div>
                  )}
                </div>

                {/* Action Row */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleOpenChart(item.instrument.symbol, item.bestMatch.bestTimeframe)}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-[#0df2c9] hover:bg-[#00d2b4] text-[#071317] font-bold text-xs transition-colors cursor-pointer"
                  >
                    <span>Open Chart ({item.bestMatch.bestTimeframe})</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAuditSetup(item)}
                    disabled={!item.isLiveQuote}
                    title={
                      item.isLiveQuote
                        ? 'Save this setup to your Signal Scorecard & 24/7 Server Audit'
                        : 'Live quote required before logging an audited signal'
                    }
                    className={`px-2.5 py-2 rounded-lg border text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      wasAudited
                        ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#0e192d] hover:bg-[#152540] border-[#1f3356] text-slate-200'
                    }`}
                  >
                    {wasAudited ? (
                      <>
                        <BookmarkCheck className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Tracked</span>
                      </>
                    ) : (
                      <>
                        <BookmarkPlus className="w-3.5 h-3.5 text-cyan-300" />
                        <span>Audit</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
