import {
  DEFAULT_GOLD_STRATEGY_PARAMS,
  GoldStrategyParams,
  GoldPosition,
  ClosedGoldTrade,
  GoldOhlcBar,
  GoldIndicatorSnapshot,
  GoldSignalEvaluation,
  computeGoldIndicators,
  computeHtfTrendAlignment,
  evaluateGoldEntrySignal,
  evaluateBasketClose,
  calculateOpenGoldRiskDollars,
  calculateGoldLotSize,
  buildGoldOrderLevels,
  evaluateGoldPositionTick,
  roundGoldPrice,
} from '../../src/utils/goldScalperEngine.ts';
import type { BrokerQueuedOrder, Mt5LivePositionSnapshot } from '../routes/brokerRoutes.ts';

export interface GoldDaemonLog {
  id: string;
  time: string;
  text: string;
  type: 'info' | 'trade' | 'alert' | 'profit';
}

export interface GoldDaemonDeps {
  getLiveGoldQuote: () => Promise<{ bid: number; ask: number; price: number; isFallback: boolean } | null>;
  getGoldOhlcvBars: (timeframe: '1m' | '5m') => Promise<GoldOhlcBar[]>;
  isGoldMarketOpen: () => boolean;
  isHighNewsPause: () => { paused: boolean; title?: string };
  getLastMt5ContactTime: () => number;
  getRealMt5Positions: () => Mt5LivePositionSnapshot[];
  enqueueMt5Order: (order: BrokerQueuedOrder) => void;
  onClosedTrade?: (trade: ClosedGoldTrade, brokerLabel: string) => void;
  onLiveGoldTick?: (bid: number, ask: number) => void;
}

function getBrokerEnv() {
  const oandaKey = (process.env.OANDA_API_KEY || '').trim();
  const oandaAccountId = (process.env.OANDA_ACCOUNT_ID || '').trim();
  const oandaEnv = (process.env.OANDA_ENV || 'practice').trim().toLowerCase() === 'live' ? 'live' : 'practice';
  const oandaBaseUrl = oandaEnv === 'live' ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com';
  const oandaStreamUrl = oandaEnv === 'live' ? 'https://stream-fxtrade.oanda.com' : 'https://stream-fxpractice.oanda.com';

  const metaApiToken = (process.env.METAAPI_TOKEN || '').trim();
  const metaApiAccountId = (process.env.METAAPI_ACCOUNT_ID || '').trim();
  const metaApiBaseUrl = 'https://mt-client-api-v1.agiliumtrade.agiliumtrade.ai';

  return {
    oandaConfigured: Boolean(oandaKey && oandaAccountId),
    oandaKey,
    oandaAccountId,
    oandaEnv,
    oandaBaseUrl,
    oandaStreamUrl,
    metaApiConfigured: Boolean(metaApiToken && metaApiAccountId),
    metaApiToken,
    metaApiAccountId,
    metaApiBaseUrl,
  };
}

function clampNum(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeGoldStrategyParams(raw: unknown, current: GoldStrategyParams): GoldStrategyParams {
  if (!raw || typeof raw !== 'object') return current;
  const r = raw as Record<string, unknown>;
  const goldSymRaw = typeof r.goldSymbol === 'string' ? r.goldSymbol.trim().toUpperCase().replace(/[^A-Z0-9_/.-]/g, '').slice(0, 16) : '';
  return {
    goldSymbol: goldSymRaw || current.goldSymbol,
    fastEMA: Math.round(clampNum(r.fastEMA, current.fastEMA, 2, 50)),
    slowEMA: Math.round(clampNum(r.slowEMA, current.slowEMA, 5, 200)),
    rsiPeriod: Math.round(clampNum(r.rsiPeriod, current.rsiPeriod, 4, 50)),
    buyRSI: clampNum(r.buyRSI, current.buyRSI, 40, 85),
    sellRSI: clampNum(r.sellRSI, current.sellRSI, 15, 60),
    atrPeriod: Math.round(clampNum(r.atrPeriod, current.atrPeriod, 4, 50)),
    stopLossATR: clampNum(r.stopLossATR, current.stopLossATR, 0.3, 6.0),
    takeProfitATR: clampNum(r.takeProfitATR, current.takeProfitATR, 0.4, 15.0),
    basketProfitPercent: clampNum(r.basketProfitPercent, current.basketProfitPercent, 0.05, 10.0),
    requireAllTradesProfitable: typeof r.requireAllTradesProfitable === 'boolean' ? r.requireAllTradesProfitable : current.requireAllTradesProfitable,
    useTrailingStop: typeof r.useTrailingStop === 'boolean' ? r.useTrailingStop : current.useTrailingStop,
    trailingATR: clampNum(r.trailingATR, current.trailingATR, 0.2, 5.0),
    useBreakEven: typeof r.useBreakEven === 'boolean' ? r.useBreakEven : current.useBreakEven,
    breakEvenTriggerR: clampNum(r.breakEvenTriggerR, current.breakEvenTriggerR, 0.2, 3.0),
    riskPercent: clampNum(r.riskPercent, current.riskPercent, 0.1, 5.0),
    portfolioRiskCapPercent: clampNum(r.portfolioRiskCapPercent, current.portfolioRiskCapPercent, 0.5, 25.0),
    maxDailyLossPercent: clampNum(r.maxDailyLossPercent, current.maxDailyLossPercent, 0.5, 20.0),
    maxTotalPositions: Math.round(clampNum(r.maxTotalPositions, current.maxTotalPositions, 1, 20)),
    maxPositionsPerSymbol: Math.round(clampNum(r.maxPositionsPerSymbol, current.maxPositionsPerSymbol, 1, 15)),
    maxEntriesPerSignal: Math.round(clampNum(r.maxEntriesPerSignal, current.maxEntriesPerSignal, 1, 10)),
    maxSpreadPoints: Math.round(clampNum(r.maxSpreadPoints, current.maxSpreadPoints, 5, 200)),
    cooldownSeconds: Math.round(clampNum(r.cooldownSeconds, current.cooldownSeconds, 0, 600)),
    sessionMode: r.sessionMode === 'LONDON_NY_KILLZONE' ? 'LONDON_NY_KILLZONE' : r.sessionMode === 'ALL_24_5' ? 'ALL_24_5' : current.sessionMode,
    entryMode: r.entryMode === 'CROSSOVER_ONLY' ? 'CROSSOVER_ONLY' : r.entryMode === 'TREND_OR_CROSSOVER' ? 'TREND_OR_CROSSOVER' : current.entryMode,
    useNewsGuard: typeof r.useNewsGuard === 'boolean' ? r.useNewsGuard : current.useNewsGuard,
    cycleLockUntilFlat: typeof r.cycleLockUntilFlat === 'boolean' ? r.cycleLockUntilFlat : current.cycleLockUntilFlat,
    basketCloseMode: r.basketCloseMode === 'PERCENT' ? 'PERCENT' : r.basketCloseMode === 'INSTANT_ALL_GREEN_USD' ? 'INSTANT_ALL_GREEN_USD' : current.basketCloseMode,
    instantAllGreenMinDollars: clampNum(r.instantAllGreenMinDollars, current.instantAllGreenMinDollars, 0.2, 500),
    minAdxTrend: clampNum(r.minAdxTrend, current.minAdxTrend, 0, 50),
    requireHtfTrend: typeof r.requireHtfTrend === 'boolean' ? r.requireHtfTrend : current.requireHtfTrend,
    maxConsecutiveLosses: Math.round(clampNum(r.maxConsecutiveLosses, current.maxConsecutiveLosses, 0, 20)),
    circuitBreakerMinutes: Math.round(clampNum(r.circuitBreakerMinutes, current.circuitBreakerMinutes, 1, 180)),
    commissionPerLotDollars: clampNum(r.commissionPerLotDollars, current.commissionPerLotDollars, 0, 50),
    slippagePoints: Math.round(clampNum(r.slippagePoints, current.slippagePoints, 0, 100)),
    lotSizingMode: r.lotSizingMode === 'RISK_PERCENT' ? 'RISK_PERCENT' : r.lotSizingMode === 'PROFIT_STEP_001' ? 'PROFIT_STEP_001' : current.lotSizingMode,
    baseLotSize: Number(clampNum(r.baseLotSize, current.baseLotSize, 0.01, 2.0).toFixed(2)),
    profitStepDollars: clampNum(r.profitStepDollars, current.profitStepDollars, 1, 5000),
    maxLotSize: Number(clampNum(r.maxLotSize, current.maxLotSize, 0.01, 10.0).toFixed(2)),
    basketProfitPerLotDollars: clampNum(r.basketProfitPerLotDollars, current.basketProfitPerLotDollars, 0, 500),
    useBasketTrailing: typeof r.useBasketTrailing === 'boolean' ? r.useBasketTrailing : current.useBasketTrailing,
    basketTrailKeepPercent: clampNum(r.basketTrailKeepPercent, current.basketTrailKeepPercent, 40, 95),
    maxEmaExtensionATR: clampNum(r.maxEmaExtensionATR, current.maxEmaExtensionATR, 0, 5),
    maxCycleHoldMinutes: Math.round(clampNum(r.maxCycleHoldMinutes, current.maxCycleHoldMinutes, 0, 240)),
    closeOnHtfFlip: typeof r.closeOnHtfFlip === 'boolean' ? r.closeOnHtfFlip : current.closeOnHtfFlip,
    magicNumber: Math.round(clampNum(r.magicNumber, current.magicNumber, 1, 99999999)),
  };
}

export class GoldScalperServerDaemon {
  private deps: GoldDaemonDeps;
  private isRunning = false;
  private params: GoldStrategyParams = { ...DEFAULT_GOLD_STRATEGY_PARAMS };
  private positions: GoldPosition[] = [];
  private closedTrades: ClosedGoldTrade[] = [];
  private logs: GoldDaemonLog[] = [];
  private ticksProcessed = 0;
  private lastTickAt: string | null = null;
  private lastEntryMs = 0;
  private breakerUntilMs = 0;
  private dailyLossTripped = false;
  private paperBalance = 10000;
  private brokerBalance = 10000;
  private brokerEquity = 10000;
  private brokerCurrency = 'USD';
  private brokerEnvironment = '24/7 Server Paper';
  private peakBasketNet = 0;
  private lastIndicator: GoldIndicatorSnapshot | null = null;
  private lastSignalEval: GoldSignalEvaluation | null = null;
  private lastHtf: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  private lastBrokerSyncMs = 0;
  private lastModifySentByTicket = new Map<number, number>();
  private brokerTicketMap = new Map<number, string>(); // local numerical ticket -> broker string tradeId
  private tickLoopTimer: NodeJS.Timeout | null = null;
  private oandaStreamAbort: AbortController | null = null;
  private tickBusy = false;

  constructor(deps: GoldDaemonDeps) {
    this.deps = deps;
    this.addLog('[DAEMON] 24/7 Gold Scalper Server Engine initialized in STANDBY.', 'info');
  }

  public startBackgroundLoops(): void {
    if (process.env.VERCEL || this.tickLoopTimer) return;
    this.tickLoopTimer = setInterval(() => {
      this.runDaemonCycle().catch(() => {});
    }, 1500);
    this.startOandaPriceStreamIfConfigured();
  }

  private addLog(text: string, type: GoldDaemonLog['type']): void {
    const entry: GoldDaemonLog = {
      id: `srv-log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      time: new Date().toLocaleTimeString(),
      text,
      type,
    };
    this.logs.unshift(entry);
    if (this.logs.length > 80) this.logs.length = 80;
  }

  public getActiveBridge(): 'oanda' | 'metaapi' | 'mt5_ea' | 'paper' {
    const env = getBrokerEnv();
    if (env.oandaConfigured) return 'oanda';
    if (env.metaApiConfigured) return 'metaapi';
    if (Date.now() - this.deps.getLastMt5ContactTime() < 35000) return 'mt5_ea';
    return 'paper';
  }

  private startOandaPriceStreamIfConfigured(): void {
    const cfg = getBrokerEnv();
    if (!cfg.oandaConfigured || this.oandaStreamAbort) return;

    const connectStream = async () => {
      const latestCfg = getBrokerEnv();
      if (!latestCfg.oandaConfigured) return;
      const controller = new AbortController();
      this.oandaStreamAbort = controller;
      try {
        const resp = await fetch(
          `${latestCfg.oandaStreamUrl}/v3/accounts/${encodeURIComponent(latestCfg.oandaAccountId)}/pricing/stream?instruments=XAU_USD`,
          {
            headers: { Authorization: `Bearer ${latestCfg.oandaKey}` },
            signal: controller.signal,
          }
        );
        if (!resp.ok || !resp.body) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const msg = JSON.parse(trimmed);
              if (msg.type === 'PRICE' && Array.isArray(msg.bids) && Array.isArray(msg.asks)) {
                const bid = Number(msg.bids[0]?.price);
                const ask = Number(msg.asks[0]?.price);
                if (bid > 0 && ask >= bid && this.deps.onLiveGoldTick) {
                  this.deps.onLiveGoldTick(bid, ask);
                }
              }
            } catch {
              // ignore malformed stream line
            }
          }
        }
      } catch {
        // reconnect quietly
      } finally {
        this.oandaStreamAbort = null;
        if (!process.env.VERCEL && getBrokerEnv().oandaConfigured) {
          setTimeout(connectStream, 4000);
        }
      }
    };

    connectStream().catch(() => {});
  }

  private getConsecutiveLosses(): number {
    let streak = 0;
    for (const t of this.closedTrades) {
      if (t.profit < 0) streak += 1;
      else break;
    }
    return streak;
  }

  private getDailyRealizedPnl(): number {
    return Number(this.closedTrades.reduce((s, t) => s + t.profit, 0).toFixed(2));
  }

  private async syncLiveBrokerAccountAndTrades(bridge: 'oanda' | 'metaapi'): Promise<void> {
    const cfg = getBrokerEnv();
    const now = Date.now();
    if (now - this.lastBrokerSyncMs < 2000) return;
    this.lastBrokerSyncMs = now;

    if (bridge === 'oanda' && cfg.oandaConfigured) {
      try {
        const [sumRes, tradesRes] = await Promise.all([
          fetch(`${cfg.oandaBaseUrl}/v3/accounts/${encodeURIComponent(cfg.oandaAccountId)}/summary`, {
            headers: { Authorization: `Bearer ${cfg.oandaKey}` },
            signal: AbortSignal.timeout(4500),
          }),
          fetch(`${cfg.oandaBaseUrl}/v3/accounts/${encodeURIComponent(cfg.oandaAccountId)}/openTrades`, {
            headers: { Authorization: `Bearer ${cfg.oandaKey}` },
            signal: AbortSignal.timeout(4500),
          }),
        ]);
        if (sumRes.ok) {
          const s: any = await sumRes.json();
          const acct = s?.account;
          if (acct) {
            this.brokerBalance = Number(acct.balance) || this.brokerBalance;
            this.brokerEquity = Number(acct.NAV || acct.balance) || this.brokerBalance;
            this.brokerCurrency = String(acct.currency || 'USD');
            this.brokerEnvironment = cfg.oandaEnv === 'live' ? 'OANDA Live' : 'OANDA Practice';
          }
        }
        if (tradesRes.ok) {
          const tJson: any = await tradesRes.json();
          const list: any[] = Array.isArray(tJson?.trades) ? tJson.trades : [];
          const xauTrades = list.filter((t) => String(t.instrument || '').includes('XAU'));
          const mapped: GoldPosition[] = xauTrades.map((t) => {
            const units = Number(t.currentUnits) || 0;
            const numId = Number(String(t.id).replace(/\D/g, '').slice(-7)) || Math.floor(Math.random() * 900000);
            this.brokerTicketMap.set(numId, String(t.id));
            const existing = this.positions.find((p) => p.ticket === numId);
            const openP = Number(t.price) || 0;
            return {
              ticket: numId,
              symbol: 'XAUUSD',
              type: units >= 0 ? 'BUY' : 'SELL',
              volume: Number((Math.abs(units) / 100).toFixed(2)) || 0.01,
              openPrice: openP,
              currentPrice: existing?.currentPrice || openP,
              sl: t.stopLossOrder?.price ? Number(t.stopLossOrder.price) : existing?.sl || 0,
              tp: t.takeProfitOrder?.price ? Number(t.takeProfitOrder.price) : existing?.tp || 0,
              trailingSl: existing?.trailingSl || (t.stopLossOrder?.price ? Number(t.stopLossOrder.price) : 0),
              profit: Number(t.unrealizedPL) || 0,
              openTime: t.openTime ? new Date(t.openTime).toLocaleTimeString() : new Date().toLocaleTimeString(),
              openedAtMs: t.openTime ? Date.parse(t.openTime) || Date.now() : Date.now(),
              breakEvenMoved: existing?.breakEvenMoved || false,
            };
          });
          this.positions = mapped;
        }
      } catch {
        // transient network hiccup
      }
      return;
    }

    if (bridge === 'metaapi' && cfg.metaApiConfigured) {
      try {
        const [infoRes, posRes] = await Promise.all([
          fetch(`${cfg.metaApiBaseUrl}/users/current/accounts/${encodeURIComponent(cfg.metaApiAccountId)}/account-information`, {
            headers: { 'auth-token': cfg.metaApiToken },
            signal: AbortSignal.timeout(4500),
          }),
          fetch(`${cfg.metaApiBaseUrl}/users/current/accounts/${encodeURIComponent(cfg.metaApiAccountId)}/positions`, {
            headers: { 'auth-token': cfg.metaApiToken },
            signal: AbortSignal.timeout(4500),
          }),
        ]);
        if (infoRes.ok) {
          const info: any = await infoRes.json();
          this.brokerBalance = Number(info.balance) || this.brokerBalance;
          this.brokerEquity = Number(info.equity || info.balance) || this.brokerBalance;
          this.brokerCurrency = String(info.currency || 'USD');
          this.brokerEnvironment = String(info.broker || 'MetaApi Cloud MT5');
        }
        if (posRes.ok) {
          const list: any = await posRes.json();
          const arr: any[] = Array.isArray(list) ? list : [];
          const xauPos = arr.filter((p) => String(p.symbol || '').toUpperCase().includes('XAU'));
          const mapped: GoldPosition[] = xauPos.map((p) => {
            const numId = Number(String(p.id).replace(/\D/g, '').slice(-7)) || Math.floor(Math.random() * 900000);
            this.brokerTicketMap.set(numId, String(p.id));
            const existing = this.positions.find((ep) => ep.ticket === numId);
            return {
              ticket: numId,
              symbol: String(p.symbol || 'XAUUSD'),
              type: String(p.type || '').includes('BUY') ? 'BUY' : 'SELL',
              volume: Number(p.volume) || 0.01,
              openPrice: Number(p.openPrice) || 0,
              currentPrice: Number(p.currentPrice || p.openPrice) || 0,
              sl: p.stopLoss ? Number(p.stopLoss) : existing?.sl || 0,
              tp: p.takeProfit ? Number(p.takeProfit) : existing?.tp || 0,
              trailingSl: existing?.trailingSl || (p.stopLoss ? Number(p.stopLoss) : 0),
              profit: Number(p.profit) || 0,
              openTime: p.time ? new Date(p.time).toLocaleTimeString() : new Date().toLocaleTimeString(),
              openedAtMs: p.time ? Date.parse(p.time) || Date.now() : Date.now(),
              breakEvenMoved: existing?.breakEvenMoved || false,
            };
          });
          this.positions = mapped;
        }
      } catch {
        // transient hiccup
      }
    }
  }

  public async executeOrder(input: {
    type: 'BUY' | 'SELL';
    lots: number;
    sl: number;
    tp: number;
    reason?: string;
  }): Promise<{ success: boolean; position?: GoldPosition; bridge: string; error?: string }> {
    const bridge = this.getActiveBridge();
    const quote = await this.deps.getLiveGoldQuote();
    const bid = quote?.bid || quote?.price || 3620;
    const ask = quote?.ask || quote?.price || 3620.2;
    const fillEstimate = roundGoldPrice(input.type === 'BUY' ? ask : bid, 3);
    const cfg = getBrokerEnv();

    if (bridge === 'oanda' && cfg.oandaConfigured) {
      try {
        const units = Math.max(1, Math.round(input.lots * 100)) * (input.type === 'BUY' ? 1 : -1);
        const body = {
          order: {
            instrument: 'XAU_USD',
            units: String(units),
            type: 'MARKET',
            timeInForce: 'FOK',
            positionFill: 'DEFAULT',
            ...(input.sl > 0 ? { stopLossOnFill: { price: input.sl.toFixed(2) } } : {}),
            ...(input.tp > 0 ? { takeProfitOnFill: { price: input.tp.toFixed(2) } } : {}),
          },
        };
        const resp = await fetch(`${cfg.oandaBaseUrl}/v3/accounts/${encodeURIComponent(cfg.oandaAccountId)}/orders`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${cfg.oandaKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(6500),
        });
        const json: any = await resp.json();
        if (!resp.ok || json.orderCancelTransaction) {
          const errMsg = json?.errorMessage || json?.orderCancelTransaction?.reason || 'OANDA rejected order';
          this.addLog(`[OANDA REJECTED] ${errMsg}`, 'alert');
          return { success: false, bridge, error: errMsg };
        }
        const fill = json.orderFillTransaction;
        const brokerId = String(fill?.tradeOpened?.tradeID || fill?.id || Date.now());
        const numTicket = Number(brokerId.replace(/\D/g, '').slice(-7)) || (940000 + (Date.now() % 80000));
        this.brokerTicketMap.set(numTicket, brokerId);
        const pos: GoldPosition = {
          ticket: numTicket,
          symbol: 'XAUUSD',
          type: input.type,
          volume: input.lots,
          openPrice: Number(fill?.price) || fillEstimate,
          currentPrice: Number(fill?.price) || fillEstimate,
          sl: input.sl,
          tp: input.tp,
          trailingSl: input.sl,
          profit: 0,
          openTime: new Date().toLocaleTimeString(),
          openedAtMs: Date.now(),
          breakEvenMoved: false,
        };
        this.positions.unshift(pos);
        this.lastEntryMs = Date.now();
        this.addLog(`[OANDA LIVE] ${input.type} ${input.lots.toFixed(2)} XAU_USD @ $${pos.openPrice.toFixed(3)} (#${brokerId})`, 'trade');
        return { success: true, position: pos, bridge };
      } catch {
        return { success: false, bridge, error: 'OANDA gateway timeout' };
      }
    }

    if (bridge === 'metaapi' && cfg.metaApiConfigured) {
      try {
        const resp = await fetch(
          `${cfg.metaApiBaseUrl}/users/current/accounts/${encodeURIComponent(cfg.metaApiAccountId)}/trade`,
          {
            method: 'POST',
            headers: { 'auth-token': cfg.metaApiToken, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              actionType: input.type === 'BUY' ? 'ORDER_TYPE_BUY' : 'ORDER_TYPE_SELL',
              symbol: this.params.goldSymbol || 'XAUUSD',
              volume: input.lots,
              ...(input.sl > 0 ? { stopLoss: input.sl } : {}),
              ...(input.tp > 0 ? { takeProfit: input.tp } : {}),
            }),
            signal: AbortSignal.timeout(6500),
          }
        );
        const json: any = await resp.json();
        if (!resp.ok) {
          const errMsg = json?.message || 'MetaApi rejected order';
          this.addLog(`[METAAPI REJECTED] ${errMsg}`, 'alert');
          return { success: false, bridge, error: errMsg };
        }
        const brokerId = String(json.positionId || json.orderId || Date.now());
        const numTicket = Number(brokerId.replace(/\D/g, '').slice(-7)) || (940000 + (Date.now() % 80000));
        this.brokerTicketMap.set(numTicket, brokerId);
        const pos: GoldPosition = {
          ticket: numTicket,
          symbol: this.params.goldSymbol || 'XAUUSD',
          type: input.type,
          volume: input.lots,
          openPrice: fillEstimate,
          currentPrice: fillEstimate,
          sl: input.sl,
          tp: input.tp,
          trailingSl: input.sl,
          profit: 0,
          openTime: new Date().toLocaleTimeString(),
          openedAtMs: Date.now(),
          breakEvenMoved: false,
        };
        this.positions.unshift(pos);
        this.lastEntryMs = Date.now();
        this.addLog(`[METAAPI MT5] ${input.type} ${input.lots.toFixed(2)} XAUUSD @ $${fillEstimate.toFixed(3)} (#${brokerId})`, 'trade');
        return { success: true, position: pos, bridge };
      } catch {
        return { success: false, bridge, error: 'MetaApi execution timeout' };
      }
    }

    const ticket = 940000 + Math.floor(Math.random() * 50000) + (Date.now() % 10000);
    if (bridge === 'mt5_ea') {
      this.deps.enqueueMt5Order({
        id: `DAEMON_${Date.now()}_${ticket}`,
        action: input.type,
        symbol: (this.params.goldSymbol || 'XAUUSD').replace('/', ''),
        volume: input.lots,
        sl: input.sl,
        tp: input.tp,
        magic: this.params.magicNumber,
        ticket,
        timestamp: Date.now(),
      });
      this.lastEntryMs = Date.now();
      this.addLog(`[MT5 QUEUED] ${input.type} ${input.lots.toFixed(2)} lots dispatched to Desktop MT5 EA`, 'trade');
      return { success: true, bridge };
    }

    // 24/7 Server Paper Mode (realistic slippage offset included on entry fill)
    const slipDollars = Math.max(0, (this.params.slippagePoints || 0) * 0.01 * 0.5);
    const slippedFill = roundGoldPrice(input.type === 'BUY' ? fillEstimate + slipDollars : fillEstimate - slipDollars, 3);
    const pos: GoldPosition = {
      ticket,
      symbol: this.params.goldSymbol || 'XAUUSD',
      type: input.type,
      volume: input.lots,
      openPrice: slippedFill,
      currentPrice: slippedFill,
      sl: input.sl,
      tp: input.tp,
      trailingSl: input.sl,
      profit: 0,
      openTime: new Date().toLocaleTimeString(),
      openedAtMs: Date.now(),
      breakEvenMoved: false,
    };
    this.positions.unshift(pos);
    this.lastEntryMs = Date.now();
    this.addLog(
      `[24/7 SERVER] ${input.type} ${input.lots.toFixed(2)} XAUUSD @ $${slippedFill.toFixed(3)} | SL $${input.sl.toFixed(3)} · TP $${input.tp.toFixed(3)}${input.reason ? ` — ${input.reason}` : ''}`,
      'trade'
    );
    return { success: true, position: pos, bridge: 'paper' };
  }

  private async modifyRemoteSl(pos: GoldPosition, nextSl: number): Promise<void> {
    const bridge = this.getActiveBridge();
    if (bridge === 'paper' || bridge === 'mt5_ea') return;
    const now = Date.now();
    const lastSent = this.lastModifySentByTicket.get(pos.ticket) || 0;
    if (now - lastSent < 4000) return;
    this.lastModifySentByTicket.set(pos.ticket, now);

    const brokerId = this.brokerTicketMap.get(pos.ticket) || String(pos.ticket);
    const cfg = getBrokerEnv();
    if (bridge === 'oanda' && cfg.oandaConfigured) {
      await fetch(`${cfg.oandaBaseUrl}/v3/accounts/${encodeURIComponent(cfg.oandaAccountId)}/trades/${encodeURIComponent(brokerId)}/orders`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${cfg.oandaKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ stopLoss: { price: nextSl.toFixed(2), timeInForce: 'GTC' } }),
        signal: AbortSignal.timeout(4500),
      }).catch(() => {});
    } else if (bridge === 'metaapi' && cfg.metaApiConfigured) {
      await fetch(`${cfg.metaApiBaseUrl}/users/current/accounts/${encodeURIComponent(cfg.metaApiAccountId)}/trade`, {
        method: 'POST',
        headers: { 'auth-token': cfg.metaApiToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actionType: 'POSITION_MODIFY',
          positionId: brokerId,
          stopLoss: nextSl,
          ...(pos.tp > 0 ? { takeProfit: pos.tp } : {}),
        }),
        signal: AbortSignal.timeout(4500),
      }).catch(() => {});
    }
  }

  public async closePositions(targetTicket: number | 'ALL', reason = 'MANUAL_CLOSE'): Promise<{ closedCount: number; netPnl: number }> {
    const bridge = this.getActiveBridge();
    const cfg = getBrokerEnv();
    const targets = targetTicket === 'ALL' ? [...this.positions] : this.positions.filter((p) => p.ticket === targetTicket);

    if (bridge === 'oanda' && cfg.oandaConfigured) {
      let closedCount = 0;
      let netPnl = 0;
      for (const pos of targets) {
        const brokerId = this.brokerTicketMap.get(pos.ticket) || String(pos.ticket);
        try {
          const resp = await fetch(`${cfg.oandaBaseUrl}/v3/accounts/${encodeURIComponent(cfg.oandaAccountId)}/trades/${encodeURIComponent(brokerId)}/close`, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${cfg.oandaKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ units: 'ALL' }),
            signal: AbortSignal.timeout(5000),
          });
          if (resp.ok) {
            const j: any = await resp.json();
            const pl = Number(j?.orderFillTransaction?.pl) || pos.profit;
            const closePrice = Number(j?.orderFillTransaction?.price) || pos.currentPrice;
            closedCount++;
            netPnl += pl;
            this.recordClosedTrade(pos, pl, closePrice, reason.includes('BASKET') ? 'BASKET_CLOSE' : 'MANUAL_CLOSE', 'OANDA');
          }
        } catch {}
      }
      if (targetTicket === 'ALL') this.positions = [];
      else this.positions = this.positions.filter((p) => p.ticket !== targetTicket);
      return { closedCount, netPnl: Number(netPnl.toFixed(2)) };
    }

    if (bridge === 'metaapi' && cfg.metaApiConfigured) {
      let closedCount = 0;
      for (const pos of targets) {
        const brokerId = this.brokerTicketMap.get(pos.ticket) || String(pos.ticket);
        try {
          const resp = await fetch(`${cfg.metaApiBaseUrl}/users/current/accounts/${encodeURIComponent(cfg.metaApiAccountId)}/trade`, {
            method: 'POST',
            headers: { 'auth-token': cfg.metaApiToken, 'Content-Type': 'application/json' },
            body: JSON.stringify({ actionType: 'POSITION_CLOSE_ID', positionId: brokerId }),
            signal: AbortSignal.timeout(5000),
          });
          if (resp.ok) {
            closedCount++;
            this.recordClosedTrade(pos, pos.profit, pos.currentPrice, reason.includes('BASKET') ? 'BASKET_CLOSE' : 'MANUAL_CLOSE', 'MetaApi');
          }
        } catch {}
      }
      if (targetTicket === 'ALL') this.positions = [];
      else this.positions = this.positions.filter((p) => p.ticket !== targetTicket);
      return { closedCount, netPnl: Number(targets.reduce((s, p) => s + p.profit, 0).toFixed(2)) };
    }

    if (bridge === 'mt5_ea') {
      this.deps.enqueueMt5Order({
        id: `DAEMON_CLS_${Date.now()}`,
        action: targetTicket === 'ALL' ? 'CLOSE_ALL' : 'CLOSE',
        symbol: (this.params.goldSymbol || 'XAUUSD').replace('/', ''),
        volume: 0,
        sl: 0,
        tp: 0,
        magic: this.params.magicNumber,
        ...(typeof targetTicket === 'number' ? { ticket: targetTicket } : {}),
        timestamp: Date.now(),
      });
      this.addLog(`[MT5 CLOSE] Sent ${targetTicket === 'ALL' ? 'CLOSE_ALL' : `CLOSE #${targetTicket}`} to Desktop MT5 EA.`, 'info');
      return { closedCount: targets.length, netPnl: 0 };
    }

    // Server Paper close with commission deduction
    let netPnl = 0;
    const exitReason = reason.toLowerCase().includes('basket') || reason.toLowerCase().includes('green') || reason.toLowerCase().includes('trail') ? 'BASKET_CLOSE' : 'MANUAL_CLOSE';
    for (const pos of targets) {
      const commission = Number((pos.volume * (this.params.commissionPerLotDollars || 0)).toFixed(2));
      const net = Number((pos.profit - commission).toFixed(2));
      netPnl += net;
      this.recordClosedTrade(pos, net, pos.currentPrice, exitReason, '24/7 Server');
    }
    this.paperBalance = Number((this.paperBalance + netPnl).toFixed(2));
    if (targetTicket === 'ALL') this.positions = [];
    else this.positions = this.positions.filter((p) => p.ticket !== targetTicket);
    if (this.positions.length === 0) this.peakBasketNet = 0;

    if (targets.length > 0) {
      this.addLog(
        `[BASKET CLOSE] ${reason} -> Realized ${netPnl >= 0 ? `+$${netPnl.toFixed(2)}` : `-$${Math.abs(netPnl).toFixed(2)}`} net across ${targets.length} trade(s).`,
        netPnl >= 0 ? 'profit' : 'alert'
      );
    }
    return { closedCount: targets.length, netPnl: Number(netPnl.toFixed(2)) };
  }

  private recordClosedTrade(
    pos: GoldPosition,
    netProfit: number,
    closePrice: number,
    exitReason: ClosedGoldTrade['exitReason'],
    brokerLabel: string
  ): void {
    const entry: ClosedGoldTrade = {
      id: `srv-gold-${pos.ticket}-${Date.now()}`,
      ticket: pos.ticket,
      symbol: pos.symbol,
      type: pos.type,
      volume: pos.volume,
      openPrice: pos.openPrice,
      closePrice,
      sl: pos.sl,
      tp: pos.tp,
      profit: Number(netProfit.toFixed(2)),
      exitReason,
      openTime: pos.openTime,
      closeTime: new Date().toLocaleTimeString(),
    };
    this.closedTrades.unshift(entry);
    if (this.closedTrades.length > 150) this.closedTrades.length = 150;
    this.deps.onClosedTrade?.(entry, brokerLabel);
  }

  public async runDaemonCycle(): Promise<void> {
    if (this.tickBusy) return;
    this.tickBusy = true;
    try {
      const bridge = this.getActiveBridge();
      if (bridge === 'oanda' || bridge === 'metaapi') {
        await this.syncLiveBrokerAccountAndTrades(bridge);
      } else if (bridge === 'mt5_ea') {
        this.positions = this.deps.getRealMt5Positions().map((p) => ({
          ...p,
          openedAtMs: Date.now(),
        }));
      }

      if (!this.isRunning) return;

      this.ticksProcessed++;
      this.lastTickAt = new Date().toISOString();

      if (!this.deps.isGoldMarketOpen()) return;

      const quote = await this.deps.getLiveGoldQuote();
      if (!quote || !(quote.price > 0)) return;
      const bid = quote.bid || quote.price;
      const ask = quote.ask || quote.price;
      const spreadPts = Math.max(1, Math.round((ask - bid) * 100));

      const [m1Raw, m5Raw] = await Promise.all([
        this.deps.getGoldOhlcvBars('1m'),
        this.deps.getGoldOhlcvBars('5m'),
      ]);

      const m1Bars = [...m1Raw];
      if (m1Bars.length > 0) {
        const last = m1Bars[m1Bars.length - 1];
        m1Bars[m1Bars.length - 1] = {
          ...last,
          close: quote.price,
          high: Math.max(last.high, quote.price),
          low: Math.min(last.low, quote.price),
        };
      }
      const m5Bars = [...m5Raw];
      if (m5Bars.length > 0) {
        const last = m5Bars[m5Bars.length - 1];
        m5Bars[m5Bars.length - 1] = {
          ...last,
          close: quote.price,
          high: Math.max(last.high, quote.price),
          low: Math.min(last.low, quote.price),
        };
      }

      const ind = computeGoldIndicators(m1Bars, this.params, quote.price);
      const htf = computeHtfTrendAlignment(m5Bars, this.params.fastEMA, this.params.slowEMA);
      this.lastIndicator = ind;
      this.lastHtf = htf;

      // 1. Update open positions & apply Break-Even / Trailing SL
      if (this.positions.length > 0 && bridge !== 'mt5_ea') {
        const nextPositions: GoldPosition[] = [];
        for (const pos of this.positions) {
          const tickRes = evaluateGoldPositionTick(pos, bid, ask, ind.atrNow, this.params, 3);
          if (bridge === 'paper' && tickRes.closed) {
            const comm = Number((pos.volume * (this.params.commissionPerLotDollars || 0)).toFixed(2));
            const net = Number((tickRes.closed.profit - comm).toFixed(2));
            this.paperBalance = Number((this.paperBalance + net).toFixed(2));
            this.recordClosedTrade(pos, net, tickRes.closed.closePrice, tickRes.closed.exitReason, '24/7 Server');
            this.addLog(
              `[${tickRes.closed.exitReason}] #${pos.ticket} closed @ $${tickRes.closed.closePrice.toFixed(3)} (${net >= 0 ? `+$${net.toFixed(2)}` : `-$${Math.abs(net).toFixed(2)}`} net)`,
              net >= 0 ? 'profit' : 'alert'
            );
            continue;
          }
          // Push upgraded SL/Trailing SL to live OANDA / MetaApi broker if it moved meaningfully
          if ((bridge === 'oanda' || bridge === 'metaapi') && pos.sl !== tickRes.updatedPosition.trailingSl) {
            const effectiveNextSl =
              pos.type === 'BUY'
                ? Math.max(tickRes.updatedPosition.sl, tickRes.updatedPosition.trailingSl)
                : Math.min(tickRes.updatedPosition.sl || 999999, tickRes.updatedPosition.trailingSl || 999999);
            if (effectiveNextSl > 0 && Math.abs(effectiveNextSl - pos.sl) >= 0.25) {
              this.modifyRemoteSl(pos, effectiveNextSl).catch(() => {});
            }
          }
          nextPositions.push(tickRes.updatedPosition);
        }
        this.positions = nextPositions;
      }

      if (this.positions.length === 0) {
        this.peakBasketNet = 0;
      }

      // 2. Evaluate Cycle Basket Profit Target & Escapes
      const liveEquity =
        bridge === 'oanda' || bridge === 'metaapi'
          ? this.brokerEquity
          : this.paperBalance + this.positions.reduce((s, p) => s + p.profit, 0);

      if (this.positions.length > 0) {
        const earliestOpen = this.positions.reduce(
          (min, p) => Math.min(min, typeof p.openedAtMs === 'number' ? p.openedAtMs : Date.now()),
          Date.now()
        );
        const ageMin = Math.max(0, (Date.now() - earliestOpen) / 60000);
        const basketEval = evaluateBasketClose(this.positions, liveEquity, this.params, {
          peakNetProfit: this.peakBasketNet,
          cycleAgeMinutes: ageMin,
          htfAlignment: htf,
        });
        this.peakBasketNet = basketEval.peakNetProfit;
        if (basketEval.shouldClose) {
          await this.closePositions('ALL', basketEval.reason);
          return;
        }
      }

      // 3. Evaluate New Signal Entry
      const openRisk = calculateOpenGoldRiskDollars(this.positions);
      const secSinceEntry =
        this.lastEntryMs > 0 ? (Date.now() - this.lastEntryMs) / 1000 : this.params.cooldownSeconds + 1;
      const news = this.deps.isHighNewsPause();
      const consecutiveLosses = this.getConsecutiveLosses();
      if (
        this.params.maxConsecutiveLosses > 0 &&
        consecutiveLosses >= this.params.maxConsecutiveLosses &&
        this.breakerUntilMs === 0
      ) {
        this.breakerUntilMs = Date.now() + this.params.circuitBreakerMinutes * 60 * 1000;
      } else if (consecutiveLosses < this.params.maxConsecutiveLosses) {
        this.breakerUntilMs = 0;
      }
      const breakerRem = this.breakerUntilMs > Date.now() ? Math.ceil((this.breakerUntilMs - Date.now()) / 1000) : 0;

      const evalRes = evaluateGoldEntrySignal({
        indicators: ind,
        params: this.params,
        isMarketOpen: true,
        spreadPoints: spreadPts,
        secondsSinceLastEntry: secSinceEntry,
        openPositionsCount: this.positions.length,
        openRiskDollars: openRisk,
        accountEquity: liveEquity,
        dailyNetPnl: Number((this.getDailyRealizedPnl() + this.positions.reduce((s, p) => s + p.profit, 0)).toFixed(2)),
        utcHour: new Date().getUTCHours(),
        isNewsBlocked: news.paused,
        newsTitle: news.title,
        htfAlignment: htf,
        consecutiveLosses,
        circuitBreakerRemainingSec: breakerRem,
      });
      this.lastSignalEval = evalRes;

      if (evalRes.blockedBy === 'DAILY_LOSS_CAP') {
        this.isRunning = false;
        this.dailyLossTripped = true;
        this.addLog(`[PROP GUARD] ${evalRes.reason} Server Bot paused automatically.`, 'alert');
        return;
      }

      if (evalRes.signal !== 'NONE') {
        const levels = buildGoldOrderLevels({
          type: evalRes.signal,
          bid,
          ask,
          atr: ind.atrNow,
          stopLossATR: this.params.stopLossATR,
          takeProfitATR: this.params.takeProfitATR,
          decimals: 3,
        });
        const slots = Math.max(0, Math.min(this.params.maxEntriesPerSignal, this.params.maxPositionsPerSymbol - this.positions.length));
        let runningRisk = openRisk;
        for (let i = 0; i < slots; i++) {
          const sizing = calculateGoldLotSize({
            equity: liveEquity,
            riskPercent: this.params.riskPercent,
            portfolioRiskCapPercent: this.params.portfolioRiskCapPercent,
            openRiskDollars: runningRisk,
            stopDistDollars: levels.stopDist,
            lotSizingMode: this.params.lotSizingMode,
            baseLotSize: this.params.baseLotSize,
            profitStepDollars: this.params.profitStepDollars,
            realizedProfitDollars: Math.max(0, this.getDailyRealizedPnl()),
            maxLot: this.params.maxLotSize,
          });
          if (sizing.lot <= 0) break;
          const res = await this.executeOrder({
            type: evalRes.signal,
            lots: sizing.lot,
            sl: levels.sl,
            tp: levels.tp,
            reason: evalRes.reason,
          });
          if (!res.success) break;
          runningRisk += sizing.tradeRiskDollars;
        }
      }
    } finally {
      this.tickBusy = false;
    }
  }

  public configure(input: {
    action?: 'START' | 'STOP' | 'CLOSE_ALL' | 'RESET_BREAKER';
    params?: unknown;
  }): ReturnType<GoldScalperServerDaemon['getStatusSnapshot']> {
    if (input.params) {
      this.params = sanitizeGoldStrategyParams(input.params, this.params);
    }
    if (input.action === 'START') {
      if (!this.dailyLossTripped) {
        this.isRunning = true;
        this.addLog(`[SERVER DAEMON] Armed 24/7 autonomous engine (${this.getActiveBridge().toUpperCase()} bridge).`, 'trade');
        this.runDaemonCycle().catch(() => {});
      }
    } else if (input.action === 'STOP') {
      this.isRunning = false;
      this.addLog('[SERVER DAEMON] Paused 24/7 autonomous execution.', 'alert');
    } else if (input.action === 'CLOSE_ALL') {
      this.isRunning = false;
      this.closePositions('ALL', 'EMERGENCY_CLOSE_ALL').catch(() => {});
    } else if (input.action === 'RESET_BREAKER') {
      this.dailyLossTripped = false;
      this.breakerUntilMs = 0;
      this.addLog('[PROP GUARD] Circuit breaker reset cleanly.', 'info');
    }
    return this.getStatusSnapshot();
  }

  public getStatusSnapshot() {
    const bridge = this.getActiveBridge();
    const floating = Number(this.positions.reduce((s, p) => s + p.profit, 0).toFixed(2));
    const balance = bridge === 'oanda' || bridge === 'metaapi' ? this.brokerBalance : this.paperBalance;
    const equity = bridge === 'oanda' || bridge === 'metaapi' ? this.brokerEquity : Number((this.paperBalance + floating).toFixed(2));
    const env = getBrokerEnv();
    return {
      success: true,
      isRunning: this.isRunning,
      activeBridge: bridge,
      oandaConfigured: env.oandaConfigured,
      oandaEnv: env.oandaEnv,
      metaApiConfigured: env.metaApiConfigured,
      mt5DesktopActive: Date.now() - this.deps.getLastMt5ContactTime() < 35000,
      brokerEnvironment: bridge === 'oanda' || bridge === 'metaapi' ? this.brokerEnvironment : bridge === 'mt5_ea' ? 'Desktop MT5 EA' : '24/7 Server Paper',
      currency: this.brokerCurrency,
      balance,
      equity,
      floatingPnl: floating,
      dailyLossTripped: this.dailyLossTripped,
      ticksProcessed: this.ticksProcessed,
      lastTickAt: this.lastTickAt,
      params: this.params,
      positions: this.positions,
      closedTrades: this.closedTrades.slice(0, 60),
      logs: this.logs.slice(0, 40),
      htfAlignment: this.lastHtf,
      indicators: this.lastIndicator,
      signalStatus: this.lastSignalEval,
    };
  }
}
