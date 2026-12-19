import { doc, getDoc, onSnapshot, setDoc, Unsubscribe } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase.ts';

export const CLOUD_TRADING_HYDRATED_EVENT = 'mullah-cloud-trading-hydrated';
export const PINE_SCRIPTS_HYDRATED_EVENT = 'njia-pine-scripts-hydrated';
export const CHART_DRAWINGS_HYDRATED_EVENT = 'njia-chart-drawings-hydrated';
export const PINE_BRIDGE_HYDRATED_EVENT = 'njia-pine-bridge-hydrated';
export const GOLD_SCALPER_HYDRATED_EVENT = 'njia-gold-scalper-hydrated';
export const GOLD_OPTIONS_HYDRATED_EVENT = 'njia-gold-options-hydrated';

const SCORECARD_KEY = 'mullah_signal_scorecard_v1';
const PAPER_BALANCE_KEY = 'njia_paper_balance';
const PAPER_POSITIONS_KEY = 'njia_paper_positions';
const PAPER_TRADES_KEY = 'njia_paper_trades';
const CUSTOM_BOTS_KEY = 'njia_custom_scalping_eas';
const PINE_SCRIPTS_KEY = 'njia_active_pine_scripts';
const CHART_DRAWINGS_KEY = 'njia_chart_drawings';
const PINE_BRIDGE_CONFIG_KEY = 'njia_pine_bridge_config';
const GOLD_PARAMS_KEY = 'njia_gold_scalper_params_v4';
const GOLD_TRADES_KEY = 'njia_gold_scalper_history_v1';
const GOLD_POSITIONS_KEY = 'njia_gold_scalper_positions_v1';
const GOLD_OPTIONS_HISTORY_KEY = 'njia_gold_options_history_v1';

const GOLD_PARAM_ALLOWLIST = [
  'goldSymbol', 'fastEMA', 'slowEMA', 'rsiPeriod', 'buyRSI', 'sellRSI',
  'atrPeriod', 'stopLossATR', 'takeProfitATR', 'basketProfitPercent',
  'requireAllTradesProfitable', 'useTrailingStop', 'trailingATR',
  'useBreakEven', 'breakEvenTriggerR', 'riskPercent', 'portfolioRiskCapPercent',
  'maxDailyLossPercent', 'maxTotalPositions', 'maxPositionsPerSymbol',
  'maxEntriesPerSignal', 'maxSpreadPoints', 'cooldownSeconds', 'sessionMode',
  'entryMode', 'useNewsGuard', 'cycleLockUntilFlat', 'basketCloseMode',
  'instantAllGreenMinDollars', 'minAdxTrend', 'requireHtfTrend',
  'maxConsecutiveLosses', 'circuitBreakerMinutes', 'commissionPerLotDollars',
  'slippagePoints', 'lotSizingMode', 'baseLotSize', 'profitStepDollars',
  'maxLotSize', 'basketProfitPerLotDollars', 'useBasketTrailing',
  'basketTrailKeepPercent', 'maxEmaExtensionATR', 'maxCycleHoldMinutes',
  'closeOnHtfFlip', 'magicNumber',
] as const;

let pushTimer: ReturnType<typeof setTimeout> | null = null;
let lastHydratedUid: string | null = null;
let activeUnsubscribe: Unsubscribe | null = null;
let lastPushedUpdatedAt = '';

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function readJsonArray<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function readSanitizedBridgeConfig(): Record<string, unknown> | undefined {
  try {
    const raw = localStorage.getItem(PINE_BRIDGE_CONFIG_KEY);
    if (!raw) return undefined;
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object') return undefined;
    const watchlist = Array.isArray(obj.watchlist)
      ? obj.watchlist.map((x: unknown) => String(x || '').trim().toUpperCase()).filter(Boolean).slice(0, 20)
      : [];
    const secNum = Number(obj.scannerIntervalSec);
    const scannerIntervalSec =
      Number.isFinite(secNum) && secNum >= 15 && secNum <= 600 ? Math.round(secNum) : 60;
    return {
      autoPaperEnabled: Boolean(obj.autoPaperEnabled),
      autoAlertEnabled: obj.autoAlertEnabled === undefined ? true : Boolean(obj.autoAlertEnabled),
      scannerIntervalSec,
      watchlist,
    };
  } catch {
    return undefined;
  }
}

function readSanitizedGoldParams(): Record<string, unknown> | undefined {
  try {
    const raw = localStorage.getItem(GOLD_PARAMS_KEY);
    if (!raw) return undefined;
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
    const sanitized: Record<string, unknown> = {};
    for (const key of GOLD_PARAM_ALLOWLIST) {
      if (!(key in obj)) continue;
      const val = (obj as Record<string, unknown>)[key];
      if (val === undefined || val === null) continue;
      if (key === 'goldSymbol') {
        const sym = String(val).trim().toUpperCase().slice(0, 16);
        if (sym.length > 0) sanitized.goldSymbol = sym;
      } else if (key === 'fastEMA') {
        const n = Number(val);
        if (Number.isFinite(n)) sanitized.fastEMA = Math.max(1, Math.min(100, Math.round(n)));
      } else if (key === 'slowEMA') {
        const n = Number(val);
        if (Number.isFinite(n)) sanitized.slowEMA = Math.max(2, Math.min(300, Math.round(n)));
      } else if (key === 'magicNumber') {
        const n = Number(val);
        if (Number.isFinite(n)) sanitized.magicNumber = Math.max(0, Math.min(99999999, Math.round(n)));
      } else if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'string') {
        if (typeof val === 'number' && !Number.isFinite(val)) continue;
        sanitized[key] = val;
      }
    }
    return Object.keys(sanitized).length > 0 ? sanitized : undefined;
  } catch {
    return undefined;
  }
}

function mergeByDate<T extends { date?: string; savedAt?: string }>(cloudArr: T[], localArr: T[], limit: number): T[] {
  const byDate = new Map<string, T>();
  for (const item of [...cloudArr, ...localArr]) {
    if (!item || typeof item !== 'object' || typeof item.date !== 'string') continue;
    const prev = byDate.get(item.date);
    if (!prev || String(item.savedAt || '') >= String(prev.savedAt || '')) {
      byDate.set(item.date, item);
    }
  }
  return Array.from(byDate.values())
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, limit);
}

function mergeById<T extends { id?: string; ticket?: number }>(cloudArr: T[], localArr: T[], limit: number): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of [...localArr, ...cloudArr]) {
    const id = item?.id ? String(item.id) : item?.ticket !== undefined ? `ticket_${item.ticket}` : '';
    if (id) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

function applyCloudTradingSnapshot(data: Record<string, unknown>, preferRemote = false): void {
  if (typeof data.paperBalance === 'number') {
    if (preferRemote || !localStorage.getItem(PAPER_BALANCE_KEY) || data.paperBalance !== 10000) {
      localStorage.setItem(PAPER_BALANCE_KEY, String(data.paperBalance));
    }
  }

  if (Array.isArray(data.paperPositions)) {
    const localPos = readJsonArray<Record<string, unknown>>(PAPER_POSITIONS_KEY);
    const mergedPos = preferRemote
      ? data.paperPositions.slice(0, 100)
      : mergeById(data.paperPositions, localPos, 100);
    localStorage.setItem(PAPER_POSITIONS_KEY, JSON.stringify(mergedPos));
  }

  if (Array.isArray(data.closedTrades)) {
    const localTrades = readJsonArray<Record<string, unknown>>(PAPER_TRADES_KEY);
    const mergedTrades = mergeById(data.closedTrades, localTrades, 200);
    localStorage.setItem(PAPER_TRADES_KEY, JSON.stringify(mergedTrades));
  }

  if (Array.isArray(data.trackedSignals)) {
    const localSigs = readJsonArray<Record<string, unknown>>(SCORECARD_KEY);
    const mergedSigs = mergeById(data.trackedSignals, localSigs, 120);
    localStorage.setItem(SCORECARD_KEY, JSON.stringify(mergedSigs));
  }

  if (Array.isArray(data.customBots)) {
    const localBots = readJsonArray<Record<string, unknown>>(CUSTOM_BOTS_KEY);
    const mergedBots = mergeById(data.customBots, localBots, 40);
    localStorage.setItem(CUSTOM_BOTS_KEY, JSON.stringify(mergedBots));
  }

  let pineUpdated = false;
  if (Array.isArray(data.pineScripts)) {
    const localScripts = readJsonArray<Record<string, unknown>>(PINE_SCRIPTS_KEY);
    const mergedScripts = preferRemote
      ? data.pineScripts.slice(0, 30)
      : mergeById(data.pineScripts, localScripts, 30);
    localStorage.setItem(PINE_SCRIPTS_KEY, JSON.stringify(mergedScripts));
    pineUpdated = true;
  }

  let drawingsUpdated = false;
  if (Array.isArray(data.chartDrawings)) {
    const localDrawings = readJsonArray<Record<string, unknown>>(CHART_DRAWINGS_KEY);
    const mergedDrawings = preferRemote
      ? data.chartDrawings.slice(0, 120)
      : mergeById(data.chartDrawings, localDrawings, 120);
    localStorage.setItem(CHART_DRAWINGS_KEY, JSON.stringify(mergedDrawings));
    drawingsUpdated = true;
  }

  let bridgeUpdated = false;
  if (data.pineBridgeConfig && typeof data.pineBridgeConfig === 'object') {
    if (preferRemote || !localStorage.getItem(PINE_BRIDGE_CONFIG_KEY)) {
      localStorage.setItem(PINE_BRIDGE_CONFIG_KEY, JSON.stringify(data.pineBridgeConfig));
      bridgeUpdated = true;
    }
  }

  let goldUpdated = false;
  if (data.goldScalperParams && typeof data.goldScalperParams === 'object') {
    if (preferRemote || !localStorage.getItem(GOLD_PARAMS_KEY)) {
      localStorage.setItem(GOLD_PARAMS_KEY, JSON.stringify(data.goldScalperParams));
      goldUpdated = true;
    }
  }

  if (Array.isArray(data.goldScalperTrades)) {
    const localGoldTrades = readJsonArray<Record<string, unknown>>(GOLD_TRADES_KEY);
    const mergedGoldTrades = mergeById(data.goldScalperTrades, localGoldTrades, 150);
    localStorage.setItem(GOLD_TRADES_KEY, JSON.stringify(mergedGoldTrades));
    goldUpdated = true;
  }

  if (Array.isArray(data.goldScalperPositions)) {
    const localGoldPos = readJsonArray<Record<string, unknown>>(GOLD_POSITIONS_KEY);
    const mergedGoldPos = preferRemote
      ? data.goldScalperPositions.slice(0, 30)
      : mergeById(data.goldScalperPositions, localGoldPos, 30);
    localStorage.setItem(GOLD_POSITIONS_KEY, JSON.stringify(mergedGoldPos));
    goldUpdated = true;
  }

  let goldOptionsUpdated = false;
  if (Array.isArray(data.goldOptionsHistory)) {
    const localOpts = readJsonArray<Record<string, unknown>>(GOLD_OPTIONS_HISTORY_KEY);
    const mergedOpts = preferRemote
      ? data.goldOptionsHistory.slice(0, 120)
      : mergeByDate(data.goldOptionsHistory, localOpts, 120);
    localStorage.setItem(GOLD_OPTIONS_HISTORY_KEY, JSON.stringify(mergedOpts));
    goldOptionsUpdated = true;
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CLOUD_TRADING_HYDRATED_EVENT));
    window.dispatchEvent(new CustomEvent('mullah-signal-scorecard-updated'));
    window.dispatchEvent(new CustomEvent('njia-paper-positions-updated'));
    if (pineUpdated) window.dispatchEvent(new CustomEvent(PINE_SCRIPTS_HYDRATED_EVENT));
    if (drawingsUpdated) window.dispatchEvent(new CustomEvent(CHART_DRAWINGS_HYDRATED_EVENT));
    if (bridgeUpdated) window.dispatchEvent(new CustomEvent(PINE_BRIDGE_HYDRATED_EVENT));
    if (goldUpdated) window.dispatchEvent(new CustomEvent(GOLD_SCALPER_HYDRATED_EVENT));
    if (goldOptionsUpdated) window.dispatchEvent(new CustomEvent(GOLD_OPTIONS_HYDRATED_EVENT));
  }
}

export async function hydrateTradingCloudState(uid: string): Promise<boolean> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return false;
  if (lastHydratedUid === uid && activeUnsubscribe) return true;

  if (activeUnsubscribe) {
    activeUnsubscribe();
    activeUnsubscribe = null;
  }

  const docPath = `users/${uid}/trading/state`;
  try {
    const ref = doc(db, 'users', uid, 'trading', 'state');
    const snap = await getDoc(ref);

    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      applyCloudTradingSnapshot(data, false);
    } else {
      await pushTradingCloudStateNow(uid);
    }

    // Real-time cross-device sync via onSnapshot
    activeUnsubscribe = onSnapshot(
      ref,
      (liveSnap) => {
        if (!liveSnap.exists() || liveSnap.metadata.hasPendingWrites) return;
        const liveData = liveSnap.data() as Record<string, unknown>;
        if (typeof liveData.updatedAt === 'string' && liveData.updatedAt === lastPushedUpdatedAt) {
          return;
        }
        applyCloudTradingSnapshot(liveData, true);
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, docPath);
      }
    );

    lastHydratedUid = uid;
    return true;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }
}

export async function pushTradingCloudStateNow(explicitUid?: string): Promise<void> {
  const uid = explicitUid || auth.currentUser?.uid;
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;

  const docPath = `users/${uid}/trading/state`;
  const rawBal = localStorage.getItem(PAPER_BALANCE_KEY);
  const paperBalance = rawBal ? Math.max(0, Number(parseFloat(rawBal) || 10000)) : 10000;

  // Strip non-serializable functions from customBots if any exist
  const customBots = readJsonArray<Record<string, unknown>>(CUSTOM_BOTS_KEY)
    .slice(0, 40)
    .map(({ generateMql5Code: _fn, ...rest }) => rest);

  const pineScripts = readJsonArray<Record<string, unknown>>(PINE_SCRIPTS_KEY).slice(0, 30);
  const chartDrawings = readJsonArray<Record<string, unknown>>(CHART_DRAWINGS_KEY).slice(0, 120);
  const pineBridgeConfig = readSanitizedBridgeConfig();
  const goldScalperParams = readSanitizedGoldParams();
  const goldScalperTrades = readJsonArray<Record<string, unknown>>(GOLD_TRADES_KEY).slice(0, 150);
  const goldScalperPositions = readJsonArray<Record<string, unknown>>(GOLD_POSITIONS_KEY).slice(0, 30);
  const goldOptionsHistory = readJsonArray<Record<string, unknown>>(GOLD_OPTIONS_HISTORY_KEY)
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .slice(0, 120);

  const updatedAt = new Date().toISOString().slice(0, 64);
  lastPushedUpdatedAt = updatedAt;

  const payload = stripUndefinedDeep({
    uid,
    paperBalance,
    paperPositions: readJsonArray(PAPER_POSITIONS_KEY).slice(0, 100),
    closedTrades: readJsonArray(PAPER_TRADES_KEY).slice(0, 200),
    trackedSignals: readJsonArray(SCORECARD_KEY).slice(0, 120),
    customBots,
    pineScripts,
    chartDrawings,
    ...(pineBridgeConfig ? { pineBridgeConfig } : {}),
    ...(goldScalperParams ? { goldScalperParams } : {}),
    goldScalperTrades,
    goldScalperPositions,
    goldOptionsHistory,
    updatedAt,
  });

  try {
    const ref = doc(db, 'users', uid, 'trading', 'state');
    await setDoc(ref, payload, { merge: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export function scheduleTradingCloudPush(): void {
  if (!auth.currentUser) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTradingCloudStateNow().catch(() => {});
  }, 1200);
}

export function resetTradingCloudSession(): void {
  lastHydratedUid = null;
  lastPushedUpdatedAt = '';
  if (activeUnsubscribe) {
    activeUnsubscribe();
    activeUnsubscribe = null;
  }
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
}
