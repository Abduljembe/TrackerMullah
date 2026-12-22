/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Lightweight Charts candlestick renderer for MT5 Terminal synced bars
 */

import React, { useEffect, useRef } from 'react';
import {
  createChart,
  CandlestickSeries,
  LineSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from 'lightweight-charts';

export interface Mt5ChartCandle {
  time?: number;
  timeLabel?: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface Mt5ChartPositionLine {
  ticket: number;
  type: 'BUY' | 'SELL';
  openPrice: number;
  sl: number;
  tp: number;
}

interface Mt5CandleChartProps {
  candles: Mt5ChartCandle[];
  positions: Mt5ChartPositionLine[];
  symbol: string;
  timeframe: string;
  sourceLabel: string;
  height?: number;
}

function calcEma(values: number[], period: number): Array<number | null> {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: Array<number | null> = [];
  let prev = values[0];
  for (let i = 0; i < values.length; i++) {
    prev = i === 0 ? values[i] : values[i] * k + prev * (1 - k);
    out.push(i >= period - 1 ? Number(prev.toFixed(3)) : null);
  }
  return out;
}

export const Mt5CandleChart: React.FC<Mt5CandleChartProps> = ({
  candles,
  positions,
  symbol,
  timeframe,
  sourceLabel,
  height = 380,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const fastEmaRef = useRef<ISeriesApi<'Line'> | null>(null);
  const slowEmaRef = useRef<ISeriesApi<'Line'> | null>(null);
  const priceLinesRef = useRef<Array<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']>>>([]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      height,
      layout: {
        background: { type: ColorType.Solid, color: '#060c18' },
        textColor: '#94a3b8',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(30, 41, 59, 0.45)' },
        horzLines: { color: 'rgba(30, 41, 59, 0.45)' },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: {
        borderColor: 'rgba(30, 41, 59, 0.8)',
      },
      timeScale: {
        borderColor: 'rgba(30, 41, 59, 0.8)',
        timeVisible: true,
        secondsVisible: false,
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#f43f5e',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#f43f5e',
    });

    const fastEma = chart.addSeries(LineSeries, {
      color: '#0df2c9',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const slowEma = chart.addSeries(LineSeries, {
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    fastEmaRef.current = fastEma;
    slowEmaRef.current = slowEma;

    const observer = new ResizeObserver(() => {
      if (containerRef.current && chartRef.current) {
        chartRef.current.applyOptions({ width: containerRef.current.clientWidth });
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      fastEmaRef.current = null;
      slowEmaRef.current = null;
      priceLinesRef.current = [];
    };
  }, [height]);

  useEffect(() => {
    const cs = candleSeriesRef.current;
    const fEma = fastEmaRef.current;
    const sEma = slowEmaRef.current;
    if (!cs || !fEma || !sEma || candles.length === 0) return;

    const nowSec = Math.floor(Date.now() / 1000);
    const seen = new Set<number>();
    const normalized = candles
      .map((c, idx) => {
        const baseTime =
          typeof c.time === 'number' && Number.isFinite(c.time) && c.time > 1_000_000_000
            ? Math.floor(c.time)
            : nowSec - (candles.length - idx) * 300;
        let t = baseTime;
        while (seen.has(t)) t += 1;
        seen.add(t);
        return {
          time: t as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        };
      })
      .sort((a, b) => Number(a.time) - Number(b.time));

    cs.setData(normalized);

    const closes = normalized.map((n) => n.close);
    const ema8 = calcEma(closes, 8);
    const ema21 = calcEma(closes, 21);

    fEma.setData(
      normalized
        .map((n, i) => (ema8[i] !== null ? { time: n.time, value: ema8[i] as number } : null))
        .filter((pt): pt is { time: Time; value: number } => pt !== null)
    );
    sEma.setData(
      normalized
        .map((n, i) => (ema21[i] !== null ? { time: n.time, value: ema21[i] as number } : null))
        .filter((pt): pt is { time: Time; value: number } => pt !== null)
    );

    // Refresh open position lines
    for (const pl of priceLinesRef.current) {
      try {
        cs.removePriceLine(pl);
      } catch {
        // ignore stale line
      }
    }
    priceLinesRef.current = [];

    for (const p of positions.slice(0, 6)) {
      if (p.openPrice > 0) {
        priceLinesRef.current.push(
          cs.createPriceLine({
            price: p.openPrice,
            color: p.type === 'BUY' ? '#10b981' : '#f43f5e',
            lineWidth: 1,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: `${p.type} #${p.ticket}`,
          })
        );
      }
      if (p.sl > 0) {
        priceLinesRef.current.push(
          cs.createPriceLine({
            price: p.sl,
            color: '#f97316',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: `SL #${p.ticket}`,
          })
        );
      }
      if (p.tp > 0) {
        priceLinesRef.current.push(
          cs.createPriceLine({
            price: p.tp,
            color: '#0df2c9',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: `TP #${p.ticket}`,
          })
        );
      }
    }

    chartRef.current?.timeScale().fitContent();
  }, [candles, positions]);

  return (
    <div className="rounded-2xl bg-[#060c18] border border-[#172642] overflow-hidden">
      <div className="px-4 py-2.5 border-b border-[#142036] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-xs font-mono">
          <span className="font-bold text-white">{symbol}</span>
          <span className="text-slate-400">{timeframe}</span>
          <span className="text-[#0df2c9]">EMA 8</span>
          <span className="text-amber-400">EMA 21</span>
        </div>
        <span className="text-[11px] font-mono text-slate-400">{sourceLabel}</span>
      </div>
      {candles.length === 0 ? (
        <div className="h-[320px] flex items-center justify-center text-xs font-mono text-slate-400 px-4 text-center">
          Waiting for candles from your MT5 bridge or live feed...
        </div>
      ) : (
        <div ref={containerRef} className="w-full" />
      )}
    </div>
  );
};
