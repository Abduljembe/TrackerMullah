/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * MT5 Terminal Backend Router (/api/mt5/*)
 * Bridges Browser <-> Backend <-> MT5 Python / EA WebRequest / MetaApi
 * Enforces rule-based execution, fixed risk limits, daily loss cap, kill switch,
 * audit logging, and server-side Gemini AI commentary (read-only, never triggers trades).
 */

import { Router } from 'express';
import type { GoogleGenAI } from '@google/genai';
import { requireApiAuth, type AuthenticatedRequest } from '../middleware/security.ts';
import type { BrokerQueuedOrder, Mt5LivePositionSnapshot } from './brokerRoutes.ts';
import {
  DEFAULT_GOLD_STRATEGY_PARAMS,
  computeGoldIndicators,
  evaluateGoldEntrySignal,
  roundGoldPrice,
  type GoldIndicatorSnapshot,
  type GoldOhlcBar,
  type GoldSignalEvaluation,
  type GoldStrategyParams,
} from '../../src/utils/goldScalperEngine.ts';
import { getMt5BridgeFile } from '../services/mt5BridgeTemplates.ts';
import {
  executeMetaApiTrade,
  fetchMetaApiSnapshot,
  isMetaApiConfigured,
  testMetaApiConnection,
} from '../services/metaApiClient.ts';

export type Mt5BridgeSource = 'python_mt5' | 'mt5_ea' | 'metaapi' | 'standby';

export interface Mt5AuditLogEntry {
  id: string;
  timestamp: string;
  category: 'CANDLES' | 'SIGNAL' | 'ORDER' | 'RISK' | 'KILL_SWITCH' | 'AI_COMMENTARY' | 'BRIDGE';
  summary: string;
  symbol?: string;
  action?: string;
  blockedBy?: string | null;
  details?: string;
}

export interface Mt5AiCommentary {
  generatedAt: string;
  model: string;
  symbol: string;
  timeframe: string;
  trend: string;
  keyLevels: {
    support: string[];
    resistance: string[];
  };
  riskNotes: string[];
  summary: string;
  disclaimer: string;
}

export interface Mt5RiskConfig {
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

export interface Mt5AccountSnapshot {
  login: string;
  server: string;
  currency: string;
  balance: number;
  equity: number;
  dailyRealizedPnl: number;
  tradeMode: 'DEMO' | 'LIVE' | 'UNKNOWN';
  bid: number;
  ask: number;
  spreadPoints: number;
  lastHeartbeatAt: number;
  lastCandleSyncAt: number;
  bridgeSource: Mt5BridgeSource;
}

export interface Mt5TerminalRouterDeps {
  getAiClient: () => GoogleGenAI | null;
  getLiveGoldQuote: () => Promise<{ bid: number; ask: number; price: number; isFallback: boolean } | null>;
  getGoldOhlcvBars: (timeframe: '1m' | '5m') => Promise<GoldOhlcBar[]>;
  isGoldMarketOpen: () => boolean;
  getLastMt5ContactTime: () => number;
  setLastMt5ContactTime: (ts: number) => void;
  getRealMt5Positions: () => Mt5LivePositionSnapshot[];
  setRealMt5Positions: (next: Mt5LivePositionSnapshot[]) => void;
  getQueuedOrders: () => BrokerQueuedOrder[];
  enqueueMt5Order: (order: BrokerQueuedOrder) => void;
  shiftQueuedOrder: () => BrokerQueuedOrder | null;
  clearQueuedOrders: () => void;
  setAccountMeta: (meta: { login?: string; server?: string }) => void;
}

const VALID_TIMEFRAMES = new Set(['M1', 'M5', 'M15', 'M30', 'H1']);
const MAX_AUDIT_ENTRIES = 250;
const MAX_STORED_CANDLES = 300;

function sanitizeSymbol(raw: unknown, fallback = 'XAUUSD'): string {
  const s = typeof raw === 'string' ? raw.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 16) : '';
  return s || fallback;
}

function clampFinite(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function resolveRequestOrigin(req: AuthenticatedRequest): string {
  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl && envUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  const protoHeader = typeof req.headers['x-forwarded-proto'] === 'string' ? req.headers['x-forwarded-proto'].split(',')[0].trim() : '';
  const proto = protoHeader === 'https' || protoHeader === 'http' ? protoHeader : req.protocol || 'https';
  const hostHeader = typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'].split(',')[0].trim() : '';
  const host = (hostHeader || req.get('host') || 'localhost:3000').replace(/[^a-zA-Z0-9.:-]/g, '');
  return `${proto}://${host}`;
}

export function createMt5TerminalRouter(deps: Mt5TerminalRouterDeps): Router {
  const router = Router();

  const riskConfig: Mt5RiskConfig = {
    symbol: 'XAUUSD',
    timeframe: 'M5',
    riskPercent: 0.5,
    dailyLossLimitPercent: 3.0,
    defaultLotSize: 0.01,
    maxOpenPositions: 2,
    maxSpreadPoints: 45,
    minAdxTrend: 18,
    requireHtfTrend: false,
    killSwitchActive: false,
    killSwitchReason: null,
    autoQueueOnSignal: false,
    magicNumber: 445566,
  };

  const account: Mt5AccountSnapshot = {
    login: '',
    server: '',
    currency: 'USD',
    balance: 10000,
    equity: 10000,
    dailyRealizedPnl: 0,
    tradeMode: 'UNKNOWN',
    bid: 0,
    ask: 0,
    spreadPoints: 0,
    lastHeartbeatAt: 0,
    lastCandleSyncAt: 0,
    bridgeSource: 'standby',
  };

  let storedCandles: GoldOhlcBar[] = [];
  let candleSource: 'MT5_BRIDGE' | 'SERVER_FEED' | 'NONE' = 'NONE';
  let lastSignal: GoldSignalEvaluation = {
    signal: 'NONE',
    blockedBy: null,
    reason: 'Waiting for candle data to evaluate setup.',
  };
  let lastIndicators: GoldIndicatorSnapshot | null = null;
  let lastAiCommentary: Mt5AiCommentary | null = null;
  let lastEntryTimestamp = 0;
  let lastPingSentAt = 0;
  let lastPingAck: {
    orderId: string;
    at: string;
    roundTripMs: number | null;
    message: string;
  } | null = null;
  let lastExecutionResult: {
    orderId: string;
    action: string;
    status: 'OK' | 'ERROR';
    retcode: number;
    ticket: number;
    price: number;
    message: string;
    at: string;
  } | null = null;
  let lastMetaApiSyncAt = 0;
  let lastMetaApiError: string | null = null;
  let lastMetaApiRegion: string | null = null;
  let lastMetaApiConnectionStatus: string | null = null;
  let auditLog: Mt5AuditLogEntry[] = [
    {
      id: `init-${Date.now()}`,
      timestamp: new Date().toISOString(),
      category: 'BRIDGE',
      summary: 'MT5 Terminal backend ready (standby until Python bridge, EA, or MetaApi connects).',
    },
  ];

  function pushAudit(entry: Omit<Mt5AuditLogEntry, 'id' | 'timestamp'>) {
    auditLog.unshift({
      id: `${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    });
    if (auditLog.length > MAX_AUDIT_ENTRIES) {
      auditLog.length = MAX_AUDIT_ENTRIES;
    }
  }

  function buildStrategyParams(): GoldStrategyParams {
    return {
      ...DEFAULT_GOLD_STRATEGY_PARAMS,
      goldSymbol: riskConfig.symbol,
      riskPercent: riskConfig.riskPercent,
      maxDailyLossPercent: riskConfig.dailyLossLimitPercent,
      maxTotalPositions: riskConfig.maxOpenPositions,
      maxPositionsPerSymbol: riskConfig.maxOpenPositions,
      maxSpreadPoints: riskConfig.maxSpreadPoints,
      minAdxTrend: riskConfig.minAdxTrend,
      requireHtfTrend: riskConfig.requireHtfTrend,
      baseLotSize: riskConfig.defaultLotSize,
      magicNumber: riskConfig.magicNumber,
    };
  }

  function getFloatingPnl(): number {
    return deps.getRealMt5Positions().reduce((acc, p) => acc + (Number(p.profit) || 0), 0);
  }

  function isDailyLossLocked(): { locked: boolean; dailyNetPnl: number; limitDollars: number } {
    const baseEq = Math.max(1, account.balance || account.equity || 10000);
    const dailyNetPnl = Number((account.dailyRealizedPnl + getFloatingPnl()).toFixed(2));
    const limitDollars = Number(((baseEq * riskConfig.dailyLossLimitPercent) / 100).toFixed(2));
    return {
      locked: dailyNetPnl <= -limitDollars,
      dailyNetPnl,
      limitDollars,
    };
  }

  function evaluateCurrentCandles(candles: GoldOhlcBar[]): {
    indicators: GoldIndicatorSnapshot | null;
    signal: GoldSignalEvaluation;
  } {
    if (candles.length < 30) {
      return {
        indicators: null,
        signal: {
          signal: 'NONE',
          blockedBy: null,
          reason: `Need at least 30 candles for rule-based analysis (received ${candles.length}).`,
        },
      };
    }

    const params = buildStrategyParams();
    const indicators = computeGoldIndicators(candles, params);

    if (riskConfig.killSwitchActive) {
      return {
        indicators,
        signal: {
          signal: 'NONE',
          blockedBy: 'CIRCUIT_BREAKER',
          reason: riskConfig.killSwitchReason
            ? `Kill Switch active: ${riskConfig.killSwitchReason}`
            : 'Emergency Kill Switch is ON — automated entries paused.',
        },
      };
    }

    const lossCheck = isDailyLossLocked();
    const secondsSinceLastEntry = lastEntryTimestamp > 0 ? Math.floor((Date.now() - lastEntryTimestamp) / 1000) : 9999;
    const spreadPts = account.spreadPoints > 0 ? account.spreadPoints : 20;

    const signal = evaluateGoldEntrySignal({
      indicators,
      params,
      isMarketOpen: deps.isGoldMarketOpen(),
      spreadPoints: spreadPts,
      secondsSinceLastEntry,
      openPositionsCount: deps.getRealMt5Positions().length,
      openRiskDollars: 0,
      accountEquity: Math.max(1, account.equity || account.balance || 10000),
      dailyNetPnl: lossCheck.dailyNetPnl,
      utcHour: new Date().getUTCHours(),
      isNewsBlocked: false,
      htfAlignment: indicators.alignment,
    });

    return { indicators, signal };
  }

  function resolveBridgeStatus(): {
    activeBridge: Mt5BridgeSource;
    connected: boolean;
    lastContactSecondsAgo: number | null;
    metaApiConfigured: boolean;
    metaApiRegion: string | null;
    metaApiConnectionStatus: string | null;
    metaApiError: string | null;
    eaSecretConfigured: boolean;
  } {
    const metaApiConfigured = isMetaApiConfigured();
    const eaSecretConfigured = Boolean((process.env.EA_BRIDGE_SECRET || '').trim());
    const lastContact = Math.max(deps.getLastMt5ContactTime(), account.lastHeartbeatAt, account.lastCandleSyncAt);
    const ageSec = lastContact > 0 ? Math.max(0, Math.floor((Date.now() - lastContact) / 1000)) : null;
    const pcBridgeLive = ageSec !== null && ageSec < 60 && (account.bridgeSource === 'python_mt5' || account.bridgeSource === 'mt5_ea');

    let activeBridge: Mt5BridgeSource = 'standby';
    if (pcBridgeLive) {
      activeBridge = account.bridgeSource;
    } else if (metaApiConfigured) {
      activeBridge = 'metaapi';
    } else if (ageSec !== null && ageSec < 60) {
      activeBridge = 'mt5_ea';
    }

    return {
      activeBridge,
      connected: pcBridgeLive || (metaApiConfigured && !lastMetaApiError) || (ageSec !== null && ageSec < 60),
      lastContactSecondsAgo: ageSec,
      metaApiConfigured,
      metaApiRegion: lastMetaApiRegion,
      metaApiConnectionStatus: lastMetaApiConnectionStatus,
      metaApiError: lastMetaApiError,
      eaSecretConfigured,
    };
  }

  function applyMetaApiSnapshot(snapshot: Awaited<ReturnType<typeof fetchMetaApiSnapshot>>) {
    account.login = snapshot.meta.login || account.login;
    account.server = snapshot.meta.server || account.server;
    account.currency = snapshot.currency || account.currency;
    account.balance = snapshot.balance;
    account.equity = snapshot.equity;
    account.tradeMode = snapshot.meta.tradeMode;
    account.bridgeSource = 'metaapi';
    account.lastHeartbeatAt = Date.now();
    if (snapshot.bid > 0) account.bid = snapshot.bid;
    if (snapshot.ask > 0) account.ask = snapshot.ask;
    if (snapshot.spreadPoints > 0) account.spreadPoints = snapshot.spreadPoints;
    lastMetaApiRegion = snapshot.meta.region;
    lastMetaApiConnectionStatus = snapshot.meta.connectionStatus;
    lastMetaApiError = null;
    lastMetaApiSyncAt = Date.now();
    deps.setLastMt5ContactTime(Date.now());
    deps.setRealMt5Positions(snapshot.positions);
    if (account.login || account.server) {
      deps.setAccountMeta({ login: account.login, server: account.server });
    }
  }

  async function syncMetaApiIfActive(force = false): Promise<void> {
    if (!isMetaApiConfigured()) return;
    if (resolveBridgeStatus().activeBridge !== 'metaapi') return;
    if (!force && Date.now() - lastMetaApiSyncAt < 5_000) return;
    try {
      const snapshot = await fetchMetaApiSnapshot(riskConfig.symbol, force);
      applyMetaApiSnapshot(snapshot);
    } catch (err) {
      lastMetaApiError = err instanceof Error ? err.message : 'Unable to sync MetaApi Cloud account.';
      lastMetaApiSyncAt = Date.now();
    }
  }

  // All state/control endpoints require either a signed-in user or valid EA bridge secret
  router.use(requireApiAuth);

  // GET /api/mt5/state — complete terminal snapshot for browser UI
  router.get('/state', async (_req, res) => {
    try {
      await syncMetaApiIfActive(false);
      let candles = storedCandles;
      let activeCandleSource = candleSource;

      // Keep terminal useful right away with live server candles if external MT5 bridge hasn't posted yet
      if (candles.length < 30 || Date.now() - account.lastCandleSyncAt > 180_000) {
        try {
          const tfMap = riskConfig.timeframe === 'M1' ? '1m' : '5m';
          const serverBars = await deps.getGoldOhlcvBars(tfMap);
          if (serverBars.length >= 30 && storedCandles.length < 30) {
            candles = serverBars.slice(-150);
            activeCandleSource = 'SERVER_FEED';
          }
        } catch {
          // Leave existing candles intact if upstream feed transiently fails
        }
      }

      if (account.bid <= 0 || Date.now() - account.lastHeartbeatAt > 20_000) {
        try {
          const liveQ = await deps.getLiveGoldQuote();
          if (liveQ && liveQ.price > 0) {
            account.bid = liveQ.bid;
            account.ask = liveQ.ask;
            account.spreadPoints = Math.max(1, Math.round((liveQ.ask - liveQ.bid) * 100));
          }
        } catch {
          // Keep last known quote
        }
      }

      if (candles.length >= 30) {
        const evalRes = evaluateCurrentCandles(candles);
        lastIndicators = evalRes.indicators;
        lastSignal = evalRes.signal;
      }

      const bridge = resolveBridgeStatus();
      const lossCheck = isDailyLossLocked();

      return res.json({
        success: true,
        bridge,
        account: {
          ...account,
          floatingPnl: Number(getFloatingPnl().toFixed(2)),
          dailyNetPnl: lossCheck.dailyNetPnl,
          dailyLossLimitDollars: lossCheck.limitDollars,
          dailyLossLocked: lossCheck.locked,
        },
        risk: riskConfig,
        candles: candles.slice(-150),
        candleSource: activeCandleSource,
        indicators: lastIndicators,
        signal: lastSignal,
        positions: deps.getRealMt5Positions(),
        queuedOrders: deps.getQueuedOrders(),
        lastPingAck,
        lastExecutionResult,
        aiCommentary: lastAiCommentary,
        auditLog: auditLog.slice(0, 80),
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to load MT5 terminal state.',
      });
    }
  });

  // POST /api/mt5/candles — receives OHLC candles from Python MetaTrader5 bridge or EA
  router.post('/candles', (req, res) => {
    const body = req.body || {};
    const symbol = sanitizeSymbol(body.symbol, riskConfig.symbol);
    const rawTf = String(body.timeframe || riskConfig.timeframe).toUpperCase().trim();
    const timeframe = (VALID_TIMEFRAMES.has(rawTf) ? rawTf : riskConfig.timeframe) as Mt5RiskConfig['timeframe'];
    const rawCandles = Array.isArray(body.candles) ? body.candles : [];

    if (rawCandles.length === 0) {
      return res.status(400).json({ success: false, error: 'Provide a non-empty candles array.' });
    }

    const parsed: GoldOhlcBar[] = [];
    for (const c of rawCandles.slice(-MAX_STORED_CANDLES)) {
      if (!c || typeof c !== 'object') continue;
      const open = Number(c.open);
      const high = Number(c.high);
      const low = Number(c.low);
      const close = Number(c.close);
      const volume = Number(c.volume ?? c.tick_volume ?? 0);
      const timeRaw = Number(c.time);
      if (
        !Number.isFinite(open) ||
        !Number.isFinite(high) ||
        !Number.isFinite(low) ||
        !Number.isFinite(close) ||
        open <= 0 ||
        high <= 0 ||
        low <= 0 ||
        close <= 0
      ) {
        continue;
      }
      parsed.push({
        time: Number.isFinite(timeRaw) && timeRaw > 0 ? Math.floor(timeRaw) : undefined,
        open,
        high,
        low,
        close,
        volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
      });
    }

    if (parsed.length === 0) {
      return res.status(400).json({ success: false, error: 'No valid OHLC candles found in payload.' });
    }

    storedCandles = parsed;
    candleSource = 'MT5_BRIDGE';
    account.lastCandleSyncAt = Date.now();
    deps.setLastMt5ContactTime(Date.now());
    riskConfig.symbol = symbol;
    riskConfig.timeframe = timeframe;

    if (body.bridgeType === 'python_mt5' || body.bridgeType === 'mt5_ea') {
      account.bridgeSource = body.bridgeType;
    }
    if (Number.isFinite(Number(body.bid)) && Number(body.bid) > 0) account.bid = Number(body.bid);
    if (Number.isFinite(Number(body.ask)) && Number(body.ask) > 0) account.ask = Number(body.ask);
    if (Number.isFinite(Number(body.spreadPoints)) && Number(body.spreadPoints) >= 0) {
      account.spreadPoints = Math.round(Number(body.spreadPoints));
    }

    const evalRes = evaluateCurrentCandles(storedCandles);
    lastIndicators = evalRes.indicators;
    lastSignal = evalRes.signal;

    pushAudit({
      category: 'CANDLES',
      symbol,
      summary: `Synced ${parsed.length} ${timeframe} candles from ${account.bridgeSource === 'python_mt5' ? 'Python MT5 bridge' : 'MT5 bridge'}.`,
      details: `Latest close ${roundGoldPrice(parsed[parsed.length - 1].close, 3)} | Spread ${account.spreadPoints} pts`,
    });

    let queuedOrder: BrokerQueuedOrder | null = null;
    const isActionable = lastSignal.signal === 'BUY' || lastSignal.signal === 'SELL';
    pushAudit({
      category: 'SIGNAL',
      symbol,
      action: lastSignal.signal,
      blockedBy: lastSignal.blockedBy,
      summary: isActionable
        ? `Rule signal: ${lastSignal.signal} ${symbol}`
        : `No trade (${lastSignal.blockedBy || 'WAIT'}): ${lastSignal.reason}`,
    });

    if (
      (lastSignal.signal === 'BUY' || lastSignal.signal === 'SELL') &&
      riskConfig.autoQueueOnSignal &&
      !riskConfig.killSwitchActive &&
      !isDailyLossLocked().locked
    ) {
      const signalAction: 'BUY' | 'SELL' = lastSignal.signal;
      const refPrice = signalAction === 'BUY' ? account.ask || parsed[parsed.length - 1].close : account.bid || parsed[parsed.length - 1].close;
      const atr = lastIndicators?.atrNow && lastIndicators.atrNow > 0 ? lastIndicators.atrNow : 3.0;
      const sl = roundGoldPrice(signalAction === 'BUY' ? refPrice - atr * 1.5 : refPrice + atr * 1.5, 3);
      const tp = roundGoldPrice(signalAction === 'BUY' ? refPrice + atr * 2.0 : refPrice - atr * 2.0, 3);
      const nextOrder: BrokerQueuedOrder = {
        id: `AUTO_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        action: signalAction,
        symbol,
        volume: riskConfig.defaultLotSize,
        sl,
        tp,
        magic: riskConfig.magicNumber,
        timestamp: Date.now(),
      };
      queuedOrder = nextOrder;
      deps.enqueueMt5Order(nextOrder);
      lastEntryTimestamp = Date.now();
      pushAudit({
        category: 'ORDER',
        symbol,
        action: nextOrder.action,
        summary: `Queued rule-based ${nextOrder.action} ${nextOrder.volume} lots ${symbol} (SL ${sl} / TP ${tp}).`,
      });
    }

    return res.json({
      success: true,
      symbol,
      timeframe,
      candlesAccepted: parsed.length,
      indicators: lastIndicators,
      signal: lastSignal,
      queuedOrder,
    });
  });

  // POST /api/mt5/bridge/heartbeat — receives account & positions from Python bridge or MT5 EA
  router.post('/bridge/heartbeat', (req, res) => {
    const body = req.body || {};
    const now = Date.now();
    account.lastHeartbeatAt = now;
    deps.setLastMt5ContactTime(now);

    if (body.bridgeType === 'python_mt5' || body.bridgeType === 'mt5_ea') {
      account.bridgeSource = body.bridgeType;
    }
    if (body.login) account.login = String(body.login).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
    if (body.server) account.server = String(body.server).replace(/[^a-zA-Z0-9 ._:-]/g, '').slice(0, 64);
    if (body.currency) account.currency = String(body.currency).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6) || 'USD';
    if (body.tradeMode === 'DEMO' || body.tradeMode === 'LIVE') account.tradeMode = body.tradeMode;

    if (Number.isFinite(Number(body.balance)) && Number(body.balance) >= 0) account.balance = Number(body.balance);
    if (Number.isFinite(Number(body.equity)) && Number(body.equity) >= 0) account.equity = Number(body.equity);
    if (Number.isFinite(Number(body.bid)) && Number(body.bid) > 0) account.bid = Number(body.bid);
    if (Number.isFinite(Number(body.ask)) && Number(body.ask) > 0) account.ask = Number(body.ask);
    if (Number.isFinite(Number(body.spreadPoints)) && Number(body.spreadPoints) >= 0) {
      account.spreadPoints = Math.round(Number(body.spreadPoints));
    }

    if (account.login || account.server) {
      deps.setAccountMeta({ login: account.login, server: account.server });
    }

    if (Array.isArray(body.positions)) {
      const sanitizedPositions: Mt5LivePositionSnapshot[] = body.positions
        .slice(0, 100)
        .filter((p: any) => p && typeof p === 'object')
        .map((p: any) => ({
          ticket: Math.max(1, Math.floor(Number(p.ticket) || Date.now())),
          symbol: sanitizeSymbol(p.symbol, riskConfig.symbol),
          type: String(p.type || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
          volume: clampFinite(p.volume, 0.01, 0.01, 100),
          openPrice: clampFinite(p.openPrice, 0, 0, 1_000_000),
          currentPrice: clampFinite(p.currentPrice, Number(p.openPrice) || 0, 0, 1_000_000),
          sl: clampFinite(p.sl, 0, 0, 1_000_000),
          tp: clampFinite(p.tp, 0, 0, 1_000_000),
          trailingSl: clampFinite(p.trailingSl ?? p.sl, 0, 0, 1_000_000),
          profit: Number.isFinite(Number(p.profit)) ? Number(p.profit) : 0,
          openTime: typeof p.openTime === 'string' ? p.openTime : new Date().toISOString(),
        }));
      deps.setRealMt5Positions(sanitizedPositions);
    }

    const nextOrder = deps.shiftQueuedOrder();
    if (nextOrder) {
      pushAudit({
        category: 'BRIDGE',
        symbol: nextOrder.symbol,
        action: nextOrder.action,
        summary: `Dispatched queued ${nextOrder.action} (${nextOrder.volume} lots) to ${account.bridgeSource}.`,
      });
    }

    return res.json({
      success: true,
      serverTimeUtc: new Date().toISOString(),
      killSwitchActive: riskConfig.killSwitchActive,
      order: nextOrder,
      queuedOrdersRemaining: deps.getQueuedOrders().length,
    });
  });

  // POST /api/mt5/risk — update fixed risk per trade, daily loss cap, symbol & rule settings
  router.post('/risk', (req, res) => {
    const b = req.body || {};
    if (b.symbol !== undefined) riskConfig.symbol = sanitizeSymbol(b.symbol, riskConfig.symbol);
    if (b.timeframe !== undefined && VALID_TIMEFRAMES.has(String(b.timeframe).toUpperCase())) {
      riskConfig.timeframe = String(b.timeframe).toUpperCase() as Mt5RiskConfig['timeframe'];
    }
    if (b.riskPercent !== undefined) riskConfig.riskPercent = clampFinite(b.riskPercent, riskConfig.riskPercent, 0.1, 5.0);
    if (b.dailyLossLimitPercent !== undefined) {
      riskConfig.dailyLossLimitPercent = clampFinite(b.dailyLossLimitPercent, riskConfig.dailyLossLimitPercent, 0.5, 15.0);
    }
    if (b.defaultLotSize !== undefined) riskConfig.defaultLotSize = clampFinite(b.defaultLotSize, riskConfig.defaultLotSize, 0.01, 10.0);
    if (b.maxOpenPositions !== undefined) riskConfig.maxOpenPositions = Math.round(clampFinite(b.maxOpenPositions, riskConfig.maxOpenPositions, 1, 10));
    if (b.maxSpreadPoints !== undefined) riskConfig.maxSpreadPoints = Math.round(clampFinite(b.maxSpreadPoints, riskConfig.maxSpreadPoints, 5, 200));
    if (b.minAdxTrend !== undefined) riskConfig.minAdxTrend = clampFinite(b.minAdxTrend, riskConfig.minAdxTrend, 0, 50);
    if (typeof b.requireHtfTrend === 'boolean') riskConfig.requireHtfTrend = b.requireHtfTrend;
    if (typeof b.autoQueueOnSignal === 'boolean') riskConfig.autoQueueOnSignal = b.autoQueueOnSignal;

    pushAudit({
      category: 'RISK',
      symbol: riskConfig.symbol,
      summary: `Updated risk rules: ${riskConfig.riskPercent}%/trade, ${riskConfig.dailyLossLimitPercent}% daily loss cap, max ${riskConfig.maxOpenPositions} pos, auto-queue ${riskConfig.autoQueueOnSignal ? 'ON' : 'OFF'}.`,
    });

    return res.json({ success: true, risk: riskConfig });
  });

  // POST /api/mt5/kill-switch — toggle emergency stop & optionally close all positions
  router.post('/kill-switch', async (req, res) => {
    const active = Boolean(req.body?.active);
    const closeAll = Boolean(req.body?.closeAll);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 140) : null;

    riskConfig.killSwitchActive = active;
    riskConfig.killSwitchReason = active ? reason || 'Manual Emergency Kill Switch engaged' : null;

    if (active) {
      riskConfig.autoQueueOnSignal = false;
      deps.clearQueuedOrders();
      if (closeAll) {
        if (resolveBridgeStatus().activeBridge === 'metaapi') {
          try {
            const result = await executeMetaApiTrade({ action: 'CLOSE_ALL', symbol: riskConfig.symbol });
            lastExecutionResult = {
              orderId: result.orderId || `KILL_${Date.now()}`,
              action: 'CLOSE_ALL',
              status: result.ok ? 'OK' : 'ERROR',
              retcode: result.numericCode,
              ticket: Number(result.positionId) || 0,
              price: 0,
              message: result.message,
              at: new Date().toISOString(),
            };
            await syncMetaApiIfActive(true);
            pushAudit({
              category: 'KILL_SWITCH',
              symbol: riskConfig.symbol,
              action: 'CLOSE_ALL',
              summary: `KILL SWITCH Cloud CLOSE_ALL ${result.ok ? 'completed' : 'rejected'}: ${result.message}`,
            });
          } catch (err) {
            pushAudit({
              category: 'KILL_SWITCH',
              symbol: riskConfig.symbol,
              action: 'CLOSE_ALL',
              summary: `KILL SWITCH Cloud CLOSE_ALL failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
            });
          }
        } else {
          deps.enqueueMt5Order({
            id: `KILL_${Date.now()}`,
            action: 'CLOSE_ALL',
            symbol: riskConfig.symbol,
            volume: 0,
            sl: 0,
            tp: 0,
            magic: riskConfig.magicNumber,
            timestamp: Date.now(),
          });
          pushAudit({
            category: 'KILL_SWITCH',
            symbol: riskConfig.symbol,
            action: 'CLOSE_ALL',
            summary: `KILL SWITCH ENGAGED: Auto-trading locked and CLOSE_ALL queued for ${riskConfig.symbol}.`,
          });
        }
      } else {
        pushAudit({
          category: 'KILL_SWITCH',
          symbol: riskConfig.symbol,
          action: 'LOCK',
          summary: `KILL SWITCH ENGAGED: Auto-trading and new entries locked.`,
        });
      }
    } else {
      pushAudit({
        category: 'KILL_SWITCH',
        symbol: riskConfig.symbol,
        action: 'RESET',
        summary: 'Kill Switch disarmed. Automated queuing remains OFF until explicitly enabled.',
      });
    }

    return res.json({
      success: true,
      risk: riskConfig,
      queuedOrders: deps.getQueuedOrders(),
    });
  });

  // POST /api/mt5/order — execute directly on MetaApi Cloud (no PC needed) or queue for MT5 PC/EA bridge
  router.post('/order', async (req, res) => {
    const body = req.body || {};
    const action = String(body.action || '').toUpperCase().trim();
    const symbol = sanitizeSymbol(body.symbol, riskConfig.symbol);
    const useMetaApi = resolveBridgeStatus().activeBridge === 'metaapi';

    if (action === 'CLOSE_ALL') {
      if (useMetaApi) {
        try {
          const result = await executeMetaApiTrade({ action: 'CLOSE_ALL', symbol });
          lastExecutionResult = {
            orderId: result.orderId || `CLSALL_${Date.now()}`,
            action: 'CLOSE_ALL',
            status: result.ok ? 'OK' : 'ERROR',
            retcode: result.numericCode,
            ticket: Number(result.positionId) || 0,
            price: 0,
            message: result.message,
            at: new Date().toISOString(),
          };
          await syncMetaApiIfActive(true);
          pushAudit({
            category: result.ok ? 'ORDER' : 'RISK',
            symbol,
            action: 'CLOSE_ALL',
            summary: `MT5 Cloud CLOSE_ALL ${result.ok ? 'OK' : 'ERROR'} (${result.numericCode}): ${result.message}`,
          });
          if (!result.ok) {
            return res.status(502).json({ success: false, error: result.message });
          }
          return res.json({
            success: true,
            executionMode: 'metaapi',
            message: `Closed all ${symbol} positions on MT5 Cloud — updated on your MT5 phone app.`,
            queuedOrders: deps.getQueuedOrders(),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'MetaApi CLOSE_ALL failed.';
          pushAudit({ category: 'RISK', symbol, action: 'CLOSE_ALL', summary: `MT5 Cloud CLOSE_ALL error: ${msg}` });
          return res.status(502).json({ success: false, error: msg });
        }
      }

      deps.enqueueMt5Order({
        id: `CLSALL_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        action: 'CLOSE_ALL',
        symbol,
        volume: 0,
        sl: 0,
        tp: 0,
        magic: riskConfig.magicNumber,
        timestamp: Date.now(),
      });
      pushAudit({
        category: 'ORDER',
        symbol,
        action: 'CLOSE_ALL',
        summary: `Queued manual CLOSE_ALL for ${symbol}.`,
      });
      return res.json({
        success: true,
        message: `Queued CLOSE_ALL instruction for ${symbol}.`,
        queuedOrders: deps.getQueuedOrders(),
      });
    }

    if (action === 'CLOSE') {
      const ticket = Number(body.ticket);
      if (!Number.isFinite(ticket) || ticket <= 0) {
        return res.status(400).json({ success: false, error: 'Valid ticket number is required to close.' });
      }
      if (useMetaApi) {
        try {
          const result = await executeMetaApiTrade({
            action: 'CLOSE',
            symbol,
            positionId: Math.floor(ticket),
          });
          lastExecutionResult = {
            orderId: result.orderId || `CLS_${Math.floor(ticket)}`,
            action: 'CLOSE',
            status: result.ok ? 'OK' : 'ERROR',
            retcode: result.numericCode,
            ticket: Math.floor(ticket),
            price: 0,
            message: result.message,
            at: new Date().toISOString(),
          };
          await syncMetaApiIfActive(true);
          pushAudit({
            category: result.ok ? 'ORDER' : 'RISK',
            symbol,
            action: 'CLOSE',
            summary: `MT5 Cloud CLOSE #${Math.floor(ticket)} ${result.ok ? 'OK' : 'ERROR'} (${result.numericCode}): ${result.message}`,
          });
          if (!result.ok) {
            return res.status(502).json({ success: false, error: result.message });
          }
          return res.json({
            success: true,
            executionMode: 'metaapi',
            message: `Closed ticket #${Math.floor(ticket)} on MT5 Cloud — synced with your MT5 phone app.`,
            queuedOrders: deps.getQueuedOrders(),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'MetaApi close failed.';
          pushAudit({ category: 'RISK', symbol, action: 'CLOSE', summary: `MT5 Cloud CLOSE error: ${msg}` });
          return res.status(502).json({ success: false, error: msg });
        }
      }

      deps.enqueueMt5Order({
        id: `CLS_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        action: 'CLOSE',
        symbol,
        volume: 0,
        sl: 0,
        tp: 0,
        magic: riskConfig.magicNumber,
        ticket: Math.floor(ticket),
        timestamp: Date.now(),
      });
      pushAudit({
        category: 'ORDER',
        symbol,
        action: 'CLOSE',
        summary: `Queued CLOSE for MT5 ticket #${Math.floor(ticket)}.`,
      });
      return res.json({
        success: true,
        message: `Queued CLOSE for ticket #${Math.floor(ticket)}.`,
        queuedOrders: deps.getQueuedOrders(),
      });
    }

    if (action !== 'BUY' && action !== 'SELL') {
      return res.status(400).json({ success: false, error: 'Action must be BUY, SELL, CLOSE, or CLOSE_ALL.' });
    }

    if (riskConfig.killSwitchActive) {
      return res.status(403).json({
        success: false,
        error: 'Emergency Kill Switch is ON. Disarm it before placing new orders.',
      });
    }

    const lossCheck = isDailyLossLocked();
    if (lossCheck.locked) {
      return res.status(403).json({
        success: false,
        error: `Daily loss limit reached ($${lossCheck.dailyNetPnl.toFixed(2)} vs -$${lossCheck.limitDollars.toFixed(2)}). New entries blocked.`,
      });
    }

    if (deps.getRealMt5Positions().length >= riskConfig.maxOpenPositions) {
      return res.status(400).json({
        success: false,
        error: `Max open positions (${riskConfig.maxOpenPositions}) reached.`,
      });
    }

    const volume = clampFinite(body.volume, riskConfig.defaultLotSize, 0.01, 10.0);
    const sl = body.sl !== undefined && Number(body.sl) > 0 && Number.isFinite(Number(body.sl)) ? Number(body.sl) : 0;
    const tp = body.tp !== undefined && Number(body.tp) > 0 && Number.isFinite(Number(body.tp)) ? Number(body.tp) : 0;

    if (useMetaApi) {
      try {
        const result = await executeMetaApiTrade({
          action,
          symbol,
          volume,
          sl,
          tp,
          comment: 'NjiaFedha Web',
        });
        lastEntryTimestamp = Date.now();
        lastExecutionResult = {
          orderId: result.orderId || `CLOUD_${Date.now()}`,
          action,
          status: result.ok ? 'OK' : 'ERROR',
          retcode: result.numericCode,
          ticket: Number(result.positionId) || Number(result.orderId) || 0,
          price: 0,
          message: result.message,
          at: new Date().toISOString(),
        };
        await syncMetaApiIfActive(true);
        pushAudit({
          category: result.ok ? 'ORDER' : 'RISK',
          symbol,
          action,
          summary: `MT5 Cloud ${action} ${volume.toFixed(2)} lots ${symbol} ${result.ok ? 'EXECUTED' : 'REJECTED'} (${result.numericCode}): ${result.message}`,
        });
        if (!result.ok) {
          return res.status(502).json({ success: false, error: result.message });
        }
        return res.json({
          success: true,
          executionMode: 'metaapi',
          result,
          queuedOrders: deps.getQueuedOrders(),
          message: `Executed ${action} ${volume.toFixed(2)} lots ${symbol} on MT5 Cloud — check your MT5 phone app!`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'MetaApi order execution failed.';
        pushAudit({ category: 'RISK', symbol, action, summary: `MT5 Cloud ${action} error: ${msg}` });
        return res.status(502).json({ success: false, error: msg });
      }
    }

    const order: BrokerQueuedOrder = {
      id: `MT5_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      action,
      symbol,
      volume,
      sl,
      tp,
      magic: riskConfig.magicNumber,
      timestamp: Date.now(),
    };

    deps.enqueueMt5Order(order);
    lastEntryTimestamp = Date.now();
    pushAudit({
      category: 'ORDER',
      symbol,
      action,
      summary: `Queued manual ${action} ${volume.toFixed(2)} lots ${symbol}${sl ? ` SL ${sl}` : ''}${tp ? ` TP ${tp}` : ''}.`,
    });

    return res.json({
      success: true,
      executionMode: 'queue',
      order,
      queuedOrders: deps.getQueuedOrders(),
      message: `Queued ${action} ${volume.toFixed(2)} lots ${symbol} for MT5 bridge delivery.`,
    });
  });

  // POST /api/mt5/ai-analysis — server-side Gemini commentary ONLY (never triggers orders)
  router.post('/ai-analysis', async (_req, res) => {
    const ai = deps.getAiClient();
    if (!ai) {
      return res.status(503).json({
        success: false,
        error: 'Gemini AI key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
      });
    }

    let candles = storedCandles;
    if (candles.length < 20) {
      try {
        const tfMap = riskConfig.timeframe === 'M1' ? '1m' : '5m';
        const bars = await deps.getGoldOhlcvBars(tfMap);
        if (bars.length >= 20) candles = bars.slice(-80);
      } catch {
        // handled below
      }
    }

    if (candles.length < 20) {
      return res.status(400).json({
        success: false,
        error: 'Need at least 20 recent candles before running AI commentary.',
      });
    }

    const recent = candles.slice(-40);
    const high = Math.max(...recent.map((c) => c.high));
    const low = Math.min(...recent.map((c) => c.low));
    const firstClose = recent[0].close;
    const lastClose = recent[recent.length - 1].close;
    const changePct = ((lastClose - firstClose) / firstClose) * 100;
    const evalRes = evaluateCurrentCandles(candles);
    const ind = evalRes.indicators;

    const promptSummary = [
      `Symbol: ${riskConfig.symbol} | Timeframe: ${riskConfig.timeframe}`,
      `Recent ${recent.length} bars: Start=${firstClose.toFixed(2)}, Latest=${lastClose.toFixed(2)}, Change=${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%`,
      `Recent Range: Low=${low.toFixed(2)}, High=${high.toFixed(2)}`,
      `Current Spread: ${account.spreadPoints} pts | Market Open: ${deps.isGoldMarketOpen() ? 'Yes' : 'No'}`,
      ind
        ? `Indicators: FastEMA=${ind.fastEmaNow.toFixed(2)}, SlowEMA=${ind.slowEmaNow.toFixed(2)}, RSI=${ind.rsiNow.toFixed(1)}, ATR=${ind.atrNow.toFixed(2)}, ADX=${ind.adxNow.toFixed(1)}, Alignment=${ind.alignment}, Crossover=${ind.crossover}`
        : 'Indicators: unavailable',
      `Rule Engine Output: ${evalRes.signal.signal} (${evalRes.signal.reason})`,
      `Last 10 candle closes: ${recent.slice(-10).map((c) => c.close.toFixed(2)).join(', ')}`,
    ].join('\n');

    try {
      const modelName = 'gemini-helium';
      const interaction = await ai.interactions.create({
        model: modelName,
        system_instruction:
          'You are a concise, objective market analyst writing read-only commentary for a gold scalping trader. Do NOT give financial advice, do NOT tell the trader to blindly execute a trade, and explicitly highlight spread/slippage/chop risks. Return clean JSON matching the requested schema.',
        input: `Summarize this market snapshot (trend, key levels, risk notes):\n\n${promptSummary}`,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              trend: { type: 'string', description: 'Short trend assessment (e.g. Range-bound / Mild Uptrend / Bearish Momentum).' },
              support: {
                type: 'array',
                items: { type: 'string' },
                description: '2-3 nearby support levels based on the data.',
              },
              resistance: {
                type: 'array',
                items: { type: 'string' },
                description: '2-3 nearby resistance levels based on the data.',
              },
              riskNotes: {
                type: 'array',
                items: { type: 'string' },
                description: '2-4 concise risk caveats (spread, ADX chop, volatility, slippage).',
              },
              summary: {
                type: 'string',
                description: '2-3 sentence plain-language market context commentary.',
              },
            },
            required: ['trend', 'support', 'resistance', 'riskNotes', 'summary'],
          },
        },
      });

      const rawText = (interaction.output_text || '').trim();
      if (!rawText) {
        return res.status(502).json({ success: false, error: 'AI returned an empty commentary response.' });
      }

      const parsed = JSON.parse(rawText);
      const commentary: Mt5AiCommentary = {
        generatedAt: new Date().toISOString(),
        model: modelName,
        symbol: riskConfig.symbol,
        timeframe: riskConfig.timeframe,
        trend: String(parsed.trend || 'Neutral'),
        keyLevels: {
          support: Array.isArray(parsed.support) ? parsed.support.slice(0, 4).map(String) : [],
          resistance: Array.isArray(parsed.resistance) ? parsed.resistance.slice(0, 4).map(String) : [],
        },
        riskNotes: Array.isArray(parsed.riskNotes) ? parsed.riskNotes.slice(0, 5).map(String) : [],
        summary: String(parsed.summary || ''),
        disclaimer: 'Commentary only — never triggers orders. All entries follow the rule-based strategy and risk limits.',
      };

      lastAiCommentary = commentary;
      pushAudit({
        category: 'AI_COMMENTARY',
        symbol: riskConfig.symbol,
        summary: `AI commentary updated: ${commentary.trend}`,
        details: commentary.summary.slice(0, 140),
      });

      return res.json({ success: true, commentary });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate AI commentary.';
      return res.status(502).json({ success: false, error: msg });
    }
  });

  // POST /api/mt5/metaapi/test — zero-risk MetaApi Cloud connectivity & account check
  router.post('/metaapi/test', async (_req, res) => {
    if (!isMetaApiConfigured()) {
      return res.status(400).json({
        success: false,
        error: 'Add METAAPI_TOKEN and METAAPI_ACCOUNT_ID in Settings > Secrets first.',
      });
    }
    try {
      const { snapshot, roundTripMs } = await testMetaApiConnection(riskConfig.symbol);
      applyMetaApiSnapshot(snapshot);
      lastPingAck = {
        orderId: `CLOUD_TEST_${Date.now()}`,
        at: new Date().toISOString(),
        roundTripMs,
        message: `Connected to ${snapshot.meta.server || 'MT5 Cloud'} (${snapshot.meta.region}, ${snapshot.meta.connectionStatus}).`,
      };
      pushAudit({
        category: 'BRIDGE',
        symbol: riskConfig.symbol,
        action: 'PING',
        summary: `MetaApi Cloud verified in ${(roundTripMs / 1000).toFixed(1)}s: ${snapshot.meta.server} #${snapshot.meta.login} (${snapshot.meta.connectionStatus})`,
      });
      return res.json({
        success: true,
        roundTripMs,
        meta: snapshot.meta,
        balance: snapshot.balance,
        equity: snapshot.equity,
        currency: snapshot.currency,
        openPositions: snapshot.positions.length,
        message: `Connected to ${snapshot.meta.server || 'MT5 Cloud'} (#${snapshot.meta.login || '?'}) · ${snapshot.meta.connectionStatus} · ${snapshot.currency} ${snapshot.balance.toFixed(2)}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MetaApi Cloud connection test failed.';
      lastMetaApiError = msg;
      pushAudit({
        category: 'BRIDGE',
        symbol: riskConfig.symbol,
        action: 'PING',
        summary: `MetaApi Cloud test failed: ${msg}`,
      });
      return res.status(502).json({ success: false, error: msg });
    }
  });

  // POST /api/mt5/bridge/test-ping — tests MetaApi Cloud directly if active, otherwise queues safe EA PING
  router.post('/bridge/test-ping', async (_req, res) => {
    if (resolveBridgeStatus().activeBridge === 'metaapi') {
      try {
        const { snapshot, roundTripMs } = await testMetaApiConnection(riskConfig.symbol);
        applyMetaApiSnapshot(snapshot);
        lastPingAck = {
          orderId: `CLOUD_PING_${Date.now()}`,
          at: new Date().toISOString(),
          roundTripMs,
          message: `MetaApi Cloud ready: ${snapshot.meta.server || 'MT5'} (${snapshot.meta.connectionStatus}).`,
        };
        return res.json({
          success: true,
          message: `Cloud MT5 verified in ${(roundTripMs / 1000).toFixed(1)}s — ready to execute trades visible on your MT5 phone app!`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'MetaApi ping failed.';
        lastMetaApiError = msg;
        return res.status(502).json({ success: false, error: msg });
      }
    }

    const pingOrder: BrokerQueuedOrder = {
      id: `PING_${Date.now()}`,
      action: 'PING',
      symbol: riskConfig.symbol,
      volume: 0,
      sl: 0,
      tp: 0,
      magic: riskConfig.magicNumber,
      timestamp: Date.now(),
    };
    lastPingSentAt = Date.now();
    deps.enqueueMt5Order(pingOrder);
    pushAudit({
      category: 'BRIDGE',
      symbol: riskConfig.symbol,
      action: 'PING',
      summary: `Queued safe connection test PING (${pingOrder.id}) — no trade risk.`,
    });
    return res.json({
      success: true,
      order: pingOrder,
      message: 'Test PING queued. Waiting for your MT5 EA to pick it up and respond...',
    });
  });

  // POST /api/mt5/bridge/ack — receives execution & PING feedback directly from MT5 EA
  router.post('/bridge/ack', (req, res) => {
    const b = req.body || {};
    const now = Date.now();
    account.lastHeartbeatAt = now;
    deps.setLastMt5ContactTime(now);

    const orderId = String(b.orderId || '').slice(0, 64);
    const action = String(b.action || 'UNKNOWN').toUpperCase().slice(0, 20);
    const status = String(b.status || 'OK').toUpperCase() === 'ERROR' ? 'ERROR' : 'OK';
    const retcode = Number.isFinite(Number(b.retcode)) ? Math.round(Number(b.retcode)) : 0;
    const ticket = Number.isFinite(Number(b.ticket)) ? Math.max(0, Math.floor(Number(b.ticket))) : 0;
    const price = Number.isFinite(Number(b.price)) ? Number(b.price) : 0;
    const message = String(b.message || '').trim().slice(0, 240);

    if (action === 'PING') {
      const roundTripMs = lastPingSentAt > 0 ? Math.max(0, now - lastPingSentAt) : null;
      lastPingAck = {
        orderId,
        at: new Date(now).toISOString(),
        roundTripMs,
        message: message || 'MT5 EA responded to PING.',
      };
      pushAudit({
        category: 'BRIDGE',
        symbol: riskConfig.symbol,
        action: 'PING',
        summary: `Round-trip verified${roundTripMs !== null ? ` in ${(roundTripMs / 1000).toFixed(1)}s` : ''}: ${lastPingAck.message}`,
      });
    } else {
      lastExecutionResult = {
        orderId,
        action,
        status,
        retcode,
        ticket,
        price,
        message: message || `${action} ${status}`,
        at: new Date(now).toISOString(),
      };
      pushAudit({
        category: status === 'OK' ? 'ORDER' : 'RISK',
        symbol: riskConfig.symbol,
        action,
        summary: `MT5 ${action} ${status}${retcode ? ` (${retcode})` : ''}: ${lastExecutionResult.message}`,
      });
    }

    return res.json({ success: true });
  });

  // GET /api/mt5/audit — full audit log
  router.get('/audit', (_req, res) => {
    return res.json({ success: true, entries: auditLog });
  });

  // GET /api/mt5/bridge/files/:name — download allowlisted bridge template with live URL & optional EA preset params
  router.get('/bridge/files/:name', (req: AuthenticatedRequest, res) => {
    const rawTf = typeof req.query.tf === 'string' ? req.query.tf.toUpperCase() : riskConfig.timeframe;
    const tf = (VALID_TIMEFRAMES.has(rawTf) ? rawTf : riskConfig.timeframe) as 'M1' | 'M5' | 'M15' | 'M30' | 'H1';
    const eaOptions = {
      symbol: typeof req.query.symbol === 'string' ? req.query.symbol : riskConfig.symbol,
      syncSeconds: typeof req.query.sync === 'string' ? Number(req.query.sync) : 5,
      magicNumber: typeof req.query.magic === 'string' ? Number(req.query.magic) : riskConfig.magicNumber,
      timeframe: tf,
    };
    const file = getMt5BridgeFile(String(req.params.name || ''), resolveRequestOrigin(req), eaOptions);
    if (!file) {
      return res.status(404).json({ success: false, error: 'Bridge file not found.' });
    }
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.downloadName}"`);
    return res.send(file.content);
  });

  return router;
}
