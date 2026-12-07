import { Router } from 'express';
import { requireApiAuth } from '../middleware/security.ts';

export interface BrokerQueuedOrder {
  id: string;
  action: 'BUY' | 'SELL' | 'CLOSE' | 'CLOSE_ALL';
  symbol: string;
  volume: number;
  sl: number;
  tp: number;
  magic: number;
  ticket?: number;
  timestamp: number;
}

export interface Mt5LivePositionSnapshot {
  ticket: number;
  symbol: string;
  type: 'BUY' | 'SELL';
  volume: number;
  openPrice: number;
  currentPrice: number;
  sl: number;
  tp: number;
  trailingSl: number;
  profit: number;
  openTime: string;
}

export interface DaemonClosedTradeSnapshot {
  id: string;
  ticket: number;
  symbol: string;
  type: 'BUY' | 'SELL';
  lots: number;
  openPrice: number;
  closePrice: number;
  pnl: number;
  reason: 'TP_HIT' | 'SL_HIT';
  closedAt: string;
}

export interface BrokerRouterDependencies {
  getLastMt5ContactTime: () => number;
  getRealMt5Positions: () => Mt5LivePositionSnapshot[];
  enqueueMt5Order: (order: BrokerQueuedOrder) => void;
  getDaemonClosedTrades: () => DaemonClosedTradeSnapshot[];
}

function getBrokerServerConfig() {
  const oandaKey = (process.env.OANDA_API_KEY || '').trim();
  const oandaAccountId = (process.env.OANDA_ACCOUNT_ID || '').trim();
  const oandaEnv = (process.env.OANDA_ENV || 'practice').trim().toLowerCase() === 'live' ? 'live' : 'practice';
  const oandaBaseUrl = oandaEnv === 'live' ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com';

  const metaApiToken = (process.env.METAAPI_TOKEN || '').trim();
  const metaApiAccountId = (process.env.METAAPI_ACCOUNT_ID || '').trim();
  const metaApiBaseUrl = 'https://mt-client-api-v1.agiliumtrade.agiliumtrade.ai';

  return {
    oandaConfigured: Boolean(oandaKey && oandaAccountId),
    oandaKey,
    oandaAccountId,
    oandaEnv,
    oandaBaseUrl,
    metaApiConfigured: Boolean(metaApiToken && metaApiAccountId),
    metaApiToken,
    metaApiAccountId,
    metaApiBaseUrl,
  };
}

function toOandaInstrument(symbol: string): string {
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length === 6) return `${clean.slice(0, 3)}_${clean.slice(3)}`;
  if (clean.includes('NAS100')) return 'NAS100_USD';
  if (clean.includes('US30')) return 'US30_USD';
  if (clean.includes('SPX') || clean.includes('US500')) return 'SPX500_USD';
  return clean;
}

function maskAccountId(id: string): string {
  if (!id) return '';
  if (id.length <= 4) return '••••';
  return `••••${id.slice(-4)}`;
}

export function createBrokerRouter(deps: BrokerRouterDependencies): Router {
  const router = Router();
  router.use(requireApiAuth);

  router.get('/status', async (_req, res) => {
    const cfg = getBrokerServerConfig();
    const isMt5DesktopActive = Date.now() - deps.getLastMt5ContactTime() < 35000;

    let activeBridge: 'oanda' | 'metaapi' | 'mt5_ea' | 'paper' = 'paper';
    if (cfg.oandaConfigured) activeBridge = 'oanda';
    else if (cfg.metaApiConfigured) activeBridge = 'metaapi';
    else if (isMt5DesktopActive) activeBridge = 'mt5_ea';

    let accountSummary: {
      currency: string;
      balance: number;
      equity: number;
      unrealizedPnl: number;
      marginUsed: number;
      openTradeCount: number;
      maskedAccount: string;
      environment: string;
    } | null = null;
    let brokerOpenTrades: any[] = [];
    let errorDetail: string | null = null;

    if (cfg.oandaConfigured) {
      try {
        const [summaryRes, tradesRes] = await Promise.all([
          fetch(`${cfg.oandaBaseUrl}/v3/accounts/${encodeURIComponent(cfg.oandaAccountId)}/summary`, {
            headers: { Authorization: `Bearer ${cfg.oandaKey}` },
            signal: AbortSignal.timeout(5000),
          }),
          fetch(`${cfg.oandaBaseUrl}/v3/accounts/${encodeURIComponent(cfg.oandaAccountId)}/openTrades`, {
            headers: { Authorization: `Bearer ${cfg.oandaKey}` },
            signal: AbortSignal.timeout(5000),
          }),
        ]);
        if (summaryRes.ok) {
          const sJson: any = await summaryRes.json();
          const acct = sJson?.account;
          if (acct) {
            accountSummary = {
              currency: String(acct.currency || 'USD'),
              balance: Number(acct.balance) || 0,
              equity: Number(acct.NAV || acct.balance) || 0,
              unrealizedPnl: Number(acct.unrealizedPL) || 0,
              marginUsed: Number(acct.marginUsed) || 0,
              openTradeCount: Number(acct.openTradeCount) || 0,
              maskedAccount: maskAccountId(cfg.oandaAccountId),
              environment: cfg.oandaEnv === 'live' ? 'OANDA Live' : 'OANDA Practice',
            };
          }
        } else {
          errorDetail = `OANDA HTTP ${summaryRes.status}`;
        }
        if (tradesRes.ok) {
          const tJson: any = await tradesRes.json();
          brokerOpenTrades = Array.isArray(tJson?.trades)
            ? tJson.trades.map((t: any) => ({
                id: String(t.id),
                symbol: String(t.instrument || '').replace('_', '/'),
                direction: Number(t.currentUnits) >= 0 ? 'LONG' : 'SHORT',
                units: Math.abs(Number(t.currentUnits) || 0),
                openPrice: Number(t.price) || 0,
                unrealizedPnl: Number(t.unrealizedPL) || 0,
                sl: t.stopLossOrder?.price ? Number(t.stopLossOrder.price) : undefined,
                tp: t.takeProfitOrder?.price ? Number(t.takeProfitOrder.price) : undefined,
                openTime: t.openTime,
              }))
            : [];
        }
      } catch {
        errorDetail = 'OANDA connection timed out';
      }
    } else if (cfg.metaApiConfigured) {
      try {
        const [infoRes, posRes] = await Promise.all([
          fetch(
            `${cfg.metaApiBaseUrl}/users/current/accounts/${encodeURIComponent(cfg.metaApiAccountId)}/account-information`,
            {
              headers: { 'auth-token': cfg.metaApiToken },
              signal: AbortSignal.timeout(5000),
            }
          ),
          fetch(`${cfg.metaApiBaseUrl}/users/current/accounts/${encodeURIComponent(cfg.metaApiAccountId)}/positions`, {
            headers: { 'auth-token': cfg.metaApiToken },
            signal: AbortSignal.timeout(5000),
          }),
        ]);
        if (infoRes.ok) {
          const info: any = await infoRes.json();
          accountSummary = {
            currency: String(info.currency || 'USD'),
            balance: Number(info.balance) || 0,
            equity: Number(info.equity || info.balance) || 0,
            unrealizedPnl: Number((info.equity || 0) - (info.balance || 0)),
            marginUsed: Number(info.margin) || 0,
            openTradeCount: 0,
            maskedAccount: maskAccountId(cfg.metaApiAccountId),
            environment: String(info.broker || 'MetaApi MT5'),
          };
        } else {
          errorDetail = `MetaApi HTTP ${infoRes.status}`;
        }
        if (posRes.ok) {
          const list: any = await posRes.json();
          brokerOpenTrades = Array.isArray(list)
            ? list.map((p: any) => ({
                id: String(p.id),
                symbol: String(p.symbol || ''),
                direction: String(p.type || '').includes('BUY') ? 'LONG' : 'SHORT',
                units: Number(p.volume) || 0,
                openPrice: Number(p.openPrice) || 0,
                unrealizedPnl: Number(p.profit) || 0,
                sl: p.stopLoss ? Number(p.stopLoss) : undefined,
                tp: p.takeProfit ? Number(p.takeProfit) : undefined,
                openTime: p.time,
              }))
            : [];
          if (accountSummary) accountSummary.openTradeCount = brokerOpenTrades.length;
        }
      } catch {
        errorDetail = 'MetaApi connection timed out';
      }
    } else if (isMt5DesktopActive) {
      brokerOpenTrades = deps.getRealMt5Positions().map((p) => ({
        id: String(p.ticket),
        symbol: p.symbol,
        direction: p.type === 'BUY' ? 'LONG' : 'SHORT',
        units: p.volume,
        openPrice: p.openPrice,
        unrealizedPnl: p.profit,
        sl: p.sl,
        tp: p.tp,
        openTime: p.openTime,
      }));
    }

    return res.json({
      success: true,
      activeBridge,
      oandaConfigured: cfg.oandaConfigured,
      oandaEnv: cfg.oandaEnv,
      metaApiConfigured: cfg.metaApiConfigured,
      mt5DesktopActive: isMt5DesktopActive,
      accountSummary,
      openTrades: brokerOpenTrades,
      errorDetail,
    });
  });

  router.post('/execute', async (req, res) => {
    const cfg = getBrokerServerConfig();
    const { symbol, direction, lots = 0.01, sl, tp } = req.body || {};
    const cleanSymbol = String(symbol || '').trim().toUpperCase();
    const dirUpper = String(direction || '').toUpperCase();
    const isBuy = dirUpper === 'BUY' || dirUpper === 'LONG';
    const safeLots = Math.max(0.01, Math.min(50, Number(lots) || 0.01));
    const safeSl = Number(sl) > 0 && Number.isFinite(Number(sl)) ? Number(sl) : undefined;
    const safeTp = Number(tp) > 0 && Number.isFinite(Number(tp)) ? Number(tp) : undefined;

    if (!cleanSymbol || cleanSymbol.length > 20 || (!isBuy && dirUpper !== 'SELL' && dirUpper !== 'SHORT')) {
      return res.status(400).json({ success: false, error: 'Valid symbol and direction are required.' });
    }

    if (cfg.oandaConfigured) {
      try {
        const instrument = toOandaInstrument(cleanSymbol);
        const unitsPerLot = instrument.startsWith('XAU')
          ? 100
          : instrument.includes('USD_') || instrument.includes('_USD') || instrument.length === 7
          ? 100000
          : 1;
        const units = Math.max(1, Math.round(safeLots * unitsPerLot)) * (isBuy ? 1 : -1);
        const orderBody: any = {
          order: {
            instrument,
            units: String(units),
            type: 'MARKET',
            timeInForce: 'FOK',
            positionFill: 'DEFAULT',
          },
        };
        if (safeSl) orderBody.order.stopLossOnFill = { price: String(safeSl) };
        if (safeTp) orderBody.order.takeProfitOnFill = { price: String(safeTp) };

        const resp = await fetch(`${cfg.oandaBaseUrl}/v3/accounts/${encodeURIComponent(cfg.oandaAccountId)}/orders`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.oandaKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(orderBody),
          signal: AbortSignal.timeout(7000),
        });
        const json: any = await resp.json();
        if (!resp.ok || json.orderCancelTransaction) {
          return res.status(resp.status || 400).json({
            success: false,
            bridge: 'oanda',
            error: json?.errorMessage || json?.orderCancelTransaction?.reason || 'OANDA rejected market order',
          });
        }
        const fill = json.orderFillTransaction;
        return res.json({
          success: true,
          bridge: 'oanda',
          ticket: fill?.id || json?.lastTransactionID,
          fillPrice: fill?.price ? Number(fill.price) : undefined,
          message: `OANDA filled ${isBuy ? 'BUY' : 'SELL'} ${units} units ${instrument}`,
        });
      } catch {
        return res.status(502).json({ success: false, bridge: 'oanda', error: 'OANDA order gateway timeout' });
      }
    }

    if (cfg.metaApiConfigured) {
      try {
        const mtSymbol = cleanSymbol.replace('/', '');
        const tradeBody: any = {
          actionType: isBuy ? 'ORDER_TYPE_BUY' : 'ORDER_TYPE_SELL',
          symbol: mtSymbol,
          volume: safeLots,
        };
        if (safeSl) tradeBody.stopLoss = safeSl;
        if (safeTp) tradeBody.takeProfit = safeTp;

        const resp = await fetch(
          `${cfg.metaApiBaseUrl}/users/current/accounts/${encodeURIComponent(cfg.metaApiAccountId)}/trade`,
          {
            method: 'POST',
            headers: {
              'auth-token': cfg.metaApiToken,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(tradeBody),
            signal: AbortSignal.timeout(7000),
          }
        );
        const json: any = await resp.json();
        if (!resp.ok) {
          return res.status(resp.status || 400).json({
            success: false,
            bridge: 'metaapi',
            error: json?.message || 'MetaApi rejected order',
          });
        }
        return res.json({
          success: true,
          bridge: 'metaapi',
          ticket: json.orderId || json.positionId,
          message: `MetaApi MT5 executed ${isBuy ? 'BUY' : 'SELL'} ${safeLots} lots ${mtSymbol}`,
        });
      } catch {
        return res.status(502).json({ success: false, bridge: 'metaapi', error: 'MetaApi execution timeout' });
      }
    }

    if (Date.now() - deps.getLastMt5ContactTime() < 35000) {
      const newOrder: BrokerQueuedOrder = {
        id: `BRK_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        action: isBuy ? 'BUY' : 'SELL',
        symbol: cleanSymbol.replace('/', ''),
        volume: safeLots,
        sl: safeSl || 0,
        tp: safeTp || 0,
        magic: 445566,
        timestamp: Date.now(),
      };
      deps.enqueueMt5Order(newOrder);
      return res.json({
        success: true,
        bridge: 'mt5_ea',
        ticket: newOrder.id,
        message: `Queued ${newOrder.action} ${safeLots} lots ${newOrder.symbol} for connected MT5 terminal`,
      });
    }

    return res.json({
      success: false,
      bridge: 'paper',
      error: 'No live broker secret configured on server and desktop MT5 EA is offline.',
    });
  });

  router.post('/close', async (req, res) => {
    const cfg = getBrokerServerConfig();
    const { tradeId } = req.body || {};
    const cleanId = String(tradeId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanId) {
      return res.status(400).json({ success: false, error: 'Valid tradeId is required' });
    }

    if (cfg.oandaConfigured) {
      try {
        const resp = await fetch(
          `${cfg.oandaBaseUrl}/v3/accounts/${encodeURIComponent(cfg.oandaAccountId)}/trades/${encodeURIComponent(cleanId)}/close`,
          {
            method: 'PUT',
            headers: { Authorization: `Bearer ${cfg.oandaKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ units: 'ALL' }),
            signal: AbortSignal.timeout(6000),
          }
        );
        const json: any = await resp.json();
        return res.status(resp.ok ? 200 : 400).json({
          success: resp.ok,
          bridge: 'oanda',
          pnl: Number(json?.orderFillTransaction?.pl) || 0,
          error: resp.ok ? undefined : json?.errorMessage || 'Failed to close OANDA trade',
        });
      } catch {
        return res.status(502).json({ success: false, error: 'OANDA close timeout' });
      }
    }

    if (cfg.metaApiConfigured) {
      try {
        const resp = await fetch(
          `${cfg.metaApiBaseUrl}/users/current/accounts/${encodeURIComponent(cfg.metaApiAccountId)}/trade`,
          {
            method: 'POST',
            headers: { 'auth-token': cfg.metaApiToken, 'Content-Type': 'application/json' },
            body: JSON.stringify({ actionType: 'POSITION_CLOSE_ID', positionId: cleanId }),
            signal: AbortSignal.timeout(6000),
          }
        );
        return res.status(resp.ok ? 200 : 400).json({ success: resp.ok, bridge: 'metaapi' });
      } catch {
        return res.status(502).json({ success: false, error: 'MetaApi close timeout' });
      }
    }

    return res.status(400).json({ success: false, error: 'No cloud broker configured' });
  });

  router.get('/closed-trades', async (_req, res) => {
    const cfg = getBrokerServerConfig();
    if (cfg.oandaConfigured) {
      try {
        const resp = await fetch(
          `${cfg.oandaBaseUrl}/v3/accounts/${encodeURIComponent(cfg.oandaAccountId)}/trades?state=CLOSED&count=30`,
          {
            headers: { Authorization: `Bearer ${cfg.oandaKey}` },
            signal: AbortSignal.timeout(6000),
          }
        );
        if (resp.ok) {
          const data: any = await resp.json();
          const trades = Array.isArray(data?.trades)
            ? data.trades.map((t: any) => ({
                brokerId: `oanda-${t.id}`,
                ticker: String(t.instrument || '').replace('_', '/'),
                direction: Number(t.initialUnits) >= 0 ? 'LONG' : 'SHORT',
                lots:
                  Number(
                    (
                      Math.abs(Number(t.initialUnits) || 0) /
                      (String(t.instrument).startsWith('XAU') ? 100 : 100000)
                    ).toFixed(2)
                  ) || 0.01,
                entryPrice: Number(t.price) || 0,
                exitPrice: Number(t.averageClosePrice || t.price) || 0,
                pnl: Math.round((Number(t.realizedPL) || 0) * 100) / 100,
                closedAt: t.closeTime || new Date().toISOString(),
                broker: 'OANDA',
              }))
            : [];
          return res.json({ success: true, bridge: 'oanda', trades });
        }
      } catch {
        // fall through to daemon trades
      }
    }

    const trades = deps
      .getDaemonClosedTrades()
      .slice(0, 30)
      .map((t) => ({
        brokerId: t.id,
        ticker: t.symbol,
        direction: t.type === 'BUY' ? 'LONG' : 'SHORT',
        lots: t.lots,
        entryPrice: t.openPrice,
        exitPrice: t.closePrice,
        pnl: t.pnl,
        closedAt: t.closedAt,
        broker: '24/7 Server Engine',
      }));
    return res.json({ success: true, bridge: 'daemon', trades });
  });

  return router;
}
