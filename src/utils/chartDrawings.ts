import { scheduleTradingCloudPush } from './tradingCloudSync.ts';

export type DrawingToolMode = 'cursor' | 'hline' | 'trendline' | 'fib' | 'rr_long' | 'rr_short';

export interface ChartDrawingPoint {
  time: number;
  price: number;
}

export interface ChartDrawingItem {
  id: string;
  ticker: string;
  type: 'hline' | 'trendline' | 'fib' | 'rr_long' | 'rr_short';
  p1: ChartDrawingPoint;
  p2?: ChartDrawingPoint;
  stopPrice?: number;
  targetPrice?: number;
  label?: string;
  color?: string;
  createdAt: number;
  alertEnabled?: boolean;
  triggeredAt?: number;
}

export interface DrawingAlertHit {
  drawingId: string;
  ticker: string;
  type: ChartDrawingItem['type'];
  label: string;
  targetPrice: number;
  direction: 'CROSSED_ABOVE' | 'CROSSED_BELOW';
  livePrice: number;
}

export const CHART_DRAWINGS_KEY = 'njia_chart_drawings';
export const CHART_DRAWINGS_UPDATED_EVENT = 'njia-chart-drawings-updated';

export function loadAllChartDrawings(): ChartDrawingItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(CHART_DRAWINGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadChartDrawingsForTicker(ticker: string): ChartDrawingItem[] {
  const clean = ticker.trim().toUpperCase();
  return loadAllChartDrawings().filter((d) => d.ticker?.toUpperCase() === clean);
}

export function saveAllChartDrawings(items: ChartDrawingItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    const capped = items.slice(0, 120);
    localStorage.setItem(CHART_DRAWINGS_KEY, JSON.stringify(capped));
    window.dispatchEvent(new CustomEvent(CHART_DRAWINGS_UPDATED_EVENT));
    scheduleTradingCloudPush();
  } catch {
    // ignore storage errors
  }
}

export function addChartDrawing(item: ChartDrawingItem): ChartDrawingItem[] {
  const current = loadAllChartDrawings();
  const next = [item, ...current].slice(0, 120);
  saveAllChartDrawings(next);
  return next;
}

export function removeChartDrawing(id: string): ChartDrawingItem[] {
  const current = loadAllChartDrawings();
  const next = current.filter((d) => d.id !== id);
  saveAllChartDrawings(next);
  return next;
}

export function clearChartDrawingsForTicker(ticker: string): ChartDrawingItem[] {
  const clean = ticker.trim().toUpperCase();
  const current = loadAllChartDrawings();
  const next = current.filter((d) => d.ticker?.toUpperCase() !== clean);
  saveAllChartDrawings(next);
  return next;
}

export function toggleChartDrawingAlert(id: string): ChartDrawingItem[] {
  const current = loadAllChartDrawings();
  const next = current.map((d) =>
    d.id === id ? { ...d, alertEnabled: d.alertEnabled === false ? true : false } : d
  );
  saveAllChartDrawings(next);
  return next;
}

export function markChartDrawingTriggered(id: string, ts: number = Date.now()): ChartDrawingItem[] {
  const current = loadAllChartDrawings();
  const next = current.map((d) => (d.id === id ? { ...d, triggeredAt: ts } : d));
  saveAllChartDrawings(next);
  return next;
}

export function evaluateDrawingCrossAlert(
  drawings: ChartDrawingItem[],
  prevPrice: number,
  livePrice: number,
  nowTimeSec: number,
  ticker: string,
  nowMs: number = Date.now()
): DrawingAlertHit[] {
  if (!Array.isArray(drawings) || drawings.length === 0) return [];
  if (!(prevPrice > 0) || !(livePrice > 0) || prevPrice === livePrice) return [];

  const cleanTicker = ticker.trim().toUpperCase();
  const hits: DrawingAlertHit[] = [];
  const cooldownMs = 5 * 60 * 1000;
  const digits = livePrice < 10 ? 4 : livePrice >= 100 ? 2 : 3;

  const checkCross = (target: number): 'CROSSED_ABOVE' | 'CROSSED_BELOW' | null => {
    if (!Number.isFinite(target) || target <= 0) return null;
    if (prevPrice < target && livePrice >= target) return 'CROSSED_ABOVE';
    if (prevPrice > target && livePrice <= target) return 'CROSSED_BELOW';
    return null;
  };

  for (const d of drawings) {
    if (d.ticker?.toUpperCase() !== cleanTicker) continue;
    if (d.alertEnabled === false) continue;
    if (typeof d.triggeredAt === 'number' && nowMs - d.triggeredAt < cooldownMs) continue;

    if (d.type === 'hline') {
      const cross = checkCross(d.p1.price);
      if (cross) {
        hits.push({
          drawingId: d.id,
          ticker: d.ticker,
          type: 'hline',
          label: d.label || `H-Line ${d.p1.price.toFixed(digits)}`,
          targetPrice: d.p1.price,
          direction: cross,
          livePrice,
        });
      }
    } else if (d.type === 'trendline' && d.p2 && d.p2.time !== d.p1.time) {
      const slope = (d.p2.price - d.p1.price) / (d.p2.time - d.p1.time);
      const projPrice = d.p1.price + slope * (nowTimeSec - d.p1.time);
      const cross = checkCross(projPrice);
      if (cross) {
        hits.push({
          drawingId: d.id,
          ticker: d.ticker,
          type: 'trendline',
          label: `Trendline @ ${projPrice.toFixed(digits)}`,
          targetPrice: projPrice,
          direction: cross,
          livePrice,
        });
      }
    } else if (d.type === 'fib' && d.p2) {
      const low = Math.min(d.p1.price, d.p2.price);
      const high = Math.max(d.p1.price, d.p2.price);
      const span = high - low;
      if (span > 0) {
        const keyRatios = [
          { r: 0.618, name: 'Fib 61.8%' },
          { r: 0.5, name: 'Fib 50.0%' },
          { r: 0.382, name: 'Fib 38.2%' },
        ];
        for (const kr of keyRatios) {
          const levelPrice = high - span * kr.r;
          const cross = checkCross(levelPrice);
          if (cross) {
            hits.push({
              drawingId: d.id,
              ticker: d.ticker,
              type: 'fib',
              label: `${kr.name} (${levelPrice.toFixed(digits)})`,
              targetPrice: levelPrice,
              direction: cross,
              livePrice,
            });
            break;
          }
        }
      }
    } else if (d.type === 'rr_long' || d.type === 'rr_short') {
      if (typeof d.targetPrice === 'number') {
        const tpCross = checkCross(d.targetPrice);
        if (tpCross) {
          hits.push({
            drawingId: d.id,
            ticker: d.ticker,
            type: d.type,
            label: `Drawn TP (${d.targetPrice.toFixed(digits)})`,
            targetPrice: d.targetPrice,
            direction: tpCross,
            livePrice,
          });
          continue;
        }
      }
      if (typeof d.stopPrice === 'number') {
        const slCross = checkCross(d.stopPrice);
        if (slCross) {
          hits.push({
            drawingId: d.id,
            ticker: d.ticker,
            type: d.type,
            label: `Drawn SL (${d.stopPrice.toFixed(digits)})`,
            targetPrice: d.stopPrice,
            direction: slCross,
            livePrice,
          });
        }
      }
    }
  }

  return hits;
}
