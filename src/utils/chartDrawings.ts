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
