import { Candle, Timeframe } from './stockCandles.ts';
import { ActivePineScript, PineLatestSignal, compileAndRunPineScript } from './pineScriptEngine.ts';
import { openPaperTradeFromSignal, getAssetPriceDigits, inferAssetMarket } from './paperTradeManager.ts';
import { scheduleTradingCloudPush } from './tradingCloudSync.ts';

export const PINE_BRIDGE_CONFIG_KEY = 'njia_pine_bridge_config';
export const PINE_AUTO_EXEC_LOG_KEY = 'njia_pine_auto_exec_log';
export const PINE_BRIDGE_UPDATED_EVENT = 'njia-pine-bridge-updated';

export interface PineBridgeConfig {
  autoPaperEnabled: boolean;
  autoAlertEnabled: boolean;
  scannerIntervalSec: number;
  watchlist: string[];
}

export interface PineScannerHit {
  id: string;
  ticker: string;
  timeframe: Timeframe;
  scriptId: string;
  scriptName: string;
  action: 'BUY' | 'SELL' | 'EXIT';
  price: number;
  stopLoss?: number;
  takeProfit?: number;
  barTime: number;
  isFreshBar: boolean;
  text: string;
  detectedAt: string;
}

export const DEFAULT_SCANNER_WATCHLIST = [
  'XAU/USD',
  'EUR/USD',
  'GBP/JPY',
  'GBP/USD',
  'USD/JPY',
  'NAS100',
  'BTC/USD',
  'ETH/USD',
];

export const DEFAULT_PINE_BRIDGE_CONFIG: PineBridgeConfig = {
  autoPaperEnabled: false,
  autoAlertEnabled: true,
  scannerIntervalSec: 60,
  watchlist: DEFAULT_SCANNER_WATCHLIST,
};

export function sanitizePineBridgeConfig(raw: unknown): PineBridgeConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawList = Array.isArray(obj.watchlist)
    ? obj.watchlist
        .map((x) => String(x || '').trim().toUpperCase())
        .filter(Boolean)
        .slice(0, 20)
    : DEFAULT_SCANNER_WATCHLIST;

  const rawSec = Number(obj.scannerIntervalSec);
  const scannerIntervalSec =
    Number.isFinite(rawSec) && rawSec >= 15 && rawSec <= 600 ? Math.round(rawSec) : 60;

  return {
    autoPaperEnabled: Boolean(obj.autoPaperEnabled),
    autoAlertEnabled: obj.autoAlertEnabled === undefined ? true : Boolean(obj.autoAlertEnabled),
    scannerIntervalSec,
    watchlist: rawList.length > 0 ? rawList : DEFAULT_SCANNER_WATCHLIST,
  };
}

export function loadPineBridgeConfig(): PineBridgeConfig {
  if (typeof window === 'undefined') return DEFAULT_PINE_BRIDGE_CONFIG;
  try {
    const raw = localStorage.getItem(PINE_BRIDGE_CONFIG_KEY);
    if (!raw) return DEFAULT_PINE_BRIDGE_CONFIG;
    return sanitizePineBridgeConfig(JSON.parse(raw));
  } catch {
    return DEFAULT_PINE_BRIDGE_CONFIG;
  }
}

export function savePineBridgeConfig(cfg: PineBridgeConfig): PineBridgeConfig {
  const clean = sanitizePineBridgeConfig(cfg);
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(PINE_BRIDGE_CONFIG_KEY, JSON.stringify(clean));
      window.dispatchEvent(new CustomEvent(PINE_BRIDGE_UPDATED_EVENT, { detail: clean }));
      scheduleTradingCloudPush();
    } catch {
      // ignore storage errors
    }
  }
  return clean;
}

export function computePineSignalRiskLevels(
  candles: Candle[],
  ticker: string,
  signal: PineLatestSignal
): { stopLoss: number; tp1: number; tp2: number } {
  const market = inferAssetMarket(ticker);
  const digits = getAssetPriceDigits(ticker, market, signal.price);

  // Estimate ATR-14 cleanly for fallback SL/TP when strategy did not specify stop/limit
  const recent = candles.slice(-15);
  let trSum = 0;
  let trCount = 0;
  for (let i = 1; i < recent.length; i++) {
    const cur = recent[i];
    const prev = recent[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    trSum += tr;
    trCount++;
  }
  const atr = trCount > 0 ? trSum / trCount : Math.max(signal.price * 0.005, 0.0005);
  const isBuy = signal.action === 'BUY';

  const slValid =
    typeof signal.stopPrice === 'number' &&
    Number.isFinite(signal.stopPrice) &&
    (isBuy ? signal.stopPrice < signal.price : signal.stopPrice > signal.price);

  const tpValid =
    typeof signal.limitPrice === 'number' &&
    Number.isFinite(signal.limitPrice) &&
    (isBuy ? signal.limitPrice > signal.price : signal.limitPrice < signal.price);

  const stopLoss = Number(
    (slValid ? signal.stopPrice! : isBuy ? signal.price - atr * 1.5 : signal.price + atr * 1.5).toFixed(digits)
  );
  const slDist = Math.max(Math.abs(signal.price - stopLoss), atr * 0.8);
  const tp2 = Number(
    (tpValid ? signal.limitPrice! : isBuy ? signal.price + slDist * 2.2 : signal.price - slDist * 2.2).toFixed(digits)
  );
  const tp1 = Number(((signal.price + tp2) / 2).toFixed(digits));

  return { stopLoss, tp1, tp2 };
}

function readExecLog(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(PINE_AUTO_EXEC_LOG_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function markExecKey(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    const log = readExecLog();
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const pruned: Record<string, number> = {};
    for (const [k, v] of Object.entries(log)) {
      if (typeof v === 'number' && v >= cutoff) pruned[k] = v;
    }
    pruned[key] = Date.now();
    localStorage.setItem(PINE_AUTO_EXEC_LOG_KEY, JSON.stringify(pruned));
  } catch {
    // ignore storage errors
  }
}

export function executePineSignalToPaper(params: {
  ticker: string;
  timeframe: Timeframe;
  candles: Candle[];
  scriptName: string;
  scriptId: string;
  signal: PineLatestSignal;
  forceManual?: boolean;
}): { opened: boolean; reason?: string } {
  const { ticker, timeframe, candles, scriptName, scriptId, signal, forceManual } = params;
  if (signal.action === 'EXIT') {
    return { opened: false, reason: 'Exit signal does not open a new trade' };
  }

  const dedupeKey = `${scriptId}_${ticker.toUpperCase()}_${timeframe}_${signal.barIndex}_${signal.time}_${signal.action}`;
  if (!forceManual) {
    if (!signal.isCurrentOpenBar) {
      return { opened: false, reason: 'Historical bar signal skipped for auto-execution' };
    }
    const log = readExecLog();
    if (log[dedupeKey]) {
      return { opened: false, reason: 'Signal bar already executed' };
    }
  }

  const { stopLoss, tp1, tp2 } = computePineSignalRiskLevels(candles, ticker, signal);

  const res = openPaperTradeFromSignal({
    symbol: ticker,
    name: ticker,
    action: signal.action,
    timeframe,
    spotPrice: signal.price,
    sl: stopLoss,
    tp1,
    tp2,
    strategy: `Pine: ${scriptName}`,
    signalId: dedupeKey,
    confidenceScore: 86,
    forceManual: true, // Bypass the global Radar flag; Pine Auto-Bridge has its own dedicated switch
  });

  if (res.opened && !forceManual) {
    markExecKey(dedupeKey);
  }
  return { opened: res.opened, reason: res.reason };
}

export async function scanWatchlistWithPineScripts(params: {
  watchlist: string[];
  scripts: ActivePineScript[];
  timeframe: Timeframe;
}): Promise<PineScannerHit[]> {
  const active = params.scripts.filter((s) => s.enabled);
  if (active.length === 0 || params.watchlist.length === 0) return [];

  const hits: PineScannerHit[] = [];
  const targets = params.watchlist.slice(0, 12);

  await Promise.all(
    targets.map(async (ticker) => {
      try {
        const res = await fetch(
          `/api/stocks/history?ticker=${encodeURIComponent(ticker)}&timeframe=${encodeURIComponent(params.timeframe)}`
        );
        if (!res.ok) return;
        const json = await res.json();
        const candles: Candle[] = Array.isArray(json?.candles) ? json.candles : [];
        if (candles.length < 25) return;

        for (const script of active) {
          const evalRes = compileAndRunPineScript(script.code, candles, script.inputOverrides);
          if (!evalRes.ok || !evalRes.latestSignal) continue;
          const sig = evalRes.latestSignal;
          if (sig.action === 'EXIT') continue;

          // Include recent signals within last 6 bars, flagging fresh (last 2 bars)
          if (sig.barIndex >= candles.length - 6) {
            const levels = computePineSignalRiskLevels(candles, ticker, sig);
            hits.push({
              id: `${script.id}_${ticker}_${params.timeframe}_${sig.time}_${sig.action}`,
              ticker,
              timeframe: params.timeframe,
              scriptId: script.id,
              scriptName: script.name,
              action: sig.action,
              price: sig.price,
              stopLoss: levels.stopLoss,
              takeProfit: levels.tp2,
              barTime: sig.time,
              isFreshBar: sig.isCurrentOpenBar,
              text: sig.text,
              detectedAt: new Date(sig.time * 1000).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              }),
            });
          }
        }
      } catch {
        // skip unreachable symbol cleanly
      }
    })
  );

  return hits.sort((a, b) => Number(b.isFreshBar) - Number(a.isFreshBar) || b.barTime - a.barTime);
}
