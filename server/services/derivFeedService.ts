import { WebSocket } from 'ws';

export interface ServerOhlcBar {
  time: number;
  timeLabel: string;
  fullDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface DerivSymbolSpec {
  appSymbol: string;
  derivApiSymbol: string;
  aliases: string[];
}

export const DERIV_SERVER_SPECS: DerivSymbolSpec[] = [
  { appSymbol: 'R_75', derivApiSymbol: 'R_75', aliases: ['R75', 'VOL75', 'V75'] },
  { appSymbol: '1HZ75V', derivApiSymbol: '1HZ75V', aliases: ['VOL75_1S'] },
  { appSymbol: 'R_100', derivApiSymbol: 'R_100', aliases: ['R100', 'VOL100'] },
  { appSymbol: '1HZ100V', derivApiSymbol: '1HZ100V', aliases: ['VOL100_1S'] },
  { appSymbol: 'R_50', derivApiSymbol: 'R_50', aliases: ['R50', 'VOL50'] },
  { appSymbol: '1HZ50V', derivApiSymbol: '1HZ50V', aliases: ['VOL50_1S'] },
  { appSymbol: 'R_25', derivApiSymbol: 'R_25', aliases: ['R25', 'VOL25'] },
  { appSymbol: '1HZ25V', derivApiSymbol: '1HZ25V', aliases: ['VOL25_1S'] },
  { appSymbol: 'R_10', derivApiSymbol: 'R_10', aliases: ['R10', 'VOL10'] },
  { appSymbol: '1HZ10V', derivApiSymbol: '1HZ10V', aliases: ['VOL10_1S'] },
  { appSymbol: '1HZ150V', derivApiSymbol: '1HZ150V', aliases: [] },
  { appSymbol: '1HZ200V', derivApiSymbol: '1HZ200V', aliases: [] },
  { appSymbol: '1HZ250V', derivApiSymbol: '1HZ250V', aliases: [] },
  { appSymbol: '1HZ300V', derivApiSymbol: '1HZ300V', aliases: [] },
  { appSymbol: 'BOOM1000', derivApiSymbol: 'BOOM1000', aliases: [] },
  { appSymbol: 'CRASH1000', derivApiSymbol: 'CRASH1000', aliases: [] },
  { appSymbol: 'BOOM500', derivApiSymbol: 'BOOM500', aliases: [] },
  { appSymbol: 'CRASH500', derivApiSymbol: 'CRASH500', aliases: [] },
  { appSymbol: 'BOOM300', derivApiSymbol: 'BOOM300N', aliases: ['BOOM300N'] },
  { appSymbol: 'CRASH300', derivApiSymbol: 'CRASH300N', aliases: ['CRASH300N'] },
  { appSymbol: 'STP', derivApiSymbol: 'stpRNG', aliases: ['STEP', 'STEPINDEX', 'STPRNG'] },
  { appSymbol: 'RB100', derivApiSymbol: 'RDBEAR', aliases: [] },
  { appSymbol: 'RB200', derivApiSymbol: 'RDBULL', aliases: [] },
  { appSymbol: 'JD10', derivApiSymbol: 'JD10', aliases: [] },
  { appSymbol: 'JD25', derivApiSymbol: 'JD25', aliases: [] },
  { appSymbol: 'JD50', derivApiSymbol: 'JD50', aliases: [] },
  { appSymbol: 'JD75', derivApiSymbol: 'JD75', aliases: [] },
  { appSymbol: 'JD100', derivApiSymbol: 'JD100', aliases: [] },
];

const APP_BY_API_SYMBOL = new Map<string, DerivSymbolSpec>();
const SPEC_BY_ANY_ALIAS = new Map<string, DerivSymbolSpec>();
for (const spec of DERIV_SERVER_SPECS) {
  APP_BY_API_SYMBOL.set(spec.derivApiSymbol.toUpperCase(), spec);
  SPEC_BY_ANY_ALIAS.set(spec.appSymbol.toUpperCase(), spec);
  SPEC_BY_ANY_ALIAS.set(spec.appSymbol.replace(/_/g, '').toUpperCase(), spec);
  SPEC_BY_ANY_ALIAS.set(spec.derivApiSymbol.toUpperCase(), spec);
  for (const al of spec.aliases) {
    SPEC_BY_ANY_ALIAS.set(al.toUpperCase(), spec);
  }
}

export function resolveDerivSpec(symbol: string): DerivSymbolSpec | undefined {
  const clean = symbol.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  return SPEC_BY_ANY_ALIAS.get(clean) || SPEC_BY_ANY_ALIAS.get(clean.replace(/_/g, ''));
}

function parseWsMessagePayload(event: any): any {
  const rawData = event && typeof event === 'object' && 'data' in event ? event.data : event;
  const text =
    typeof rawData === 'string'
      ? rawData
      : Buffer.isBuffer(rawData)
      ? rawData.toString('utf8')
      : String(rawData ?? '{}');
  return JSON.parse(text);
}

function calcEma(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function calcRsiLast(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? Math.abs(diff) : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(1));
}

function calcAtrAndAdx(candles: ServerOhlcBar[], period = 14): { atr: number; adx: number } {
  if (candles.length < period + 2) {
    const last = candles[candles.length - 1];
    return {
      atr: last ? Math.max(last.high - last.low, last.close * 0.002) : 0,
      adx: 22,
    };
  }
  const trs: number[] = [];
  const plusDMs: number[] = [];
  const minusDMs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    const upMove = cur.high - prev.high;
    const downMove = prev.low - cur.low;
    trs.push(tr);
    plusDMs.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDMs.push(downMove > upMove && downMove > 0 ? downMove : 0);
  }
  const smooth = (arr: number[]) => {
    let val = arr.slice(0, period).reduce((a, b) => a + b, 0);
    const res: number[] = [val];
    for (let i = period; i < arr.length; i++) {
      val = val - val / period + arr[i];
      res.push(val);
    }
    return res;
  };
  const smTr = smooth(trs);
  const smPlus = smooth(plusDMs);
  const smMinus = smooth(minusDMs);
  const dxList: number[] = [];
  for (let i = 0; i < smTr.length; i++) {
    const t = smTr[i] || 1e-9;
    const pdi = (100 * smPlus[i]) / t;
    const mdi = (100 * smMinus[i]) / t;
    const denom = pdi + mdi || 1e-9;
    dxList.push((100 * Math.abs(pdi - mdi)) / denom);
  }
  const lastAtr = (smTr[smTr.length - 1] || 0) / period;
  const recentDx = dxList.slice(-period);
  const adx = recentDx.length > 0 ? recentDx.reduce((a, b) => a + b, 0) / recentDx.length : 22;
  return { atr: lastAtr, adx: Number(adx.toFixed(1)) };
}

export function computeServerOhlcTechnicals(candles: ServerOhlcBar[]) {
  if (!candles || candles.length === 0) {
    return null;
  }
  const closes = candles.map((c) => c.close);
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2] || last;
  const first = candles[Math.max(0, candles.length - 12)] || last;

  const ema20Arr = calcEma(closes, 20);
  const ema50Arr = calcEma(closes, 50);
  const ema12Arr = calcEma(closes, 12);
  const ema26Arr = calcEma(closes, 26);
  const macdLineArr = ema12Arr.map((v, i) => v - ema26Arr[i]);
  const macdSigArr = calcEma(macdLineArr, 9);

  const ema20 = ema20Arr[ema20Arr.length - 1];
  const ema50 = ema50Arr[ema50Arr.length - 1];
  const macd = macdLineArr[macdLineArr.length - 1];
  const macdSignal = macdSigArr[macdSigArr.length - 1];
  const rsi = calcRsiLast(closes, 14);
  const { atr, adx } = calcAtrAndAdx(candles, 14);

  const bbWindow = closes.slice(-20);
  const bbMean = bbWindow.reduce((a, b) => a + b, 0) / Math.max(1, bbWindow.length);
  const variance = bbWindow.reduce((a, b) => a + (b - bbMean) ** 2, 0) / Math.max(1, bbWindow.length);
  const stdDev = Math.sqrt(variance);
  const bbUpper = bbMean + 2 * stdDev;
  const bbLower = bbMean - 2 * stdDev;

  const changePercent =
    first.close > 0 ? Number((((last.close - first.close) / first.close) * 100).toFixed(2)) : 0;

  let maScore = 0;
  maScore += last.close >= ema20 ? 0.5 : -0.5;
  maScore += ema20 >= ema50 ? 0.5 : -0.5;

  let oscScore = 0;
  if (rsi >= 55) oscScore += 0.45;
  else if (rsi <= 45) oscScore -= 0.45;
  oscScore += macd >= macdSignal ? 0.45 : -0.45;

  const recommendMa = Number(Math.max(-1, Math.min(1, maScore)).toFixed(2));
  const recommendOther = Number(Math.max(-1, Math.min(1, oscScore)).toFixed(2));
  const recommendAll = Number((recommendMa * 0.6 + recommendOther * 0.4).toFixed(2));

  const lookback = candles.slice(-24);
  const hi = Math.max(...lookback.map((c) => c.high));
  const lo = Math.min(...lookback.map((c) => c.low));
  const pivotMiddle = (hi + lo + prev.close) / 3;
  const pivotR1 = 2 * pivotMiddle - lo;
  const pivotS1 = 2 * pivotMiddle - hi;

  return {
    price: last.close,
    high: hi,
    low: lo,
    open: first.open,
    recommendAll,
    recommendMa,
    recommendOther,
    rsi,
    macd,
    macdSignal,
    ema20,
    ema50,
    changePercent,
    atr,
    adx,
    bbUpper,
    bbLower,
    pivotMiddle,
    pivotR1,
    pivotS1,
  };
}

export function formatDerivBar(epochSec: number, o: number, h: number, l: number, c: number): ServerOhlcBar {
  const d = new Date(epochSec * 1000);
  const timeLabel = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const fullDate = `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} ${timeLabel}`;
  return {
    time: epochSec,
    timeLabel,
    fullDate,
    open: o,
    high: h,
    low: l,
    close: c,
  };
}

export function buildDerivQuoteFromCandlesAndTick(params: {
  symbol: string;
  m15Candles?: ServerOhlcBar[];
  h1Candles?: ServerOhlcBar[];
  tickPrice?: number;
  bid?: number;
  ask?: number;
  nowIso?: string;
}) {
  const { symbol, m15Candles, h1Candles, tickPrice, bid, ask, nowIso = new Date().toISOString() } = params;
  const m15Tech = m15Candles && m15Candles.length >= 10 ? computeServerOhlcTechnicals(m15Candles) : null;
  const h1Tech = h1Candles && h1Candles.length >= 10 ? computeServerOhlcTechnicals(h1Candles) : null;
  const primary = m15Tech || h1Tech;
  const spotPrice = tickPrice && tickPrice > 0 ? tickPrice : primary?.price || 0;
  if (!(spotPrice > 0)) return null;

  const timeframeSignals: Record<string, Record<string, number | undefined>> = {};
  if (m15Tech) {
    timeframeSignals['15'] = {
      recommendAll: m15Tech.recommendAll,
      recommendMa: m15Tech.recommendMa,
      recommendOther: m15Tech.recommendOther,
      rsi: m15Tech.rsi,
      macd: m15Tech.macd,
      macdSignal: m15Tech.macdSignal,
      ema20: m15Tech.ema20,
      ema50: m15Tech.ema50,
      changePercent: m15Tech.changePercent,
      atr: m15Tech.atr,
      adx: m15Tech.adx,
      bbUpper: m15Tech.bbUpper,
      bbLower: m15Tech.bbLower,
    };
    timeframeSignals['5'] = timeframeSignals['15'];
  }
  if (h1Tech) {
    timeframeSignals['60'] = {
      recommendAll: h1Tech.recommendAll,
      recommendMa: h1Tech.recommendMa,
      recommendOther: h1Tech.recommendOther,
      rsi: h1Tech.rsi,
      macd: h1Tech.macd,
      macdSignal: h1Tech.macdSignal,
      ema20: h1Tech.ema20,
      ema50: h1Tech.ema50,
      changePercent: h1Tech.changePercent,
      atr: h1Tech.atr,
      adx: h1Tech.adx,
      bbUpper: h1Tech.bbUpper,
      bbLower: h1Tech.bbLower,
    };
    timeframeSignals['240'] = timeframeSignals['60'];
    timeframeSignals['1D'] = timeframeSignals['60'];
  }

  const refOpen = primary?.open && primary.open > 0 ? primary.open : spotPrice;
  const changePercent =
    refOpen > 0 ? Number((((spotPrice - refOpen) / refOpen) * 100).toFixed(2)) : primary?.changePercent ?? 0;
  const changeValue = Number((spotPrice - refOpen).toFixed(4));

  return {
    symbol,
    price: spotPrice,
    bid: typeof bid === 'number' && bid > 0 ? bid : undefined,
    ask: typeof ask === 'number' && ask > 0 ? ask : undefined,
    changePercent,
    changeValue,
    high: Math.max(h1Tech?.high || spotPrice, primary?.high || spotPrice, spotPrice),
    low: Math.min(h1Tech?.low || spotPrice, primary?.low || spotPrice, spotPrice),
    open: refOpen,
    time: nowIso,
    isFallback: false,
    recommendAll: primary?.recommendAll ?? 0,
    recommendMa: primary?.recommendMa ?? 0,
    recommendOther: primary?.recommendOther ?? 0,
    rsi: primary?.rsi ?? 50,
    macd: primary?.macd,
    macdSignal: primary?.macdSignal,
    ema20: primary?.ema20,
    ema50: primary?.ema50,
    atr: h1Tech?.atr || primary?.atr,
    adx: primary?.adx,
    bbUpper: primary?.bbUpper,
    bbLower: primary?.bbLower,
    pivotMiddle: h1Tech?.pivotMiddle || primary?.pivotMiddle,
    pivotR1: h1Tech?.pivotR1 || primary?.pivotR1,
    pivotS1: h1Tech?.pivotS1 || primary?.pivotS1,
    timeframeSignals: Object.keys(timeframeSignals).length > 0 ? timeframeSignals : undefined,
  };
}

// Server-side OHLCV candle store & live tick state
const candlesByKey = new Map<string, { bars: ServerOhlcBar[]; updatedAt: number }>();
const liveTickBySymbol = new Map<string, { price: number; bid?: number; ask?: number }>();

function candleKey(appSymbol: string, granularitySec: number): string {
  return `${appSymbol.toUpperCase()}::${granularitySec}`;
}

export function mapTimeframeToDerivGranularity(rawTf: string): number {
  const tf = rawTf.trim().toUpperCase();
  if (tf === '1M' && rawTf.trim() === '1m') return 60;
  if (tf === '3M' || tf === '5M') return 300;
  if (tf === '15M' || tf === '30M' || tf === '45M') return 900;
  if (tf === '1H' || tf === '2H') return 3600;
  if (tf === '4H') return 14400;
  return 86400;
}

export function getCachedServerDerivCandles(symbol: string, rawTf: string): ServerOhlcBar[] {
  const spec = resolveDerivSpec(symbol);
  if (!spec) return [];
  const gran = mapTimeframeToDerivGranularity(rawTf);
  const direct = candlesByKey.get(candleKey(spec.appSymbol, gran));
  if (direct && direct.bars.length >= 15) return direct.bars;
  // Fall back smoothly to 15m or 1H if requested granularity isn't cached yet
  return (
    candlesByKey.get(candleKey(spec.appSymbol, 900))?.bars ||
    candlesByKey.get(candleKey(spec.appSymbol, 3600))?.bars ||
    []
  );
}

export async function fetchServerDerivCandlesOnDemand(
  symbol: string,
  rawTf: string,
  count = 80
): Promise<ServerOhlcBar[]> {
  const spec = resolveDerivSpec(symbol);
  if (!spec) return [];
  const gran = mapTimeframeToDerivGranularity(rawTf);
  const key = candleKey(spec.appSymbol, gran);
  const existing = candlesByKey.get(key);
  if (existing && existing.bars.length >= 26 && Date.now() - existing.updatedAt < 25_000) {
    return existing.bars;
  }

  return new Promise((resolve) => {
    let settled = false;
    let ws: WebSocket | null = null;
    const finish = (bars: ServerOhlcBar[]) => {
      if (settled) return;
      settled = true;
      try {
        ws?.close();
      } catch {}
      resolve(bars);
    };
    const timer = setTimeout(() => finish(existing?.bars || []), 1800);
    try {
      ws = new WebSocket('wss://ws.derivws.com/websockets/v3?app_id=1089', {
        perMessageDeflate: false,
        headers: {
          Origin: 'https://app.deriv.com',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
      });
      ws.onopen = () => {
        ws?.send(
          JSON.stringify({
            ticks_history: spec.derivApiSymbol,
            adjust_start_time: 1,
            count,
            end: 'latest',
            style: 'candles',
            granularity: gran,
          })
        );
      };
      ws.onmessage = (event: any) => {
        try {
          const msg = parseWsMessagePayload(event);
          if (msg.msg_type === 'candles' && Array.isArray(msg.candles)) {
            const bars = msg.candles
              .map((c: any) =>
                formatDerivBar(Number(c.epoch), Number(c.open), Number(c.high), Number(c.low), Number(c.close))
              )
              .filter((b: ServerOhlcBar) => b.close > 0);
            if (bars.length >= 10) {
              candlesByKey.set(key, { bars, updatedAt: Date.now() });
            }
            clearTimeout(timer);
            finish(bars);
          } else if (msg.error) {
            clearTimeout(timer);
            finish(existing?.bars || []);
          }
        } catch {
          clearTimeout(timer);
          finish(existing?.bars || []);
        }
      };
      ws.onerror = () => {
        clearTimeout(timer);
        finish(existing?.bars || []);
      };
    } catch {
      clearTimeout(timer);
      finish(existing?.bars || []);
    }
  });
}

let derivFeedStarted = false;

export function startServerDerivWebSocketStream(
  onQuoteUpdate: (spec: DerivSymbolSpec, quote: NonNullable<ReturnType<typeof buildDerivQuoteFromCandlesAndTick>>) => void
): void {
  if (derivFeedStarted) return;
  derivFeedStarted = true;

  let socket: WebSocket | null = null;
  let candleRefreshTimer: NodeJS.Timeout | null = null;
  let pingTimer: NodeJS.Timeout | null = null;

  const emitForSpec = (spec: DerivSymbolSpec) => {
    const tick = liveTickBySymbol.get(spec.appSymbol);
    const m15 = candlesByKey.get(candleKey(spec.appSymbol, 900))?.bars;
    const h1 = candlesByKey.get(candleKey(spec.appSymbol, 3600))?.bars;
    const quote = buildDerivQuoteFromCandlesAndTick({
      symbol: spec.appSymbol,
      m15Candles: m15,
      h1Candles: h1,
      tickPrice: tick?.price,
      bid: tick?.bid,
      ask: tick?.ask,
    });
    if (quote) {
      onQuoteUpdate(spec, quote);
    }
  };

  const requestCandlesBatch = () => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    DERIV_SERVER_SPECS.forEach((spec, idx) => {
      setTimeout(() => {
        if (!socket || socket.readyState !== WebSocket.OPEN) return;
        try {
          socket.send(
            JSON.stringify({
              ticks_history: spec.derivApiSymbol,
              adjust_start_time: 1,
              count: 65,
              end: 'latest',
              style: 'candles',
              granularity: 900,
              req_id: idx * 2 + 1,
            })
          );
          socket.send(
            JSON.stringify({
              ticks_history: spec.derivApiSymbol,
              adjust_start_time: 1,
              count: 65,
              end: 'latest',
              style: 'candles',
              granularity: 3600,
              req_id: idx * 2 + 2,
            })
          );
        } catch {}
      }, idx * 45);
    });
  };

  const connect = () => {
    try {
      const ws = new WebSocket('wss://ws.derivws.com/websockets/v3?app_id=1089', {
        perMessageDeflate: false,
        headers: {
          Origin: 'https://app.deriv.com',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
      });
      socket = ws;

      ws.onopen = () => {
        // Subscribe to real-time ticks for core high-activity Deriv synthetics + pull full candles
        DERIV_SERVER_SPECS.forEach((spec, idx) => {
          setTimeout(() => {
            if (ws.readyState !== WebSocket.OPEN) return;
            try {
              ws.send(JSON.stringify({ ticks: spec.derivApiSymbol, subscribe: 1 }));
            } catch {}
          }, idx * 35);
        });
        requestCandlesBatch();
        if (candleRefreshTimer) clearInterval(candleRefreshTimer);
        candleRefreshTimer = setInterval(requestCandlesBatch, 45_000);
        if (pingTimer) clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ ping: 1 }));
            } catch {}
          }
        }, 25_000);
      };

      ws.onmessage = (event: any) => {
        try {
          const msg = parseWsMessagePayload(event);
          if (msg.msg_type === 'tick' && msg.tick) {
            const apiSym = String(msg.tick.symbol || '').toUpperCase();
            const spec = APP_BY_API_SYMBOL.get(apiSym);
            const price = Number(msg.tick.quote);
            if (spec && price > 0) {
              const bid = typeof msg.tick.bid === 'number' ? Number(msg.tick.bid) : undefined;
              const ask = typeof msg.tick.ask === 'number' ? Number(msg.tick.ask) : undefined;
              liveTickBySymbol.set(spec.appSymbol, { price, bid, ask });
              // Keep latest cached 15m/1H bar close in sync with live tick
              for (const gran of [900, 3600]) {
                const entry = candlesByKey.get(candleKey(spec.appSymbol, gran));
                if (entry && entry.bars.length > 0) {
                  const last = entry.bars[entry.bars.length - 1];
                  last.close = price;
                  if (price > last.high) last.high = price;
                  if (price < last.low) last.low = price;
                }
              }
              emitForSpec(spec);
            }
          } else if (msg.msg_type === 'candles' && Array.isArray(msg.candles)) {
            const reqId = Number(msg.req_id);
            if (reqId > 0) {
              const idx = Math.floor((reqId - 1) / 2);
              const isH1 = reqId % 2 === 0;
              const spec = DERIV_SERVER_SPECS[idx];
              if (spec) {
                const bars: ServerOhlcBar[] = msg.candles
                  .map((c: any) =>
                    formatDerivBar(
                      Number(c.epoch),
                      Number(c.open),
                      Number(c.high),
                      Number(c.low),
                      Number(c.close)
                    )
                  )
                  .filter((b: ServerOhlcBar) => b.close > 0);
                if (bars.length >= 10) {
                  candlesByKey.set(candleKey(spec.appSymbol, isH1 ? 3600 : 900), {
                    bars,
                    updatedAt: Date.now(),
                  });
                  emitForSpec(spec);
                }
              }
            }
          }
        } catch {}
      };

      ws.onerror = () => {};
      ws.onclose = () => {
        if (candleRefreshTimer) {
          clearInterval(candleRefreshTimer);
          candleRefreshTimer = null;
        }
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        setTimeout(connect, 4000);
      };
    } catch {
      setTimeout(connect, 5000);
    }
  };

  connect();
}
