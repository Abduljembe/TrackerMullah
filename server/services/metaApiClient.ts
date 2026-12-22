/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Server-side MetaApi Cloud MT5 Client (zero browser exposure, zero PC needed).
 * Connects Backend -> MetaApi Cloud MT5 -> Broker Server (e.g. JustMarkets),
 * so every order opened or closed here appears instantly in the MT5 mobile app.
 */

import type { Mt5LivePositionSnapshot } from '../routes/brokerRoutes.ts';

export interface MetaApiAccountMeta {
  accountId: string;
  region: string;
  login: string;
  server: string;
  platform: string;
  state: string;
  connectionStatus: string;
  tradeMode: 'DEMO' | 'LIVE' | 'UNKNOWN';
}

export interface MetaApiSnapshot {
  meta: MetaApiAccountMeta;
  balance: number;
  equity: number;
  currency: string;
  bid: number;
  ask: number;
  spreadPoints: number;
  positions: Mt5LivePositionSnapshot[];
}

export interface MetaApiTradeResult {
  ok: boolean;
  numericCode: number;
  stringCode: string;
  message: string;
  orderId: string;
  positionId: string;
}

const REGION_CACHE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 10_000;
const PROVISIONING_BASE_URL = 'https://mt-provisioning-api-v1.agiliumtrade.ai';

let cachedMeta: { key: string; meta: MetaApiAccountMeta; fetchedAt: number } | null = null;

function readConfig(): { token: string; accountId: string; regionOverride: string } {
  return {
    token: (process.env.METAAPI_TOKEN || '').trim(),
    accountId: (process.env.METAAPI_ACCOUNT_ID || '').trim(),
    regionOverride: (process.env.METAAPI_REGION || '').trim().toLowerCase(),
  };
}

function isSafeAccountId(id: string): boolean {
  return /^[a-zA-Z0-9-]{8,80}$/.test(id);
}

function isSafeRegion(region: string): boolean {
  return /^[a-z0-9-]{3,32}$/.test(region);
}

function isSafeSymbol(symbol: string): boolean {
  return /^[A-Za-z0-9._-]{1,20}$/.test(symbol);
}

function buildClientBaseUrl(region: string): string {
  const safeRegion = isSafeRegion(region) ? region : 'new-york';
  return `https://mt-client-api-v1.${safeRegion}.agiliumtrade.ai`;
}

function detectTradeMode(serverName: string, accountType?: string): 'DEMO' | 'LIVE' | 'UNKNOWN' {
  const combined = `${serverName} ${accountType || ''}`.toUpperCase();
  if (combined.includes('DEMO') || combined.includes('TRIAL') || combined.includes('PRACTICE')) return 'DEMO';
  if (combined.includes('LIVE') || combined.includes('REAL')) return 'LIVE';
  return 'UNKNOWN';
}

export function isMetaApiConfigured(): boolean {
  const { token, accountId } = readConfig();
  return Boolean(token && accountId && isSafeAccountId(accountId));
}

function extractSafeError(status: number, bodyText: string): string {
  if (status === 401 || status === 403) {
    return 'MetaApi rejected the token or account ID (check METAAPI_TOKEN and METAAPI_ACCOUNT_ID in Settings > Secrets).';
  }
  if (status === 404) {
    return 'MetaApi account or endpoint not found (verify METAAPI_ACCOUNT_ID and METAAPI_REGION).';
  }
  try {
    const parsed = JSON.parse(bodyText);
    const msg = typeof parsed?.message === 'string' ? parsed.message.trim() : '';
    if (msg) return msg.slice(0, 220);
  } catch {
    // ignore non-JSON body
  }
  return `MetaApi HTTP ${status}`;
}

async function metaApiFetchJson<T>(url: string, token: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'auth-token': token,
      ...(init?.headers || {}),
    },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(extractSafeError(resp.status, text));
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

/**
 * Fetches account metadata & cloud region from MetaApi provisioning API.
 * Caches for 10 minutes per token/account pair to stay light on rate limits.
 */
export async function resolveMetaApiAccountMeta(forceRefresh = false): Promise<MetaApiAccountMeta> {
  const { token, accountId, regionOverride } = readConfig();
  if (!token || !accountId) {
    throw new Error('METAAPI_TOKEN and METAAPI_ACCOUNT_ID are not set in Settings > Secrets.');
  }
  if (!isSafeAccountId(accountId)) {
    throw new Error('METAAPI_ACCOUNT_ID contains invalid characters.');
  }

  const cacheKey = `${accountId}:${regionOverride}`;
  if (!forceRefresh && cachedMeta && cachedMeta.key === cacheKey && Date.now() - cachedMeta.fetchedAt < REGION_CACHE_TTL_MS) {
    return cachedMeta.meta;
  }

  const url = `${PROVISIONING_BASE_URL}/users/current/accounts/${encodeURIComponent(accountId)}`;
  const raw = await metaApiFetchJson<Record<string, any>>(url, token);

  const detectedRegion =
    (isSafeRegion(regionOverride) ? regionOverride : '') ||
    (typeof raw.region === 'string' && isSafeRegion(raw.region.trim().toLowerCase()) ? raw.region.trim().toLowerCase() : '') ||
    'new-york';

  const server = typeof raw.server === 'string' ? raw.server.replace(/[^a-zA-Z0-9 ._:-]/g, '').slice(0, 64) : '';
  const login = raw.login !== undefined ? String(raw.login).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) : '';
  const meta: MetaApiAccountMeta = {
    accountId,
    region: detectedRegion,
    login,
    server,
    platform: typeof raw.platform === 'string' ? raw.platform.toUpperCase().slice(0, 12) : 'MT5',
    state: typeof raw.state === 'string' ? raw.state.toUpperCase().slice(0, 24) : 'UNKNOWN',
    connectionStatus: typeof raw.connectionStatus === 'string' ? raw.connectionStatus.toUpperCase().slice(0, 24) : 'UNKNOWN',
    tradeMode: detectTradeMode(server, typeof raw.type === 'string' ? raw.type : undefined),
  };

  cachedMeta = { key: cacheKey, meta, fetchedAt: Date.now() };
  return meta;
}

/**
 * Pulls live balance, equity, open positions, and current symbol quote directly from MetaApi Cloud.
 */
export async function fetchMetaApiSnapshot(symbol: string, refreshTerminalState = false): Promise<MetaApiSnapshot> {
  const { token } = readConfig();
  const meta = await resolveMetaApiAccountMeta();
  const baseUrl = buildClientBaseUrl(meta.region);
  const qs = refreshTerminalState ? '?refreshTerminalState=true' : '';
  const encodedId = encodeURIComponent(meta.accountId);

  const [infoRaw, positionsRaw, priceRaw] = await Promise.all([
    metaApiFetchJson<Record<string, any>>(`${baseUrl}/users/current/accounts/${encodedId}/account-information${qs}`, token),
    metaApiFetchJson<any[]>(`${baseUrl}/users/current/accounts/${encodedId}/positions${qs}`, token),
    isSafeSymbol(symbol)
      ? metaApiFetchJson<Record<string, any>>(
          `${baseUrl}/users/current/accounts/${encodedId}/symbols/${encodeURIComponent(symbol)}/current-price`,
          token
        ).catch(() => null)
      : Promise.resolve(null),
  ]);

  const positions: Mt5LivePositionSnapshot[] = (Array.isArray(positionsRaw) ? positionsRaw : [])
    .slice(0, 100)
    .filter((p) => p && typeof p === 'object')
    .map((p) => {
      const ticketRaw = Number(p.id);
      const isSell = String(p.type || '').toUpperCase().includes('SELL');
      const openPrice = Number.isFinite(Number(p.openPrice)) ? Number(p.openPrice) : 0;
      const currentPrice = Number.isFinite(Number(p.currentPrice)) ? Number(p.currentPrice) : openPrice;
      const sl = Number.isFinite(Number(p.stopLoss)) ? Number(p.stopLoss) : 0;
      const tp = Number.isFinite(Number(p.takeProfit)) ? Number(p.takeProfit) : 0;
      return {
        ticket: Number.isFinite(ticketRaw) && ticketRaw > 0 ? Math.floor(ticketRaw) : Date.now(),
        symbol: typeof p.symbol === 'string' ? p.symbol.toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 16) : symbol,
        type: isSell ? 'SELL' : 'BUY',
        volume: Number.isFinite(Number(p.volume)) && Number(p.volume) > 0 ? Number(p.volume) : 0.01,
        openPrice,
        currentPrice,
        sl,
        tp,
        trailingSl: sl,
        profit: Number.isFinite(Number(p.profit)) ? Number(p.profit) : 0,
        openTime: typeof p.time === 'string' ? p.time : new Date().toISOString(),
      };
    });

  const bid = Number.isFinite(Number(priceRaw?.bid)) && Number(priceRaw?.bid) > 0 ? Number(priceRaw?.bid) : 0;
  const ask = Number.isFinite(Number(priceRaw?.ask)) && Number(priceRaw?.ask) > 0 ? Number(priceRaw?.ask) : 0;
  const spreadPoints = bid > 0 && ask >= bid ? Math.max(1, Math.round((ask - bid) * 100)) : 0;

  const updatedMeta: MetaApiAccountMeta = {
    ...meta,
    server: typeof infoRaw?.server === 'string' && infoRaw.server ? infoRaw.server.slice(0, 64) : meta.server,
    login: infoRaw?.login ? String(infoRaw.login).slice(0, 32) : meta.login,
    tradeMode: detectTradeMode(
      typeof infoRaw?.server === 'string' ? infoRaw.server : meta.server,
      typeof infoRaw?.type === 'string' ? infoRaw.type : undefined
    ),
  };

  return {
    meta: updatedMeta,
    balance: Number.isFinite(Number(infoRaw?.balance)) ? Number(infoRaw.balance) : 0,
    equity: Number.isFinite(Number(infoRaw?.equity)) ? Number(infoRaw.equity) : 0,
    currency: typeof infoRaw?.currency === 'string' && infoRaw.currency ? infoRaw.currency.toUpperCase().slice(0, 6) : 'USD',
    bid,
    ask,
    spreadPoints,
    positions,
  };
}

/**
 * Executes a real market order or close instruction through MetaApi Cloud MT5.
 * Trades execute directly on the broker server and appear immediately on the MT5 mobile app.
 */
export async function executeMetaApiTrade(params: {
  action: 'BUY' | 'SELL' | 'CLOSE' | 'CLOSE_ALL';
  symbol: string;
  volume?: number;
  sl?: number;
  tp?: number;
  positionId?: string | number;
  comment?: string;
}): Promise<MetaApiTradeResult> {
  const { token } = readConfig();
  const meta = await resolveMetaApiAccountMeta();
  const baseUrl = buildClientBaseUrl(meta.region);
  const url = `${baseUrl}/users/current/accounts/${encodeURIComponent(meta.accountId)}/trade`;

  let body: Record<string, unknown>;
  if (params.action === 'BUY' || params.action === 'SELL') {
    body = {
      actionType: params.action === 'BUY' ? 'ORDER_TYPE_BUY' : 'ORDER_TYPE_SELL',
      symbol: params.symbol,
      volume: Number(params.volume || 0.01),
      ...(params.sl && params.sl > 0 ? { stopLoss: params.sl } : {}),
      ...(params.tp && params.tp > 0 ? { takeProfit: params.tp } : {}),
      comment: (params.comment || 'NjiaFedha Cloud').slice(0, 31),
    };
  } else if (params.action === 'CLOSE') {
    if (!params.positionId) {
      throw new Error('Position ticket ID is required to close via MetaApi.');
    }
    body = {
      actionType: 'POSITION_CLOSE_ID',
      positionId: String(params.positionId),
      comment: 'NjiaFedha Close',
    };
  } else {
    body = {
      actionType: 'POSITIONS_CLOSE_SYMBOL',
      symbol: params.symbol,
      comment: 'NjiaFedha CloseAll',
    };
  }

  const raw = await metaApiFetchJson<Record<string, any>>(url, token, {
    method: 'POST',
    body: JSON.stringify(body),
  });

  const numericCode = Number.isFinite(Number(raw?.numericCode)) ? Math.round(Number(raw.numericCode)) : 0;
  const stringCode = typeof raw?.stringCode === 'string' ? raw.stringCode : '';
  const ok = numericCode === 10009 || numericCode === 10008 || stringCode === 'TRADE_RETCODE_DONE' || stringCode === 'TRADE_RETCODE_PLACED';

  return {
    ok,
    numericCode,
    stringCode,
    message: typeof raw?.message === 'string' && raw.message ? raw.message.slice(0, 220) : stringCode || (ok ? 'Order executed' : 'Order rejected'),
    orderId: raw?.orderId !== undefined ? String(raw.orderId) : '',
    positionId: raw?.positionId !== undefined ? String(raw.positionId) : '',
  };
}

/**
 * Zero-risk connection check for MetaApi Cloud (fetches metadata + live account info without trading).
 */
export async function testMetaApiConnection(symbol: string): Promise<{
  snapshot: MetaApiSnapshot;
  roundTripMs: number;
}> {
  const started = Date.now();
  await resolveMetaApiAccountMeta(true);
  const snapshot = await fetchMetaApiSnapshot(symbol, true);
  return {
    snapshot,
    roundTripMs: Math.max(1, Date.now() - started),
  };
}
