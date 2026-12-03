import React, { useEffect, useRef, useState, useMemo } from 'react';
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  AreaSeries,
  BarSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  IChartApi,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  SeriesMarker,
  Time,
  IPriceLine,
  LineType,
  createSeriesMarkers,
} from 'lightweight-charts';
import {
  Candle,
  Timeframe,
  ALL_TRADINGVIEW_TIMEFRAMES,
  TimeframeOption,
  getTimeframeSeconds,
} from '../../utils/stockCandles.ts';
import { MarketSessionInfo } from '../../utils/marketHours.ts';
import {
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Activity,
  Layers,
  Sliders,
  TrendingUp,
  Tag,
  Trash2,
  ChevronDown,
  Camera,
  Download,
  Copy,
  Check,
  FileSpreadsheet,
  FileCode,
  Share2,
  Play,
  Pause,
  Clock,
  Sparkles,
  Info,
  MousePointer,
  Minus,
  Undo2,
  Target,
  Bell,
  BellOff,
} from 'lucide-react';

import {
  computeRealVolumeProfile,
  detectRealOrderBlocksAndPools,
} from '../../utils/orderFlowEngine.ts';
import {
  ActivePineScript,
  PineRunResult,
  compileAndRunPineScript,
} from '../../utils/pineScriptEngine.ts';
import {
  ChartDrawingItem,
  ChartDrawingPoint,
  DrawingAlertHit,
  DrawingToolMode,
  CHART_DRAWINGS_UPDATED_EVENT,
  addChartDrawing,
  clearChartDrawingsForTicker,
  evaluateDrawingCrossAlert,
  loadChartDrawingsForTicker,
  markChartDrawingTriggered,
  removeChartDrawing,
} from '../../utils/chartDrawings.ts';
import { CHART_DRAWINGS_HYDRATED_EVENT } from '../../utils/tradingCloudSync.ts';
import { playAlertChime } from './PriceAlertsModal.tsx';

export type ChartStyleType = 'candles' | 'hollow' | 'line' | 'area' | 'bars';

interface CandlestickChartProps {
  candles: Candle[];
  currency: string;
  ticker: string;
  timeframe: Timeframe;
  onTimeframeChange?: (tf: Timeframe) => void;
  isMarketLive?: boolean;
  marketSession?: MarketSessionInfo;
  chartType?: 'candlestick' | 'line';
  onChartTypeChange?: (type: 'candlestick' | 'line') => void;
  preferredChartStyle?: ChartStyleType;
  isLiveStreaming?: boolean;
  onToggleLiveStreaming?: () => void;
  currentLivePrice?: number;
  activePineScripts?: ActivePineScript[];
  onOpenPineStudio?: () => void;
  onTogglePineScript?: (id: string) => void;
  onRemovePineScript?: (id: string) => void;
}

interface LegendValues {
  timeLabel: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  change: number;
  changePct: number;
  isBullish: boolean;
  ema20?: number;
  ema50?: number;
  bbUpper?: number;
  bbLower?: number;
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  candles,
  currency,
  ticker,
  timeframe,
  onTimeframeChange,
  isMarketLive = false,
  marketSession,
  preferredChartStyle,
  isLiveStreaming = true,
  onToggleLiveStreaming,
  currentLivePrice,
  activePineScripts = [],
  onOpenPineStudio,
  onTogglePineScript,
  onRemovePineScript,
}) => {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const oscContainerRef = useRef<HTMLDivElement>(null);
  const oscChartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<any, Time> | null>(null);
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<any, Time> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<any, Time> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<any, Time> | null>(null);
  const bbUpperSeriesRef = useRef<ISeriesApi<any, Time> | null>(null);
  const bbLowerSeriesRef = useRef<ISeriesApi<any, Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);

  // Chart configuration state
  const [chartStyle, setChartStyle] = useState<ChartStyleType>(preferredChartStyle || 'candles');
  const [showVolume, setShowVolume] = useState<boolean>(true);
  const [volumeDisplayMode, setVolumeDisplayMode] = useState<'volume' | 'delta'>('volume');
  const [showOrderFlowOverlay, setShowOrderFlowOverlay] = useState<boolean>(false);
  const [showEma20, setShowEma20] = useState<boolean>(false);
  const [showEma50, setShowEma50] = useState<boolean>(false);
  const [showBollinger, setShowBollinger] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [priceLineAlerts, setPriceLineAlerts] = useState<number[]>([]);

  // Interactive Chart Drawing Tools state (persisted per ticker & synced in Firestore)
  const [activeDrawingTool, setActiveDrawingTool] = useState<DrawingToolMode>('cursor');
  const [pendingDrawPoint, setPendingDrawPoint] = useState<ChartDrawingPoint | null>(null);
  const [chartDrawings, setChartDrawings] = useState<ChartDrawingItem[]>(() =>
    loadChartDrawingsForTicker(ticker)
  );
  const [drawAlertsEnabled, setDrawAlertsEnabled] = useState<boolean>(true);
  const [triggeredDrawAlert, setTriggeredDrawAlert] = useState<DrawingAlertHit | null>(null);
  const drawingToolRef = useRef<DrawingToolMode>('cursor');
  const pendingPointRef = useRef<ChartDrawingPoint | null>(null);
  const candlesRef = useRef<Candle[]>(candles);
  const prevLivePriceForDrawRef = useRef<{ ticker: string; price: number } | null>(null);

  useEffect(() => {
    drawingToolRef.current = activeDrawingTool;
  }, [activeDrawingTool]);

  useEffect(() => {
    pendingPointRef.current = pendingDrawPoint;
  }, [pendingDrawPoint]);

  useEffect(() => {
    candlesRef.current = candles;
  }, [candles]);

  useEffect(() => {
    setChartDrawings(loadChartDrawingsForTicker(ticker));
    setPendingDrawPoint(null);
    setTriggeredDrawAlert(null);
  }, [ticker]);

  // Price-to-Drawing Alert Engine: fires audio + banner + Notification + webhook when live price crosses any H-Line, Trendline, Fib, or R:R level
  useEffect(() => {
    if (!currentLivePrice || !(currentLivePrice > 0)) return;
    const prev = prevLivePriceForDrawRef.current;
    if (prev && prev.ticker === ticker && prev.price !== currentLivePrice && drawAlertsEnabled && chartDrawings.length > 0) {
      const nowSec = candles.length > 0 ? candles[candles.length - 1].time : Math.floor(Date.now() / 1000);
      const hits = evaluateDrawingCrossAlert(chartDrawings, prev.price, currentLivePrice, nowSec, ticker);
      if (hits.length > 0) {
        playAlertChime();
        const topHit = hits[0];
        setTriggeredDrawAlert(topHit);
        hits.forEach((h) => markChartDrawingTriggered(h.drawingId));
        setChartDrawings(loadChartDrawingsForTicker(ticker));

        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification(`${ticker} Chart Level Hit`, {
              body: `${topHit.label} ${topHit.direction === 'CROSSED_ABOVE' ? 'crossed above' : 'crossed below'} @ ${topHit.livePrice}`,
            });
          } catch {}
        }

        const tgToken = localStorage.getItem('mullah_tg_token') || '';
        const tgChatId = localStorage.getItem('mullah_tg_chat_id') || '';
        const discordUrl = localStorage.getItem('mullah_discord_webhook') || '';
        const msg = `🔔 *CHART DRAWING ALERT* — #${ticker.replace('/', '')}\n📍 ${topHit.label} (${topHit.direction === 'CROSSED_ABOVE' ? 'Crossed Above ↗️' : 'Crossed Below ↘️'})\n💹 Live Price: \`${topHit.livePrice}\``;
        if (tgToken && tgChatId) {
          fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: tgChatId, text: msg, parse_mode: 'Markdown' }),
          }).catch(() => {});
        }
        if (discordUrl) {
          fetch(discordUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: msg }),
          }).catch(() => {});
        }
      }
    }
    prevLivePriceForDrawRef.current = { ticker, price: currentLivePrice };
  }, [currentLivePrice, ticker, drawAlertsEnabled, chartDrawings, candles]);

  useEffect(() => {
    if (!triggeredDrawAlert) return;
    const t = setTimeout(() => setTriggeredDrawAlert(null), 8500);
    return () => clearTimeout(t);
  }, [triggeredDrawAlert]);

  useEffect(() => {
    const reload = () => setChartDrawings(loadChartDrawingsForTicker(ticker));
    window.addEventListener(CHART_DRAWINGS_UPDATED_EVENT, reload);
    window.addEventListener(CHART_DRAWINGS_HYDRATED_EVENT, reload);
    return () => {
      window.removeEventListener(CHART_DRAWINGS_UPDATED_EVENT, reload);
      window.removeEventListener(CHART_DRAWINGS_HYDRATED_EVENT, reload);
    };
  }, [ticker]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingDrawPoint(null);
        setActiveDrawingTool('cursor');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (preferredChartStyle) {
      setChartStyle(preferredChartStyle);
    }
  }, [preferredChartStyle]);

  // Timeframe dropdown menu state
  const [showTfMenu, setShowTfMenu] = useState<boolean>(false);
  const tfMenuRef = useRef<HTMLDivElement>(null);

  // Extract / Export dropdown menu state
  const [showExportMenu, setShowExportMenu] = useState<boolean>(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Live bar countdown timer (exact seconds remaining in current TradingView bar)
  const [barCountdown, setBarCountdown] = useState<number>(() => {
    const tfSec = getTimeframeSeconds(timeframe);
    const nowSec = Math.floor(Date.now() / 1000);
    return Math.max(1, tfSec - (nowSec % tfSec));
  });

  useEffect(() => {
    const updateCountdown = () => {
      const tfSec = getTimeframeSeconds(timeframe);
      const nowSec = Math.floor(Date.now() / 1000);
      setBarCountdown(Math.max(1, tfSec - (nowSec % tfSec)));
    };
    updateCountdown();
    if (!isMarketLive || !isLiveStreaming) return;
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, [isMarketLive, isLiveStreaming, timeframe]);

  // Close menus on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (tfMenuRef.current && !tfMenuRef.current.contains(e.target as Node)) {
        setShowTfMenu(false);
      }
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Dynamic Hover Legend state
  const latestCandle = candles[candles.length - 1];
  const [legend, setLegend] = useState<LegendValues | null>(null);

  // Sync legend with latest candle when candles change
  useEffect(() => {
    if (!latestCandle) return;
    const change = latestCandle.close - latestCandle.open;
    const changePct = latestCandle.open > 0 ? (change / latestCandle.open) * 100 : 0;
    setLegend({
      timeLabel: latestCandle.fullDate || latestCandle.timeLabel,
      open: latestCandle.open,
      high: latestCandle.high,
      low: latestCandle.low,
      close: latestCandle.close,
      volume: latestCandle.volume,
      change,
      changePct,
      isBullish: change >= 0,
      ema20: latestCandle.ema20,
      ema50: latestCandle.ema50,
      bbUpper: latestCandle.bbUpper,
      bbLower: latestCandle.bbLower,
    });
  }, [candles, latestCandle]);

  // Evaluate active injected Pine Scripts deterministically over current candles
  const evaluatedPineScripts = useMemo(() => {
    return activePineScripts
      .filter((s) => s.enabled)
      .map((script) => ({
        script,
        result: compileAndRunPineScript(script.code, candles, script.inputOverrides),
      }));
  }, [activePineScripts, candles]);

  const hasSubPaneOscillator = useMemo(() => {
    return evaluatedPineScripts.some(
      ({ result }) =>
        result.ok &&
        (result.plots.some((p) => !p.overlay && p.data.length > 0) ||
          result.hlines.some((h) => !h.overlay))
    );
  }, [evaluatedPineScripts]);

  const pineSignature = useMemo(() => {
    return activePineScripts
      .map((s) => `${s.id}:${s.enabled}:${s.updatedAt}:${JSON.stringify(s.inputOverrides || {})}`)
      .join('|');
  }, [activePineScripts]);

  const drawingsSignature = useMemo(() => {
    return chartDrawings.map((d) => `${d.id}:${d.createdAt}`).join('|');
  }, [chartDrawings]);

  // Track previous params to detect if we can do an in-place candle tick / bar rollover update
  const prevTickerRef = useRef(ticker);
  const prevTfRef = useRef(timeframe);
  const prevStyleRef = useRef(chartStyle);
  const prevCandleLenRef = useRef(candles.length);
  const prevLastCandleTimeRef = useRef(candles.length > 0 ? candles[candles.length - 1].time : 0);
  const prevVolModeRef = useRef(volumeDisplayMode);
  const prevObOverlayRef = useRef(showOrderFlowOverlay);
  const prevPineSigRef = useRef(pineSignature);
  const prevDrawSigRef = useRef(drawingsSignature);

  // Main Chart Initialization
  useEffect(() => {
    if (!chartContainerRef.current) return;

    const lastBarTime = candles.length > 0 ? candles[candles.length - 1].time : 0;
    const canIncrementallyUpdate =
      (prevCandleLenRef.current === candles.length && lastBarTime >= prevLastCandleTimeRef.current) ||
      (candles.length === prevCandleLenRef.current + 1 && lastBarTime > prevLastCandleTimeRef.current);

    // Check if this is a live tick or bar rollover update (same ticker, timeframe, style, overlays)
    const isLiveTick =
      chartRef.current &&
      mainSeriesRef.current &&
      prevTickerRef.current === ticker &&
      prevTfRef.current === timeframe &&
      prevStyleRef.current === chartStyle &&
      prevVolModeRef.current === volumeDisplayMode &&
      prevObOverlayRef.current === showOrderFlowOverlay &&
      prevPineSigRef.current === pineSignature &&
      prevDrawSigRef.current === drawingsSignature &&
      activePineScripts.filter((s) => s.enabled).length === 0 &&
      canIncrementallyUpdate &&
      candles.length > 0;

    prevTickerRef.current = ticker;
    prevTfRef.current = timeframe;
    prevStyleRef.current = chartStyle;
    prevVolModeRef.current = volumeDisplayMode;
    prevObOverlayRef.current = showOrderFlowOverlay;
    prevPineSigRef.current = pineSignature;
    prevDrawSigRef.current = drawingsSignature;
    prevCandleLenRef.current = candles.length;
    prevLastCandleTimeRef.current = lastBarTime;

    if (isLiveTick && mainSeriesRef.current) {
      // In-place live series update for zero-flicker TradingView tick & bar rollover animation
      const last = candles[candles.length - 1];
      if (chartStyle === 'line' || chartStyle === 'area') {
        mainSeriesRef.current.update({
          time: last.time as Time,
          value: last.close,
        });
      } else {
        mainSeriesRef.current.update({
          time: last.time as Time,
          open: last.open,
          high: last.high,
          low: last.low,
          close: last.close,
        });
      }
      if (ema20SeriesRef.current && last.ema20 !== undefined) {
        ema20SeriesRef.current.update({ time: last.time as Time, value: last.ema20 });
      }
      if (ema50SeriesRef.current && last.ema50 !== undefined) {
        ema50SeriesRef.current.update({ time: last.time as Time, value: last.ema50 });
      }
      if (bbUpperSeriesRef.current && last.bbUpper !== undefined) {
        bbUpperSeriesRef.current.update({ time: last.time as Time, value: last.bbUpper });
      }
      if (bbLowerSeriesRef.current && last.bbLower !== undefined) {
        bbLowerSeriesRef.current.update({ time: last.time as Time, value: last.bbLower });
      }
      return;
    }

    // Clean previous instances on structural change
    if (markersPluginRef.current) {
      try {
        markersPluginRef.current.detach();
      } catch {}
      markersPluginRef.current = null;
    }
    if (chartRef.current) {
      chartRef.current.remove();
      chartRef.current = null;
    }
    if (oscChartRef.current) {
      oscChartRef.current.remove();
      oscChartRef.current = null;
    }

    const container = chartContainerRef.current;

    // Create TradingView Chart instance
    const chart = createChart(container, {
      width: container.clientWidth || 700,
      height: isFullscreen ? window.innerHeight - 130 : 450,
      layout: {
        background: { type: ColorType.Solid, color: '#070b14' },
        textColor: '#94a3b8',
        fontSize: 11,
        fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
      },
      grid: {
        vertLines: { color: '#0f172a', style: LineStyle.Dotted },
        horzLines: { color: '#0f172a', style: LineStyle.Dotted },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: '#38bdf8',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0284c7',
        },
        horzLine: {
          color: '#38bdf8',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0284c7',
        },
      },
      rightPriceScale: {
        borderColor: '#1e293b',
        autoScale: true,
        scaleMargins: {
          top: 0.08,
          bottom: showVolume ? 0.22 : 0.08,
        },
      },
      timeScale: {
        borderColor: '#1e293b',
        timeVisible: true,
        secondsVisible: false,
        barSpacing: 9,
        minBarSpacing: 3,
        rightOffset: 8,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
    });

    chartRef.current = chart;

    // 1. Add Main Series based on selected chart style
    let mainSeries: ISeriesApi<any, Time>;
    if (chartStyle === 'candles') {
      mainSeries = chart.addSeries(CandlestickSeries, {
        upColor: '#10b981',
        downColor: '#f43f5e',
        borderVisible: false,
        wickUpColor: '#10b981',
        wickDownColor: '#f43f5e',
      });
      mainSeries.setData(
        candles.map((c) => ({
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
    } else if (chartStyle === 'hollow') {
      mainSeries = chart.addSeries(CandlestickSeries, {
        upColor: 'transparent',
        downColor: '#f43f5e',
        borderVisible: true,
        borderColor: '#10b981',
        borderUpColor: '#10b981',
        borderDownColor: '#f43f5e',
        wickUpColor: '#10b981',
        wickDownColor: '#f43f5e',
      });
      mainSeries.setData(
        candles.map((c) => ({
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
    } else if (chartStyle === 'area') {
      mainSeries = chart.addSeries(AreaSeries, {
        topColor: 'rgba(13, 242, 201, 0.4)',
        bottomColor: 'rgba(13, 242, 201, 0.0)',
        lineColor: '#0df2c9',
        lineWidth: 2,
      });
      mainSeries.setData(
        candles.map((c) => ({
          time: c.time as Time,
          value: c.close,
        }))
      );
    } else if (chartStyle === 'bars') {
      mainSeries = chart.addSeries(BarSeries, {
        upColor: '#10b981',
        downColor: '#f43f5e',
      });
      mainSeries.setData(
        candles.map((c) => ({
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
    } else {
      // Line
      mainSeries = chart.addSeries(LineSeries, {
        color: '#0df2c9',
        lineWidth: 2,
      });
      mainSeries.setData(
        candles.map((c) => ({
          time: c.time as Time,
          value: c.close,
        }))
      );
    }
    mainSeriesRef.current = mainSeries;

    // Apply 5-decimal precision for small pip prices (Forex) and 3-decimal for JPY/Gold
    const refClose = candles[0]?.close || 0;
    const isSmallPipPrice = refClose > 0 && refClose < 10;
    if (isSmallPipPrice) {
      mainSeries.applyOptions({
        priceFormat: {
          type: 'price',
          precision: 5,
          minMove: 0.00001,
        },
      });
    } else if (ticker.includes('JPY') || ticker.includes('XAU') || ticker.includes('XAG')) {
      mainSeries.applyOptions({
        priceFormat: {
          type: 'price',
          precision: 3,
          minMove: 0.001,
        },
      });
    }

    // 2. Add Volume / Buy-Sell Delta Histogram
    if (showVolume) {
      const volumeSeries = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: '', // overlay
      });
      volumeSeries.priceScale().applyOptions({
        scaleMargins: {
          top: 0.78,
          bottom: 0,
        },
      });
      if (volumeDisplayMode === 'delta') {
        volumeSeries.setData(
          candles.map((c) => {
            const anyC = c as Candle & { takerBuyVolume?: number };
            const rng = Math.max(1e-8, c.high - c.low);
            const rawVol = c.volume > 0 ? c.volume : Math.max(10, Math.round(rng * (c.close < 10 ? 10000 : 100)));
            const buyRatio =
              typeof anyC.takerBuyVolume === 'number' && c.volume > 0
                ? Math.min(0.95, Math.max(0.05, anyC.takerBuyVolume / c.volume))
                : Math.min(0.92, Math.max(0.08, ((c.close - c.low) / rng) * 0.78 + (c.close >= c.open ? 0.23 : -0.01)));
            const delta = Math.round(rawVol * (2 * buyRatio - 1));
            return {
              time: c.time as Time,
              value: Math.abs(delta),
              color: delta >= 0 ? 'rgba(16, 185, 129, 0.72)' : 'rgba(244, 63, 94, 0.72)',
            };
          })
        );
      } else {
        volumeSeries.setData(
          candles.map((c) => ({
            time: c.time as Time,
            value: c.volume > 0 ? c.volume : Math.max(1, Math.round((c.high - c.low) * (c.close < 10 ? 10000 : 100))),
            color: c.close >= c.open ? 'rgba(16, 185, 129, 0.35)' : 'rgba(244, 63, 94, 0.35)',
          }))
        );
      }
      volumeSeriesRef.current = volumeSeries;
    }

    // 3. Technical Indicators: EMA 20
    if (showEma20) {
      const ema20Series = chart.addSeries(LineSeries, {
        color: '#38bdf8',
        lineWidth: 2,
        priceLineVisible: false,
        title: 'EMA 20',
      });
      ema20Series.setData(
        candles
          .filter((c) => c.ema20 !== undefined)
          .map((c) => ({
            time: c.time as Time,
            value: c.ema20!,
          }))
      );
      ema20SeriesRef.current = ema20Series;
    }

    // 4. Technical Indicators: EMA 50
    if (showEma50) {
      const ema50Series = chart.addSeries(LineSeries, {
        color: '#f59e0b',
        lineWidth: 2,
        priceLineVisible: false,
        title: 'EMA 50',
      });
      ema50Series.setData(
        candles
          .filter((c) => c.ema50 !== undefined)
          .map((c) => ({
            time: c.time as Time,
            value: c.ema50!,
          }))
      );
      ema50SeriesRef.current = ema50Series;
    }

    // 5. Technical Indicators: Bollinger Bands (Upper & Lower)
    if (showBollinger) {
      const bbUpper = chart.addSeries(LineSeries, {
        color: '#a855f7',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        title: 'BB Upper',
      });
      bbUpper.setData(
        candles
          .filter((c) => c.bbUpper !== undefined)
          .map((c) => ({
            time: c.time as Time,
            value: c.bbUpper!,
          }))
      );
      bbUpperSeriesRef.current = bbUpper;

      const bbLower = chart.addSeries(LineSeries, {
        color: '#a855f7',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        title: 'BB Lower',
      });
      bbLower.setData(
        candles
          .filter((c) => c.bbLower !== undefined)
          .map((c) => ({
            time: c.time as Time,
            value: c.bbLower!,
          }))
      );
      bbLowerSeriesRef.current = bbLower;
    }

    // 6. Restore user custom price alert lines + Optional Real Order Flow OB/POC Overlay
    priceLinesRef.current = [];
    if (showOrderFlowOverlay && candles.length >= 6) {
      const refSpot = candles[candles.length - 1]?.close || 0;
      const vp = computeRealVolumeProfile(candles, refSpot, ticker, 14);
      const { orderBlocks, liquidityPools } = detectRealOrderBlocksAndPools(candles, refSpot, ticker);

      if (vp.pocNode) {
        priceLinesRef.current.push(
          mainSeries.createPriceLine({
            price: vp.pocNode.price,
            color: '#f59e0b',
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: 'POC',
          })
        );
      }
      const bullOb = orderBlocks.find((z) => z.type === 'BULLISH');
      if (bullOb) {
        priceLinesRef.current.push(
          mainSeries.createPriceLine({
            price: bullOb.midpoint,
            color: '#10b981',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: bullOb.kind === 'FVG' ? 'Bull FVG' : 'Bull OB',
          })
        );
      }
      const bearOb = orderBlocks.find((z) => z.type === 'BEARISH');
      if (bearOb) {
        priceLinesRef.current.push(
          mainSeries.createPriceLine({
            price: bearOb.midpoint,
            color: '#f43f5e',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: bearOb.kind === 'FVG' ? 'Bear FVG' : 'Bear OB',
          })
        );
      }
      const topBsl = liquidityPools.find((l) => l.type.includes('BSL'));
      if (topBsl) {
        priceLinesRef.current.push(
          mainSeries.createPriceLine({
            price: topBsl.price,
            color: '#38bdf8',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: 'BSL Liq',
          })
        );
      }
      const topSsl = liquidityPools.find((l) => l.type.includes('SSL'));
      if (topSsl) {
        priceLinesRef.current.push(
          mainSeries.createPriceLine({
            price: topSsl.price,
            color: '#a855f7',
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: 'SSL Liq',
          })
        );
      }
    }

    priceLineAlerts.forEach((price) => {
      const line = mainSeries.createPriceLine({
        price,
        color: '#0df2c9',
        lineWidth: 2,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: `Target ${currency} ${price}`,
      });
      priceLinesRef.current.push(line);
    });

    // 6B. Render Injected Pine Script Overlays, HLines & Markers
    const combinedMarkers: SeriesMarker<Time>[] = [];
    for (const { result } of evaluatedPineScripts) {
      if (!result.ok) continue;

      for (const plot of result.plots) {
        if (!plot.overlay || plot.data.length === 0) continue;
        if (plot.style === 'histogram') {
          const histSeries = chart.addSeries(HistogramSeries, {
            color: plot.color,
            priceLineVisible: false,
            title: plot.title,
          });
          histSeries.setData(
            plot.data.map((pt) => ({
              time: pt.time as Time,
              value: pt.value,
              color: pt.color || plot.color,
            }))
          );
        } else {
          const lineSeries = chart.addSeries(LineSeries, {
            color: plot.color,
            lineWidth: plot.linewidth as 1 | 2 | 3 | 4,
            lineType: plot.style === 'stepline' ? LineType.WithSteps : LineType.Simple,
            pointMarkersVisible: plot.style === 'circles',
            priceLineVisible: false,
            lastValueVisible: true,
            title: plot.title,
          });
          lineSeries.setData(
            plot.data.map((pt) => ({
              time: pt.time as Time,
              value: pt.value,
            }))
          );
        }
      }

      for (const hl of result.hlines) {
        if (!hl.overlay) continue;
        priceLinesRef.current.push(
          mainSeries.createPriceLine({
            price: hl.price,
            color: hl.color,
            lineWidth: 1,
            lineStyle:
              hl.linestyle === 'solid'
                ? LineStyle.Solid
                : hl.linestyle === 'dotted'
                ? LineStyle.Dotted
                : LineStyle.Dashed,
            axisLabelVisible: true,
            title: hl.title,
          })
        );
      }

      for (const m of result.markers) {
        combinedMarkers.push({
          time: m.time as Time,
          position: m.position,
          shape: m.shape,
          color: m.color,
          text: m.text,
        });
      }
    }

    if (combinedMarkers.length > 0) {
      combinedMarkers.sort((a, b) => Number(a.time) - Number(b.time));
      markersPluginRef.current = createSeriesMarkers(mainSeries, combinedMarkers);
    }

    // 6D. Render Persistent Interactive Chart Drawings (H-Lines, Trendlines, Fib Retracements, R:R Boxes)
    const roundPrice = (v: number) => Number(v.toFixed(isSmallPipPrice ? 4 : v >= 100 ? 2 : 3));
    for (const drawing of chartDrawings) {
      if (drawing.type === 'hline') {
        priceLinesRef.current.push(
          mainSeries.createPriceLine({
            price: drawing.p1.price,
            color: drawing.color || '#38bdf8',
            lineWidth: 2,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: drawing.label || `S/R ${roundPrice(drawing.p1.price)}`,
          })
        );
      } else if (drawing.type === 'trendline' && drawing.p2) {
        const pts = [drawing.p1, drawing.p2].sort((a, b) => a.time - b.time);
        const t1 = pts[0].time;
        const t2 = pts[1].time <= t1 ? t1 + 60 : pts[1].time;
        const tlSeries = chart.addSeries(LineSeries, {
          color: drawing.color || '#f59e0b',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          title: 'Trendline',
        });
        tlSeries.setData([
          { time: t1 as Time, value: pts[0].price },
          { time: t2 as Time, value: pts[1].price },
        ]);
      } else if (drawing.type === 'fib' && drawing.p2) {
        const hi = Math.max(drawing.p1.price, drawing.p2.price);
        const lo = Math.min(drawing.p1.price, drawing.p2.price);
        const span = hi - lo;
        if (span > 0) {
          const fibRatios = [
            { r: 0, label: '0%', color: '#94a3b8' },
            { r: 0.236, label: '23.6%', color: '#38bdf8' },
            { r: 0.382, label: '38.2%', color: '#38bdf8' },
            { r: 0.5, label: '50.0%', color: '#f59e0b' },
            { r: 0.618, label: '61.8%', color: '#0df2c9' },
            { r: 0.786, label: '78.6%', color: '#a855f7' },
            { r: 1, label: '100%', color: '#94a3b8' },
          ];
          for (const fib of fibRatios) {
            const lvl = hi - span * fib.r;
            priceLinesRef.current.push(
              mainSeries.createPriceLine({
                price: lvl,
                color: fib.color,
                lineWidth: fib.r === 0.618 || fib.r === 0.5 ? 2 : 1,
                lineStyle: fib.r === 0 || fib.r === 1 ? LineStyle.Solid : LineStyle.Dotted,
                axisLabelVisible: true,
                title: `Fib ${fib.label}`,
              })
            );
          }
        }
      } else if (drawing.type === 'rr_long' || drawing.type === 'rr_short') {
        const entry = drawing.p1.price;
        const sl = drawing.stopPrice;
        const tp = drawing.targetPrice;
        priceLinesRef.current.push(
          mainSeries.createPriceLine({
            price: entry,
            color: '#38bdf8',
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: `${drawing.type === 'rr_long' ? 'LONG' : 'SHORT'} Entry`,
          })
        );
        if (typeof sl === 'number' && Number.isFinite(sl)) {
          priceLinesRef.current.push(
            mainSeries.createPriceLine({
              price: sl,
              color: '#f43f5e',
              lineWidth: 2,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
              title: 'SL (-1R)',
            })
          );
        }
        if (typeof tp === 'number' && Number.isFinite(tp)) {
          priceLinesRef.current.push(
            mainSeries.createPriceLine({
              price: tp,
              color: '#10b981',
              lineWidth: 2,
              lineStyle: LineStyle.Dashed,
              axisLabelVisible: true,
              title: 'TP (+2R)',
            })
          );
        }
      }
    }

    // 6C. Render Synced Oscillator Sub-Pane if any active Pine Script uses overlay=false
    let oscChart: IChartApi | null = null;
    if (hasSubPaneOscillator && oscContainerRef.current) {
      const oscContainer = oscContainerRef.current;
      oscChart = createChart(oscContainer, {
        width: oscContainer.clientWidth || 700,
        height: 155,
        layout: {
          background: { type: ColorType.Solid, color: '#070b14' },
          textColor: '#94a3b8',
          fontSize: 10,
          fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
        },
        grid: {
          vertLines: { color: '#0f172a', style: LineStyle.Dotted },
          horzLines: { color: '#0f172a', style: LineStyle.Dotted },
        },
        crosshair: {
          mode: CrosshairMode.Normal,
          vertLine: { color: '#38bdf8', width: 1, style: LineStyle.Dashed },
          horzLine: { color: '#38bdf8', width: 1, style: LineStyle.Dashed },
        },
        rightPriceScale: {
          borderColor: '#1e293b',
          autoScale: true,
          scaleMargins: { top: 0.12, bottom: 0.12 },
        },
        timeScale: {
          borderColor: '#1e293b',
          timeVisible: true,
          secondsVisible: false,
          barSpacing: 9,
          minBarSpacing: 3,
          rightOffset: 8,
        },
      });
      oscChartRef.current = oscChart;

      let firstOscSeries: ISeriesApi<any, Time> | null = null;
      for (const { result } of evaluatedPineScripts) {
        if (!result.ok) continue;
        for (const plot of result.plots) {
          if (plot.overlay || plot.data.length === 0) continue;
          if (plot.style === 'histogram') {
            const s = oscChart.addSeries(HistogramSeries, {
              color: plot.color,
              priceLineVisible: false,
              title: plot.title,
            });
            s.setData(
              plot.data.map((pt) => ({
                time: pt.time as Time,
                value: pt.value,
                color: pt.value >= 0 ? '#10b981' : '#f43f5e',
              }))
            );
            if (!firstOscSeries) firstOscSeries = s;
          } else {
            const s = oscChart.addSeries(LineSeries, {
              color: plot.color,
              lineWidth: plot.linewidth as 1 | 2 | 3 | 4,
              lineType: plot.style === 'stepline' ? LineType.WithSteps : LineType.Simple,
              priceLineVisible: false,
              title: plot.title,
            });
            s.setData(plot.data.map((pt) => ({ time: pt.time as Time, value: pt.value })));
            if (!firstOscSeries) firstOscSeries = s;
          }
        }
        if (firstOscSeries) {
          for (const hl of result.hlines) {
            if (hl.overlay) continue;
            firstOscSeries.createPriceLine({
              price: hl.price,
              color: hl.color,
              lineWidth: 1,
              lineStyle:
                hl.linestyle === 'solid'
                  ? LineStyle.Solid
                  : hl.linestyle === 'dotted'
                  ? LineStyle.Dotted
                  : LineStyle.Dashed,
              axisLabelVisible: true,
              title: hl.title,
            });
          }
        }
      }
      oscChart.timeScale().fitContent();
    }

    // 7. Subscribe to Crosshair Move Event (TradingView Interactive Legend)
    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time || param.point === undefined) {
        // Restore latest candle
        if (latestCandle) {
          const change = latestCandle.close - latestCandle.open;
          const changePct = latestCandle.open > 0 ? (change / latestCandle.open) * 100 : 0;
          setLegend({
            timeLabel: latestCandle.fullDate || latestCandle.timeLabel,
            open: latestCandle.open,
            high: latestCandle.high,
            low: latestCandle.low,
            close: latestCandle.close,
            volume: latestCandle.volume,
            change,
            changePct,
            isBullish: change >= 0,
            ema20: latestCandle.ema20,
            ema50: latestCandle.ema50,
            bbUpper: latestCandle.bbUpper,
            bbLower: latestCandle.bbLower,
          });
        }
        return;
      }

      // Find matching candle in dataset
      const hoveredCandle = candles.find((c) => c.time === param.time);
      if (hoveredCandle) {
        const change = hoveredCandle.close - hoveredCandle.open;
        const changePct = hoveredCandle.open > 0 ? (change / hoveredCandle.open) * 100 : 0;
        setLegend({
          timeLabel: hoveredCandle.fullDate || hoveredCandle.timeLabel,
          open: hoveredCandle.open,
          high: hoveredCandle.high,
          low: hoveredCandle.low,
          close: hoveredCandle.close,
          volume: hoveredCandle.volume,
          change,
          changePct,
          isBullish: change >= 0,
          ema20: hoveredCandle.ema20,
          ema50: hoveredCandle.ema50,
          bbUpper: hoveredCandle.bbUpper,
          bbLower: hoveredCandle.bbLower,
        });
      }
    });

    // 7B. Subscribe to Interactive Chart Click for Drawing Tools
    chart.subscribeClick((param) => {
      const tool = drawingToolRef.current;
      if (tool === 'cursor' || !param.point || !mainSeriesRef.current || candlesRef.current.length === 0) {
        return;
      }
      const clickedPrice = mainSeriesRef.current.coordinateToPrice(param.point.y);
      if (clickedPrice === null || !Number.isFinite(clickedPrice)) return;

      let clickedTime = typeof param.time === 'number' ? param.time : NaN;
      if (!Number.isFinite(clickedTime)) {
        const tCoord = chart.timeScale().coordinateToTime(param.point.x);
        if (typeof tCoord === 'number') clickedTime = tCoord;
      }
      if (!Number.isFinite(clickedTime)) {
        clickedTime = candlesRef.current[candlesRef.current.length - 1].time;
      }

      const pt: ChartDrawingPoint = { time: clickedTime, price: Number(clickedPrice) };
      const pDigits = clickedPrice < 10 ? 4 : clickedPrice >= 100 ? 2 : 3;

      if (tool === 'hline') {
        const created: ChartDrawingItem = {
          id: `draw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          ticker,
          type: 'hline',
          p1: pt,
          label: `S/R ${clickedPrice.toFixed(pDigits)}`,
          color: '#38bdf8',
          createdAt: Date.now(),
          alertEnabled: true,
        };
        addChartDrawing(created);
        setChartDrawings(loadChartDrawingsForTicker(ticker));
        setActiveDrawingTool('cursor');
        return;
      }

      if (tool === 'rr_long' || tool === 'rr_short') {
        const recent = candlesRef.current.slice(-15);
        let trSum = 0;
        for (let i = 1; i < recent.length; i++) {
          const cur = recent[i];
          const prev = recent[i - 1];
          trSum += Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
        }
        const atr = recent.length > 1 ? trSum / (recent.length - 1) : Math.max(clickedPrice * 0.005, 0.0005);
        const risk = atr * 1.25;
        const isLong = tool === 'rr_long';
        const stopPrice = Number((isLong ? clickedPrice - risk : clickedPrice + risk).toFixed(pDigits));
        const targetPrice = Number((isLong ? clickedPrice + risk * 2 : clickedPrice - risk * 2).toFixed(pDigits));

        const created: ChartDrawingItem = {
          id: `draw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          ticker,
          type: tool,
          p1: pt,
          stopPrice,
          targetPrice,
          createdAt: Date.now(),
          alertEnabled: true,
        };
        addChartDrawing(created);
        setChartDrawings(loadChartDrawingsForTicker(ticker));
        setActiveDrawingTool('cursor');
        return;
      }

      if (tool === 'trendline' || tool === 'fib') {
        const p1 = pendingPointRef.current;
        if (!p1) {
          setPendingDrawPoint(pt);
          return;
        }
        const created: ChartDrawingItem = {
          id: `draw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          ticker,
          type: tool,
          p1,
          p2: pt,
          color: tool === 'trendline' ? '#f59e0b' : '#0df2c9',
          createdAt: Date.now(),
          alertEnabled: true,
        };
        addChartDrawing(created);
        setChartDrawings(loadChartDrawingsForTicker(ticker));
        setPendingDrawPoint(null);
        setActiveDrawingTool('cursor');
      }
    });

    // Fit content on initial load
    chart.timeScale().fitContent();

    // Sync timeScale between main chart & Pine oscillator sub-pane
    let isSyncingRange = false;
    if (oscChart) {
      chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        if (isSyncingRange || !range) return;
        isSyncingRange = true;
        try {
          oscChart?.timeScale().setVisibleLogicalRange(range);
        } catch {}
        isSyncingRange = false;
      });
      oscChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        if (isSyncingRange || !range) return;
        isSyncingRange = true;
        try {
          chart.timeScale().setVisibleLogicalRange(range);
        } catch {}
        isSyncingRange = false;
      });
    }

    // Resize observer
    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.applyOptions({
          width: chartContainerRef.current.clientWidth,
          height: isFullscreen ? window.innerHeight - (hasSubPaneOscillator ? 295 : 130) : 450,
        });
      }
      if (oscContainerRef.current && oscChartRef.current) {
        oscChartRef.current.applyOptions({
          width: oscContainerRef.current.clientWidth,
          height: 155,
        });
      }
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      if (markersPluginRef.current) {
        try {
          markersPluginRef.current.detach();
        } catch {}
        markersPluginRef.current = null;
      }
      if (chartRef.current) {
        chartRef.current.remove();
        chartRef.current = null;
      }
      if (oscChartRef.current) {
        oscChartRef.current.remove();
        oscChartRef.current = null;
      }
    };
  }, [
    candles,
    chartStyle,
    showVolume,
    volumeDisplayMode,
    showOrderFlowOverlay,
    showEma20,
    showEma50,
    showBollinger,
    isFullscreen,
    priceLineAlerts,
    currency,
    ticker,
    evaluatedPineScripts,
    hasSubPaneOscillator,
    pineSignature,
    activePineScripts,
    chartDrawings,
    drawingsSignature,
  ]);

  // TradingView Control Handlers
  const handleFitContent = () => {
    chartRef.current?.timeScale().fitContent();
  };

  const handleZoomIn = () => {
    const timeScale = chartRef.current?.timeScale();
    if (!timeScale) return;
    const currentSpacing = timeScale.options().barSpacing || 9;
    timeScale.applyOptions({ barSpacing: Math.min(40, currentSpacing * 1.3) });
  };

  const handleZoomOut = () => {
    const timeScale = chartRef.current?.timeScale();
    if (!timeScale) return;
    const currentSpacing = timeScale.options().barSpacing || 9;
    timeScale.applyOptions({ barSpacing: Math.max(3, currentSpacing * 0.75) });
  };

  // Add Support/Resistance price line alert
  const handleAddPriceLine = () => {
    if (!latestCandle || !mainSeriesRef.current) return;
    const currentClose = latestCandle.close;
    setPriceLineAlerts((prev) => [...prev, currentClose]);
  };

  const handleClearPriceLines = () => {
    setPriceLineAlerts([]);
  };

  // --- EXTRACT WHOLE CHART HANDLERS ---
  const handleExtractPng = () => {
    if (!chartRef.current) return;
    try {
      const canvas = chartRef.current.takeScreenshot();
      const dataUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `${ticker}_${timeframe}_TradingView_Chart.png`;
      link.href = dataUrl;
      link.click();
      setShowExportMenu(false);
      setExportNotice('Chart PNG snapshot downloaded successfully!');
      setTimeout(() => setExportNotice(null), 3000);
    } catch {
      setExportNotice('Failed to capture snapshot.');
      setTimeout(() => setExportNotice(null), 3000);
    }
  };

  const handleCopyChartImage = async () => {
    if (!chartRef.current) return;
    try {
      const canvas = chartRef.current.takeScreenshot();
      canvas.toBlob(async (blob) => {
        if (blob && navigator.clipboard && window.ClipboardItem) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          setShowExportMenu(false);
          setExportNotice('Chart image copied to clipboard!');
          setTimeout(() => setExportNotice(null), 3000);
        } else {
          handleExtractPng();
        }
      });
    } catch {
      handleExtractPng();
    }
  };

  const handleExtractCsv = () => {
    if (!candles || candles.length === 0) return;
    const headers = 'UnixTimestamp,Date,Time,Open,High,Low,Close,Volume,EMA20,EMA50\n';
    const rows = candles
      .map(
        (c) =>
          `${c.time},"${c.fullDate}","${c.timeLabel}",${c.open},${c.high},${c.low},${c.close},${c.volume},${c.ema20 || ''},${c.ema50 || ''}`
      )
      .join('\n');
    const blob = new Blob([headers + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${ticker}_${timeframe}_OHLCV_Dataset.csv`;
    link.click();
    setShowExportMenu(false);
    setExportNotice('OHLCV CSV dataset exported!');
    setTimeout(() => setExportNotice(null), 3000);
  };

  const handleExtractJson = () => {
    if (!candles || candles.length === 0) return;
    const jsonStr = JSON.stringify(
      {
        ticker,
        currency,
        timeframe,
        exportedAt: new Date().toISOString(),
        candleCount: candles.length,
        candles,
      },
      null,
      2
    );
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${ticker}_${timeframe}_chart_data.json`;
    link.click();
    setShowExportMenu(false);
    setExportNotice('Chart JSON data exported!');
    setTimeout(() => setExportNotice(null), 3000);
  };

  const formatPrice = (p: number) => {
    if (p >= 1000) return p.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    if (p >= 10) return p.toFixed(2);
    if (p >= 5) return p.toFixed(3);
    return p.toFixed(4);
  };

  const formatVol = (v: number) => {
    if (v >= 1000000) return `${(v / 1000000).toFixed(2)}M`;
    if (v >= 1000) return `${(v / 1000).toFixed(0)}K`;
    return v.toString();
  };

  // Grouped timeframes for the menu
  const timeframeCategories = useMemo(() => {
    const cats: Record<string, TimeframeOption[]> = {
      Minutes: [],
      Hours: [],
      'Days / Weeks': [],
      Extended: [],
    };
    ALL_TRADINGVIEW_TIMEFRAMES.forEach((opt) => {
      cats[opt.category].push(opt);
    });
    return cats;
  }, []);

  return (
    <div
      className={`space-y-2 select-none ${
        isFullscreen
          ? 'fixed inset-0 z-50 bg-[#070b14] p-5 overflow-auto flex flex-col justify-between'
          : 'relative'
      }`}
    >
      {/* Export Notification Toast */}
      {exportNotice && (
        <div className="absolute top-14 right-4 z-30 px-3.5 py-2 rounded-xl bg-teal-950/90 border border-teal-500/50 text-[#0df2c9] text-xs font-mono shadow-2xl flex items-center gap-2 animate-in fade-in slide-in-from-top-2">
          <Check className="w-4 h-4 text-[#0df2c9]" />
          <span>{exportNotice}</span>
        </div>
      )}

      {/* TradingView Top Functional Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl bg-[#080e18] border border-[#142036] text-xs">
        {/* Left Side: Ticker, Live Badge, Timeframes, Chart Styles, and Indicators */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {/* Ticker badge */}
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0f172a] border border-[#1e293b] font-mono">
            <span
              className={`w-2 h-2 rounded-full ${
                isLiveStreaming ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
              }`}
            />
            <span className="font-bold text-white">{ticker}</span>
            <span className="text-slate-500">•</span>
            <span className="text-[10px] text-teal-300 font-semibold uppercase">{timeframe}</span>
          </div>

          {/* LIVE STREAMING TOGGLE PILL */}
          <button
            onClick={onToggleLiveStreaming}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-mono text-[10px] font-bold transition-all cursor-pointer ${
              !isMarketLive
                ? 'bg-amber-500/15 border border-amber-500/30 text-amber-300'
                : isLiveStreaming
                ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.25)]'
                : 'bg-slate-800/80 border border-slate-700 text-slate-400 hover:text-white'
            }`}
            title={!isMarketLive ? marketSession?.nextSessionText || 'Market Closed' : 'Toggle Live Real-time Price Ticking Feed'}
          >
            {!isMarketLive ? (
              <>
                <Clock className="w-3 h-3 text-amber-400" />
                <span>MARKET CLOSED</span>
              </>
            ) : isLiveStreaming ? (
              <>
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </span>
                <span>LIVE FEED</span>
                <span className="text-[9px] text-emerald-400/80 font-normal hidden sm:inline">
                  • 00:{barCountdown.toString().padStart(2, '0')}
                </span>
              </>
            ) : (
              <>
                <Pause className="w-3 h-3 text-amber-400" />
                <span>PAUSED</span>
              </>
            )}
          </button>

          {/* ALL TRADINGVIEW TIMEFRAMES SELECTOR */}
          <div className="flex items-center bg-[#050912] p-0.5 rounded-lg border border-[#162540] relative" ref={tfMenuRef}>
            {/* Quick Favorite Intervals */}
            {(['1m', '5m', '15m', '1H', '4H', '1D', '1W', '1M'] as Timeframe[]).map((tf) => (
              <button
                key={tf}
                onClick={() => onTimeframeChange?.(tf)}
                className={`px-2 py-1 rounded text-[10px] font-mono font-bold transition-all cursor-pointer ${
                  timeframe === tf
                    ? 'bg-teal-500/20 text-[#0df2c9] border border-teal-500/40 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
                title={`Switch to ${tf} TradingView timeframe`}
              >
                {tf}
              </button>
            ))}

            {/* Extended All-Timeframes Dropdown Button */}
            <button
              onClick={() => setShowTfMenu((prev) => !prev)}
              className={`px-1.5 py-1 rounded text-[10px] font-mono flex items-center gap-0.5 transition-all cursor-pointer ${
                showTfMenu || !['1m', '5m', '15m', '1H', '4H', '1D', '1W', '1M'].includes(timeframe)
                  ? 'bg-teal-500/20 text-[#0df2c9] font-bold border border-teal-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="View all TradingView intervals (Minutes, Hours, Days)"
            >
              <span>More</span>
              <ChevronDown className="w-3 h-3" />
            </button>

            {/* All Timeframes Dropdown Menu */}
            {showTfMenu && (
              <div className="absolute top-full left-0 mt-1.5 z-40 w-64 p-3 rounded-xl bg-[#09111e] border border-[#1c2e4c] shadow-2xl space-y-3 animate-in fade-in slide-in-from-top-1">
                <div className="text-[10px] font-bold uppercase tracking-wider text-teal-300 font-mono pb-1 border-b border-[#16253d] flex items-center justify-between">
                  <span>TradingView Timeframes</span>
                  <span className="text-slate-400">15 intervals</span>
                </div>

                {Object.entries(timeframeCategories).map(([cat, opts]) => (
                  <div key={cat} className="space-y-1">
                    <span className="text-[10px] text-slate-500 uppercase font-semibold block">{cat}</span>
                    <div className="grid grid-cols-3 gap-1">
                      {opts.map((opt) => (
                        <button
                          key={opt.value}
                          onClick={() => {
                            onTimeframeChange?.(opt.value);
                            setShowTfMenu(false);
                          }}
                          className={`px-2 py-1 rounded text-xs font-mono font-bold text-center transition-all cursor-pointer ${
                            timeframe === opt.value
                              ? 'bg-[#0df2c9] text-black shadow-md'
                              : 'bg-[#0e1726] hover:bg-[#14233a] text-slate-300 hover:text-white border border-[#192842]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Chart Style Switcher — visible on all screen sizes */}
          <div className="flex items-center bg-[#050912] p-0.5 rounded-lg border border-[#162540] overflow-x-auto max-w-full">
            {(
              [
                { id: 'candles', label: 'Candles' },
                { id: 'hollow', label: 'Hollow' },
                { id: 'bars', label: 'OHLC Bars' },
                { id: 'line', label: 'Line' },
                { id: 'area', label: 'Area' },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                onClick={() => setChartStyle(st.id)}
                className={`px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-all cursor-pointer ${
                  chartStyle === st.id
                    ? 'bg-teal-500/20 text-[#0df2c9] font-bold border border-teal-500/40 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          {/* Technical Indicators & Order Flow Overlay Toggles — visible on all screen sizes */}
          <div className="flex flex-wrap items-center gap-1 bg-[#050912] p-0.5 rounded-lg border border-[#162540]">
            <button
              onClick={() => setShowEma20((prev) => !prev)}
              className={`px-2 py-1 rounded text-[10px] font-mono font-bold whitespace-nowrap transition-all cursor-pointer ${
                showEma20
                  ? 'bg-sky-500/20 text-sky-400 border border-sky-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="20-period Exponential Moving Average"
            >
              EMA 20
            </button>
            <button
              onClick={() => setShowEma50((prev) => !prev)}
              className={`px-2 py-1 rounded text-[10px] font-mono font-bold whitespace-nowrap transition-all cursor-pointer ${
                showEma50
                  ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="50-period Exponential Moving Average"
            >
              EMA 50
            </button>
            <button
              onClick={() => setShowBollinger((prev) => !prev)}
              className={`px-2 py-1 rounded text-[10px] font-mono font-bold whitespace-nowrap transition-all cursor-pointer ${
                showBollinger
                  ? 'bg-purple-500/20 text-purple-400 border border-purple-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="Bollinger Bands (20, 2)"
            >
              BBands
            </button>
            <button
              onClick={() => setShowOrderFlowOverlay((prev) => !prev)}
              className={`px-2 py-1 rounded text-[10px] font-mono font-bold whitespace-nowrap transition-all cursor-pointer ${
                showOrderFlowOverlay
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="Overlay real detected POC, Order Blocks & BSL/SSL Liquidity levels"
            >
              OB / POC
            </button>
            <button
              onClick={() => setShowVolume((prev) => !prev)}
              className={`px-2 py-1 rounded text-[10px] font-mono font-bold whitespace-nowrap transition-all cursor-pointer ${
                showVolume
                  ? 'bg-teal-500/20 text-teal-300 border border-teal-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="Toggle Volume Histogram"
            >
              Vol
            </button>
            {showVolume && (
              <button
                onClick={() => setVolumeDisplayMode((prev) => (prev === 'volume' ? 'delta' : 'volume'))}
                className={`px-2 py-1 rounded text-[10px] font-mono font-bold whitespace-nowrap transition-all cursor-pointer ${
                  volumeDisplayMode === 'delta'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'text-slate-400 hover:text-white'
                }`}
                title="Switch lower histogram between Total Volume and Buy/Sell Net Delta"
              >
                {volumeDisplayMode === 'delta' ? 'Delta' : 'Std Vol'}
              </button>
            )}
            {onOpenPineStudio && (
              <button
                onClick={onOpenPineStudio}
                className={`flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-mono font-bold whitespace-nowrap transition-all cursor-pointer ${
                  activePineScripts.some((s) => s.enabled)
                    ? 'bg-[#0df2c9]/20 text-[#0df2c9] border border-[#0df2c9]/40'
                    : 'text-teal-300 hover:text-white hover:bg-[#111e33]'
                }`}
                title="Load Pine Script or ask AI to build & inject an indicator/strategy on chart"
              >
                <Sparkles className="w-3 h-3" />
                <span>Pine AI{activePineScripts.filter((s) => s.enabled).length > 0 ? ` (${activePineScripts.filter((s) => s.enabled).length})` : ''}</span>
              </button>
            )}
          </div>
        </div>

        {/* Right Side: Tools (EXTRACT CHART, Alert Lines, Zoom, Fit, Fullscreen) */}
        <div className="flex items-center gap-1">
          {/* EXTRACT WHOLE CHART BUTTON & MENU */}
          <div className="relative" ref={exportMenuRef}>
            <button
              onClick={() => setShowExportMenu((prev) => !prev)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/40 text-xs font-semibold text-[#0df2c9] transition-all cursor-pointer shadow-sm"
              title="Extract Whole Chart (PNG Snapshot, CSV, JSON, Clipboard)"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Extract Chart</span>
              <ChevronDown className="w-3 h-3" />
            </button>

            {/* Export Dropdown Menu */}
            {showExportMenu && (
              <div className="absolute right-0 top-full mt-1.5 z-40 w-56 p-2 rounded-xl bg-[#09111e] border border-[#1b2d4b] shadow-2xl space-y-1 animate-in fade-in slide-in-from-top-1 text-xs font-medium">
                <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 font-mono border-b border-[#14233c]">
                  Chart Extract Options
                </div>

                <button
                  onClick={handleExtractPng}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-slate-200 hover:text-white hover:bg-[#111e33] transition-colors text-left cursor-pointer"
                >
                  <Download className="w-4 h-4 text-teal-400" />
                  <div>
                    <div className="font-semibold text-white">Save Image (PNG)</div>
                    <div className="text-[10px] text-slate-400">Download high-res chart image</div>
                  </div>
                </button>

                <button
                  onClick={handleCopyChartImage}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-slate-200 hover:text-white hover:bg-[#111e33] transition-colors text-left cursor-pointer"
                >
                  <Copy className="w-4 h-4 text-cyan-400" />
                  <div>
                    <div className="font-semibold text-white">Copy Image</div>
                    <div className="text-[10px] text-slate-400">Copy chart to clipboard</div>
                  </div>
                </button>

                <button
                  onClick={handleExtractCsv}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-slate-200 hover:text-white hover:bg-[#111e33] transition-colors text-left cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                  <div>
                    <div className="font-semibold text-white">Export CSV Data</div>
                    <div className="text-[10px] text-slate-400">OHLCV price table (.csv)</div>
                  </div>
                </button>

                <button
                  onClick={handleExtractJson}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-slate-200 hover:text-white hover:bg-[#111e33] transition-colors text-left cursor-pointer"
                >
                  <FileCode className="w-4 h-4 text-purple-400" />
                  <div>
                    <div className="font-semibold text-white">Export JSON</div>
                    <div className="text-[10px] text-slate-400">Raw candle array dataset</div>
                  </div>
                </button>
              </div>
            )}
          </div>

          {/* Add Price Level */}
          <button
            onClick={handleAddPriceLine}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0e1726] hover:bg-[#14233a] border border-[#1b2b45] text-[11px] text-slate-300 hover:text-white transition-colors cursor-pointer"
            title="Place horizontal target/alert price level"
          >
            <Tag className="w-3 h-3 text-teal-400" />
            <span className="hidden sm:inline">+ Level</span>
          </button>

          {priceLineAlerts.length > 0 && (
            <button
              onClick={handleClearPriceLines}
              className="p-1 rounded-lg bg-[#0e1726] hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 border border-[#1b2b45] transition-colors cursor-pointer"
              title="Clear added price levels"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          <div className="h-4 w-px bg-[#1c2c47] mx-0.5" />

          <button
            onClick={handleZoomIn}
            className="p-1.5 rounded-lg bg-[#0e1726] hover:bg-[#15233c] text-slate-400 hover:text-white transition-colors cursor-pointer"
            title="Zoom In (Scroll/Pinch also supported)"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleZoomOut}
            className="p-1.5 rounded-lg bg-[#0e1726] hover:bg-[#15233c] text-slate-400 hover:text-white transition-colors cursor-pointer"
            title="Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleFitContent}
            className="p-1.5 rounded-lg bg-[#0e1726] hover:bg-[#15233c] text-slate-400 hover:text-white transition-colors cursor-pointer"
            title="Reset / Auto-fit Time & Price Range"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => setIsFullscreen((prev) => !prev)}
            className="p-1.5 rounded-lg bg-teal-500/10 hover:bg-teal-500/20 text-teal-400 hover:text-white border border-teal-500/30 transition-colors cursor-pointer"
            title={isFullscreen ? 'Exit Fullscreen' : 'Expand Fullscreen TradingView Canvas'}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Interactive Chart Drawing Tools Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-[#070d17] border border-[#142036] text-[11px]">
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mr-1.5">
            Draw Tools
          </span>
          {(
            [
              { id: 'cursor', label: 'Cursor', icon: MousePointer, title: 'Pan & Crosshair (Esc)' },
              { id: 'hline', label: 'H-Line', icon: Minus, title: 'Click chart to place Horizontal S/R Level' },
              { id: 'trendline', label: 'Trendline', icon: TrendingUp, title: 'Click 2 points to draw Trendline' },
              { id: 'fib', label: 'Fib 0–1', icon: Sliders, title: 'Click Swing High & Swing Low for Fibonacci levels' },
              { id: 'rr_long', label: 'Long R:R', icon: Target, title: 'Click Entry price to plot 1:2 Long Entry / SL / TP' },
              { id: 'rr_short', label: 'Short R:R', icon: Target, title: 'Click Entry price to plot 1:2 Short Entry / SL / TP' },
            ] as const
          ).map((tool) => {
            const Icon = tool.icon;
            const isActive = activeDrawingTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => {
                  setActiveDrawingTool(tool.id);
                  setPendingDrawPoint(null);
                }}
                title={tool.title}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-mono font-semibold transition-colors cursor-pointer ${
                  isActive
                    ? tool.id === 'rr_short'
                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                      : 'bg-teal-500/20 text-[#0df2c9] border border-teal-500/40'
                    : 'text-slate-400 hover:text-white hover:bg-[#0f1829]'
                }`}
              >
                <Icon className="w-3 h-3" />
                <span>{tool.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {activeDrawingTool !== 'cursor' && (
            <span className="text-[10px] font-mono text-amber-300">
              {pendingDrawPoint
                ? 'Click 2nd anchor point on canvas (Esc to cancel)'
                : activeDrawingTool === 'trendline' || activeDrawingTool === 'fib'
                ? 'Click 1st anchor point on canvas'
                : 'Click price level on canvas to place'}
            </span>
          )}

          <button
            type="button"
            onClick={() => setDrawAlertsEnabled((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-mono font-bold transition-colors cursor-pointer ${
              drawAlertsEnabled
                ? 'bg-teal-500/15 border-teal-500/40 text-[#0df2c9]'
                : 'bg-[#0e1726] border-[#1b2b45] text-slate-500 hover:text-slate-300'
            }`}
            title="Audio + Telegram/Discord alert when live price crosses any drawn H-Line, Trendline, or Fib 50%/61.8% level"
          >
            {drawAlertsEnabled ? <Bell className="w-3 h-3" /> : <BellOff className="w-3 h-3" />}
            <span>
              Draw Alerts {drawAlertsEnabled ? 'ON' : 'OFF'}
              {chartDrawings.length > 0 ? ` (${chartDrawings.filter((d) => d.alertEnabled !== false).length})` : ''}
            </span>
          </button>

          {chartDrawings.length > 0 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const latest = chartDrawings[0];
                  if (latest) {
                    removeChartDrawing(latest.id);
                    setChartDrawings(loadChartDrawingsForTicker(ticker));
                  }
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0e1726] hover:bg-[#16243b] border border-[#1b2b45] text-[10px] text-slate-300 cursor-pointer"
                title="Remove last drawing"
              >
                <Undo2 className="w-3 h-3" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  clearChartDrawingsForTicker(ticker);
                  setChartDrawings([]);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0e1726] hover:bg-rose-950/40 border border-[#1b2b45] text-[10px] text-slate-300 hover:text-rose-300 cursor-pointer"
                title={`Clear all ${chartDrawings.length} drawings for ${ticker}`}
              >
                <Trash2 className="w-3 h-3" />
                <span className="tabular-nums">Clear ({chartDrawings.length})</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Price-to-Drawing Alert Toast Banner */}
      {triggeredDrawAlert && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-teal-500/15 border border-teal-500/45 text-xs font-mono text-teal-200 animate-in fade-in duration-200">
          <div className="flex items-center gap-2 min-w-0">
            <Bell className="w-3.5 h-3.5 text-[#0df2c9] shrink-0 animate-bounce" />
            <span className="truncate">
              <strong className="text-white">{triggeredDrawAlert.ticker}</strong>{' '}
              {triggeredDrawAlert.direction === 'CROSSED_ABOVE' ? 'crossed above' : 'crossed below'}{' '}
              <strong className="text-[#0df2c9]">{triggeredDrawAlert.label}</strong> @ {triggeredDrawAlert.livePrice}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setTriggeredDrawAlert(null)}
            className="text-[10px] text-slate-400 hover:text-white px-1.5 py-0.5 rounded hover:bg-slate-800 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Interactive TradingView Canvas Container with Legend Overlay */}
      <div className="relative w-full rounded-2xl overflow-hidden border border-[#142036] bg-[#070b14] shadow-inner">
        {/* Dynamic TradingView Overlay Legend */}
        <div className="absolute top-2.5 left-3 z-10 pointer-events-none space-y-1">
          {/* Main OHLC HUD */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono text-slate-300 bg-[#070b14]/85 backdrop-blur-md px-2.5 py-1 rounded-lg border border-[#162540]">
            <span className="text-white font-sans font-bold flex items-center gap-1.5">
              <span>{ticker}</span>
              <span className="text-slate-500 font-normal">({timeframe})</span>
              <span
                className={`text-[9px] px-1.5 py-0.2 rounded font-mono font-bold ${
                  isLiveStreaming
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 animate-pulse'
                    : 'bg-slate-800 text-slate-400 border border-slate-700'
                }`}
              >
                {isLiveStreaming ? '● LIVE TICK' : 'STATIC'}
              </span>
            </span>

            <span className="text-slate-500">•</span>
            <span className="text-slate-400">{legend?.timeLabel}</span>

            <div className="flex items-center gap-2">
              <span>
                <span className="text-slate-500">O</span>{' '}
                <span className="text-white font-semibold">{formatPrice(legend?.open || 0)}</span>
              </span>
              <span>
                <span className="text-slate-500">H</span>{' '}
                <span className="text-emerald-400 font-semibold">{formatPrice(legend?.high || 0)}</span>
              </span>
              <span>
                <span className="text-slate-500">L</span>{' '}
                <span className="text-rose-400 font-semibold">{formatPrice(legend?.low || 0)}</span>
              </span>
              <span>
                <span className="text-slate-500">C</span>{' '}
                <span
                  className={`font-bold ${
                    legend?.isBullish ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {formatPrice(legend?.close || 0)}
                </span>
              </span>
              <span
                className={`font-bold text-[10px] px-1 rounded ${
                  legend?.isBullish
                    ? 'bg-emerald-500/20 text-emerald-400'
                    : 'bg-rose-500/20 text-rose-400'
                }`}
              >
                {legend?.isBullish ? '+' : ''}
                {legend?.change.toFixed(4)} ({legend?.isBullish ? '+' : ''}
                {legend?.changePct.toFixed(2)}%)
              </span>
              <span>
                <span className="text-slate-500">Vol</span>{' '}
                <span className="text-cyan-300 font-semibold">{formatVol(legend?.volume || 0)}</span>
              </span>
            </div>
          </div>

          {/* Indicator values HUD (if active) */}
          {(showEma20 || showEma50 || showBollinger) && (
            <div className="flex items-center gap-3 text-[10px] font-mono bg-[#070b14]/75 px-2 py-0.5 rounded border border-[#162540]/60">
              {showEma20 && legend?.ema20 && (
                <span className="text-sky-400">
                  EMA 20: <span className="text-white font-semibold">{formatPrice(legend.ema20)}</span>
                </span>
              )}
              {showEma50 && legend?.ema50 && (
                <span className="text-amber-400">
                  EMA 50: <span className="text-white font-semibold">{formatPrice(legend.ema50)}</span>
                </span>
              )}
              {showBollinger && legend?.bbUpper && legend?.bbLower && (
                <span className="text-purple-400">
                  BB (20,2): <span className="text-white font-semibold">{formatPrice(legend.bbUpper)} / {formatPrice(legend.bbLower)}</span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Live Bid/Ask & Watermark in Corner */}
        <div className="absolute bottom-2 left-3 z-10 pointer-events-none flex items-center gap-2 text-[10px] font-mono text-slate-500">
          <span className="text-[#0df2c9]/60 font-bold">MullahTracker Live Engine</span>
          <span>•</span>
          <span>TradingView Lightweight Platform</span>
        </div>

        {/* Canvas DOM container */}
        <div
          ref={chartContainerRef}
          className="w-full"
          style={{ height: isFullscreen ? `calc(100vh - ${hasSubPaneOscillator ? 295 : 130}px)` : '450px' }}
        />

        {/* Synchronized Pine Oscillator Sub-Pane (rendered when any active Pine Script sets overlay=false) */}
        {hasSubPaneOscillator && (
          <div className="border-t border-[#162540] bg-[#070b14] relative">
            <div className="absolute top-1.5 left-3 z-10 pointer-events-none flex items-center gap-2 text-[10px] font-mono text-slate-400">
              {evaluatedPineScripts
                .filter(({ result }) => result.ok && result.plots.some((p) => !p.overlay))
                .map(({ script, result }) => (
                  <span key={script.id} className="text-[#0df2c9] font-semibold">
                    {result.meta.shorttitle || script.name}
                  </span>
                ))}
            </div>
            <div ref={oscContainerRef} className="w-full" style={{ height: '155px' }} />
          </div>
        )}
      </div>

      {/* Active Injected Pine Scripts & Strategy Telemetry Strip */}
      {activePineScripts.length > 0 && (
        <div className="space-y-1.5 pt-0.5">
          {activePineScripts.map((script) => {
            const evalEntry = evaluatedPineScripts.find((e) => e.script.id === script.id);
            const res: PineRunResult | undefined = evalEntry?.result;
            const metrics = res?.strategyMetrics;
            return (
              <div
                key={script.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#080e18] border border-[#162540] text-xs"
              >
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => onTogglePineScript?.(script.id)}
                    className={`w-2.5 h-2.5 rounded-full shrink-0 cursor-pointer transition-colors ${
                      script.enabled ? 'bg-[#0df2c9]' : 'bg-slate-600'
                    }`}
                    title={script.enabled ? 'Disable on chart' : 'Enable on chart'}
                  />
                  <span className={`font-semibold truncate ${script.enabled ? 'text-white' : 'text-slate-500'}`}>
                    {script.name}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400">
                    {res?.meta.type === 'strategy' ? 'Strategy' : 'Indicator'}
                    {res?.meta.overlay === false ? ' · Sub-pane' : ' · Overlay'}
                  </span>
                  {res && !res.ok && (
                    <span className="text-[11px] font-mono text-rose-400">
                      Error L{res.errors[0]?.line}: {res.errors[0]?.message}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[11px]">
                  {script.enabled && metrics && (
                    <div className="flex items-center gap-3 text-slate-300">
                      <span>
                        Trades <strong className="text-white">{metrics.totalTrades}</strong>
                      </span>
                      <span>
                        Win{' '}
                        <strong className={metrics.winRatePct >= 50 ? 'text-emerald-400' : 'text-amber-300'}>
                          {metrics.winRatePct.toFixed(1)}%
                        </strong>
                      </span>
                      <span>
                        Net{' '}
                        <strong className={metrics.netProfitPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {metrics.netProfitPct >= 0 ? '+' : ''}
                          {metrics.netProfitPct.toFixed(2)}%
                        </strong>
                      </span>
                      <span>
                        PF <strong className="text-teal-300">{metrics.profitFactor.toFixed(2)}</strong>
                      </span>
                      <span>
                        MaxDD <strong className="text-rose-300">-{metrics.maxDrawdownPct.toFixed(2)}%</strong>
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    {onOpenPineStudio && (
                      <button
                        type="button"
                        onClick={onOpenPineStudio}
                        className="px-2 py-0.5 rounded bg-[#0f192b] hover:bg-[#172844] border border-[#1f3252] text-[10px] font-sans font-semibold text-slate-300 hover:text-white cursor-pointer"
                      >
                        Edit
                      </button>
                    )}
                    {onRemovePineScript && (
                      <button
                        type="button"
                        onClick={() => onRemovePineScript(script.id)}
                        className="px-1.5 py-0.5 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-950/30 cursor-pointer"
                        title="Remove script from chart"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
