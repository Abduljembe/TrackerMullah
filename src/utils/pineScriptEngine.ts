import type { Candle } from './stockCandles.ts';

export type PineScriptType = 'indicator' | 'strategy';

export interface PineInputDef {
  key: string;
  title: string;
  inputType: 'int' | 'float' | 'bool' | 'string' | 'source';
  defaultValue: number | boolean | string;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
}

export interface PinePlotPoint {
  time: number;
  value: number;
  color?: string;
}

export interface PinePlotSeries {
  id: string;
  title: string;
  color: string;
  linewidth: number;
  style: 'line' | 'histogram' | 'stepline' | 'circles';
  overlay: boolean;
  data: PinePlotPoint[];
}

export interface PineHLine {
  id: string;
  title: string;
  price: number;
  color: string;
  linestyle: 'solid' | 'dashed' | 'dotted';
  overlay: boolean;
}

export interface PineChartMarker {
  time: number;
  position: 'aboveBar' | 'belowBar' | 'inBar';
  shape: 'arrowUp' | 'arrowDown' | 'circle' | 'square';
  color: string;
  text: string;
}

export interface PineExecutedTrade {
  id: string;
  side: 'LONG' | 'SHORT';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  pnlPct: number;
  exitReason: 'Signal' | 'Reverse' | 'Stop Loss' | 'Take Profit' | 'Open Mark';
}

export interface PineStrategyMetrics {
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netProfitPct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  openPosition?: {
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    unrealizedPnlPct: number;
  };
  trades: PineExecutedTrade[];
}

export interface PineDiagnostic {
  line: number;
  message: string;
}

export interface PineScriptMeta {
  version: number;
  title: string;
  shorttitle: string;
  type: PineScriptType;
  overlay: boolean;
}

export interface PineLatestSignal {
  time: number;
  barIndex: number;
  action: 'BUY' | 'SELL' | 'EXIT';
  text: string;
  price: number;
  stopPrice?: number;
  limitPrice?: number;
  isCurrentOpenBar: boolean;
}

export interface PineOptimizationCandidate {
  rank: number;
  overrides: Record<string, number | boolean | string>;
  netProfitPct: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  totalTrades: number;
  score: number;
}

export interface PineRunResult {
  ok: boolean;
  errors: PineDiagnostic[];
  warnings: string[];
  meta: PineScriptMeta;
  inputs: PineInputDef[];
  plots: PinePlotSeries[];
  hlines: PineHLine[];
  markers: PineChartMarker[];
  strategyMetrics?: PineStrategyMetrics;
  latestSignal?: PineLatestSignal;
}

export interface ActivePineScript {
  id: string;
  name: string;
  code: string;
  enabled: boolean;
  source: 'preset' | 'custom' | 'ai' | 'file';
  inputOverrides?: Record<string, number | boolean | string>;
  explanation?: string;
  updatedAt: number;
}

export interface PinePresetTemplate {
  id: string;
  name: string;
  category: 'Strategy' | 'Overlay' | 'Oscillator';
  description: string;
  code: string;
}

export const PINE_PRESET_TEMPLATES: PinePresetTemplate[] = [
  {
    id: 'ema-cross-strategy',
    name: 'EMA 9 / 21 Crossover Strategy',
    category: 'Strategy',
    description: 'Fast/slow EMA crossover trend entries with ATR stop-loss & take-profit exits.',
    code: `//@version=5
strategy("EMA 9/21 ATR Strategy", shorttitle="EMA Cross", overlay=true)

fastLen = input.int(9, "Fast EMA", minval=2, maxval=100)
slowLen = input.int(21, "Slow EMA", minval=5, maxval=200)
atrLen = input.int(14, "ATR Length", minval=5, maxval=50)
slMult = input.float(1.8, "SL ATR Mult", minval=0.5, maxval=5.0)
tpMult = input.float(3.0, "TP ATR Mult", minval=0.5, maxval=8.0)

fastEma = ta.ema(close, fastLen)
slowEma = ta.ema(close, slowLen)
atrVal = ta.atr(atrLen)

plot(fastEma, title="EMA Fast", color=#0df2c9, linewidth=2)
plot(slowEma, title="EMA Slow", color=#f59e0b, linewidth=2)

longCond = ta.crossover(fastEma, slowEma)
shortCond = ta.crossunder(fastEma, slowEma)

if longCond
    strategy.entry("Long", strategy.long)
    strategy.exit("Long Exit", from_entry="Long", stop=close - atrVal * slMult, limit=close + atrVal * tpMult)

if shortCond
    strategy.entry("Short", strategy.short)
    strategy.exit("Short Exit", from_entry="Short", stop=close + atrVal * slMult, limit=close - atrVal * tpMult)`,
  },
  {
    id: 'supertrend-strategy',
    name: 'SuperTrend ATR Trend Rider',
    category: 'Strategy',
    description: 'Adaptive ATR SuperTrend bands with directional flip markers and trend coloring.',
    code: `//@version=5
strategy("SuperTrend Trend Rider", shorttitle="SuperTrend", overlay=true)

factor = input.float(2.8, "ATR Multiplier", minval=1.0, maxval=6.0)
atrPeriod = input.int(10, "ATR Period", minval=3, maxval=50)

[supertrend, direction] = ta.supertrend(factor, atrPeriod)

upTrend = direction < 0 ? supertrend : na
downTrend = direction > 0 ? supertrend : na

plot(upTrend, title="SuperTrend Bull", color=#10b981, linewidth=2)
plot(downTrend, title="SuperTrend Bear", color=#f43f5e, linewidth=2)

bullFlip = ta.crossunder(direction, 0)
bearFlip = ta.crossover(direction, 0)

if bullFlip
    strategy.entry("ST Long", strategy.long)

if bearFlip
    strategy.entry("ST Short", strategy.short)`,
  },
  {
    id: 'bb-rsi-reversion',
    name: 'Bollinger + RSI Mean Reversion',
    category: 'Strategy',
    description: 'Buys oversold lower Bollinger pierces with RSI confirmation and targets middle band.',
    code: `//@version=5
strategy("BB + RSI Mean Reversion", shorttitle="BB+RSI", overlay=true)

bbLen = input.int(20, "BB Length", minval=5, maxval=100)
bbMult = input.float(2.0, "BB StdDev", minval=1.0, maxval=4.0)
rsiLen = input.int(14, "RSI Length", minval=5, maxval=50)
rsiLow = input.int(34, "RSI Oversold", minval=10, maxval=45)
rsiHigh = input.int(66, "RSI Overbought", minval=55, maxval=90)

[basis, upper, lower] = ta.bb(close, bbLen, bbMult)
rsiVal = ta.rsi(close, rsiLen)
atrVal = ta.atr(14)

plot(upper, title="BB Upper", color=#a855f7, linewidth=1)
plot(basis, title="BB Basis", color=#64748b, linewidth=1)
plot(lower, title="BB Lower", color=#38bdf8, linewidth=1)

buySig = close < lower and rsiVal < rsiLow
sellSig = close > upper and rsiVal > rsiHigh

if buySig
    strategy.entry("BB Long", strategy.long)
    strategy.exit("BB Long TP/SL", from_entry="BB Long", limit=basis, stop=close - atrVal * 1.6)

if sellSig
    strategy.entry("BB Short", strategy.short)
    strategy.exit("BB Short TP/SL", from_entry="BB Short", limit=basis, stop=close + atrVal * 1.6)`,
  },
  {
    id: 'rsi-oscillator',
    name: 'RSI Momentum + Signal Zones',
    category: 'Oscillator',
    description: 'Dedicated sub-pane RSI oscillator with 70/30 thresholds and crossover markers.',
    code: `//@version=5
indicator("RSI Momentum Zones", shorttitle="RSI 14", overlay=false)

len = input.int(14, "RSI Length", minval=2, maxval=100)
ob = input.int(70, "Overbought", minval=55, maxval=95)
os = input.int(30, "Oversold", minval=5, maxval=45)

rsiVal = ta.rsi(close, len)
rsiMa = ta.ema(rsiVal, 9)

plot(rsiVal, title="RSI", color=#0df2c9, linewidth=2)
plot(rsiMa, title="RSI Signal", color=#f59e0b, linewidth=1)
hline(ob, title="Overbought", color=#f43f5e, linestyle=hline.style_dashed)
hline(50, title="Midline", color=#475569, linestyle=hline.style_dotted)
hline(os, title="Oversold", color=#10b981, linestyle=hline.style_dashed)

plotshape(ta.crossover(rsiVal, os), title="RSI Bull", location=location.belowbar, color=#10b981, style=shape.triangleup, text="RSI+")
plotshape(ta.crossunder(rsiVal, ob), title="RSI Bear", location=location.abovebar, color=#f43f5e, style=shape.triangledown, text="RSI-")`,
  },
  {
    id: 'macd-subpane',
    name: 'MACD (12, 26, 9) Histogram & Cross',
    category: 'Oscillator',
    description: 'Sub-pane MACD line, signal EMA, momentum histogram, and zero/signal triggers.',
    code: `//@version=5
indicator("MACD Momentum", shorttitle="MACD", overlay=false)

fast = input.int(12, "Fast Length", minval=2, maxval=100)
slow = input.int(26, "Slow Length", minval=5, maxval=200)
sig = input.int(9, "Signal Length", minval=2, maxval=50)

[macdLine, signalLine, histLine] = ta.macd(close, fast, slow, sig)

plot(histLine, title="MACD Hist", color=#38bdf8, style=plot.style_histogram, linewidth=2)
plot(macdLine, title="MACD", color=#0df2c9, linewidth=2)
plot(signalLine, title="Signal", color=#f59e0b, linewidth=2)
hline(0, title="Zero", color=#475569, linestyle=hline.style_dashed)

plotshape(ta.crossover(macdLine, signalLine), title="MACD Bull", location=location.belowbar, color=#10b981, style=shape.triangleup, text="MACD+")
plotshape(ta.crossunder(macdLine, signalLine), title="MACD Bear", location=location.abovebar, color=#f43f5e, style=shape.triangledown, text="MACD-")`,
  },
];

// ---------- TOKENIZER & PARSER ----------

type TokenType =
  | 'NUMBER'
  | 'STRING'
  | 'COLOR'
  | 'BOOL'
  | 'NA'
  | 'IDENT'
  | 'OP'
  | 'LPAREN'
  | 'RPAREN'
  | 'LBRACKET'
  | 'RBRACKET'
  | 'COMMA'
  | 'DOT'
  | 'QUESTION'
  | 'COLON'
  | 'ASSIGN'
  | 'REASSIGN'
  | 'EOF';

interface Token {
  type: TokenType;
  value: string;
  line: number;
}

const COLOR_MAP: Record<string, string> = {
  green: '#10b981',
  lime: '#22c55e',
  teal: '#0df2c9',
  aqua: '#06b6d4',
  blue: '#3b82f6',
  navy: '#1d4ed8',
  red: '#f43f5e',
  maroon: '#be123c',
  orange: '#f97316',
  yellow: '#eab308',
  purple: '#a855f7',
  fuchsia: '#d946ef',
  white: '#f8fafc',
  silver: '#cbd5e1',
  gray: '#64748b',
  grey: '#64748b',
  black: '#0f172a',
};

function tokenizeExpression(src: string, line: number): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    // Comments
    if (ch === '/' && src[i + 1] === '/') {
      break;
    }
    // Strings
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let str = '';
      while (i < src.length && src[i] !== quote) {
        if (src[i] === '\\' && i + 1 < src.length) {
          i++;
        }
        str += src[i++];
      }
      i++; // closing quote
      tokens.push({ type: 'STRING', value: str, line });
      continue;
    }
    // Hex color
    if (ch === '#') {
      let hex = '#';
      i++;
      while (i < src.length && /[0-9a-fA-F]/.test(src[i])) {
        hex += src[i++];
      }
      tokens.push({ type: 'COLOR', value: hex.slice(0, 7), line });
      continue;
    }
    // Numbers
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let num = '';
      while (i < src.length && /[0-9.]/.test(src[i])) {
        num += src[i++];
      }
      tokens.push({ type: 'NUMBER', value: num, line });
      continue;
    }
    // Multi-char ops
    const two = src.slice(i, i + 2);
    if (two === ':=' || two === '==' || two === '!=' || two === '>=' || two === '<=') {
      if (two === ':=') {
        tokens.push({ type: 'REASSIGN', value: ':=', line });
      } else {
        tokens.push({ type: 'OP', value: two, line });
      }
      i += 2;
      continue;
    }
    // Single-char punctuation
    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: ch, line });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ch, line });
      i++;
      continue;
    }
    if (ch === '[') {
      tokens.push({ type: 'LBRACKET', value: ch, line });
      i++;
      continue;
    }
    if (ch === ']') {
      tokens.push({ type: 'RBRACKET', value: ch, line });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ch, line });
      i++;
      continue;
    }
    if (ch === '.') {
      tokens.push({ type: 'DOT', value: ch, line });
      i++;
      continue;
    }
    if (ch === '?') {
      tokens.push({ type: 'QUESTION', value: ch, line });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'COLON', value: ch, line });
      i++;
      continue;
    }
    if (ch === '=') {
      tokens.push({ type: 'ASSIGN', value: ch, line });
      i++;
      continue;
    }
    if ('+-*/%><!'.includes(ch)) {
      tokens.push({ type: 'OP', value: ch, line });
      i++;
      continue;
    }
    // Identifiers & keywords
    if (/[a-zA-Z_]/.test(ch)) {
      let ident = '';
      while (i < src.length && /[a-zA-Z0-9_]/.test(src[i])) {
        ident += src[i++];
      }
      if (ident === 'true' || ident === 'false') {
        tokens.push({ type: 'BOOL', value: ident, line });
      } else if (ident === 'na') {
        tokens.push({ type: 'NA', value: 'na', line });
      } else if (ident === 'and' || ident === 'or' || ident === 'not') {
        tokens.push({ type: 'OP', value: ident, line });
      } else {
        tokens.push({ type: 'IDENT', value: ident, line });
      }
      continue;
    }
    throw new Error(`Unexpected character '${ch}'`);
  }
  tokens.push({ type: 'EOF', value: '', line });
  return tokens;
}

// ---------- AST TYPES ----------

let nextNodeUid = 1;
function genNodeId(): number {
  return nextNodeUid++;
}

type Expr =
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'bool'; value: boolean }
  | { kind: 'na' }
  | { kind: 'ident'; name: string }
  | { kind: 'member'; object: Expr; prop: string }
  | { kind: 'subscript'; uid: number; target: Expr; index: Expr }
  | { kind: 'unary'; op: string; arg: Expr }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'ternary'; cond: Expr; whenTrue: Expr; whenFalse: Expr }
  | {
      kind: 'call';
      uid: number;
      callee: string;
      args: Array<{ name?: string; expr: Expr }>;
    };

type Stmt =
  | { kind: 'directive'; name: string; args: Array<{ name?: string; expr: Expr }>; line: number }
  | { kind: 'assign'; isVar: boolean; isReassign: boolean; target: string; expr: Expr; line: number }
  | { kind: 'tupleAssign'; targets: string[]; expr: Expr; line: number }
  | { kind: 'exprStmt'; expr: Expr; line: number }
  | { kind: 'if'; cond: Expr; thenBody: Stmt[]; elseBody: Stmt[]; line: number }
  | { kind: 'for'; varName: string; start: Expr; end: Expr; step?: Expr; body: Stmt[]; line: number };

class ExprParser {
  private pos = 0;
  private tokens: Token[];
  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.pos] || this.tokens[this.tokens.length - 1];
  }
  private consume(type?: TokenType): Token {
    const t = this.peek();
    if (type && t.type !== type) {
      throw new Error(`Expected ${type} but found '${t.value || t.type}'`);
    }
    this.pos++;
    return t;
  }

  parseFullExpr(): Expr {
    const expr = this.parseTernary();
    if (this.peek().type !== 'EOF') {
      throw new Error(`Unexpected token '${this.peek().value}'`);
    }
    return expr;
  }

  private parseTernary(): Expr {
    const cond = this.parseOr();
    if (this.peek().type === 'QUESTION') {
      this.consume('QUESTION');
      const whenTrue = this.parseTernary();
      this.consume('COLON');
      const whenFalse = this.parseTernary();
      return { kind: 'ternary', cond, whenTrue, whenFalse };
    }
    return cond;
  }

  private parseOr(): Expr {
    let left = this.parseAnd();
    while (this.peek().type === 'OP' && this.peek().value === 'or') {
      this.consume();
      const right = this.parseAnd();
      left = { kind: 'binary', op: 'or', left, right };
    }
    return left;
  }

  private parseAnd(): Expr {
    let left = this.parseEquality();
    while (this.peek().type === 'OP' && this.peek().value === 'and') {
      this.consume();
      const right = this.parseEquality();
      left = { kind: 'binary', op: 'and', left, right };
    }
    return left;
  }

  private parseEquality(): Expr {
    let left = this.parseCompare();
    while (this.peek().type === 'OP' && (this.peek().value === '==' || this.peek().value === '!=')) {
      const op = this.consume().value;
      const right = this.parseCompare();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseCompare(): Expr {
    let left = this.parseAddSub();
    while (
      this.peek().type === 'OP' &&
      (this.peek().value === '>' ||
        this.peek().value === '<' ||
        this.peek().value === '>=' ||
        this.peek().value === '<=')
    ) {
      const op = this.consume().value;
      const right = this.parseAddSub();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseAddSub(): Expr {
    let left = this.parseMulDiv();
    while (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMulDiv();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseMulDiv(): Expr {
    let left = this.parseUnary();
    while (
      this.peek().type === 'OP' &&
      (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')
    ) {
      const op = this.consume().value;
      const right = this.parseUnary();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): Expr {
    const t = this.peek();
    if (t.type === 'OP' && (t.value === '-' || t.value === '+' || t.value === 'not' || t.value === '!')) {
      this.consume();
      return { kind: 'unary', op: t.value === '!' ? 'not' : t.value, arg: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private exprToCallee(expr: Expr): string | null {
    if (expr.kind === 'ident') return expr.name;
    if (expr.kind === 'na') return 'na';
    if (expr.kind === 'member') {
      const base = this.exprToCallee(expr.object);
      return base ? `${base}.${expr.prop}` : null;
    }
    return null;
  }

  private parsePostfix(): Expr {
    let expr = this.parsePrimary();
    while (true) {
      if (this.peek().type === 'DOT') {
        this.consume('DOT');
        const prop = this.consume('IDENT').value;
        expr = { kind: 'member', object: expr, prop };
      } else if (this.peek().type === 'LPAREN') {
        const callee = this.exprToCallee(expr);
        if (!callee) {
          throw new Error('Invalid function call target');
        }
        this.consume('LPAREN');
        const args: Array<{ name?: string; expr: Expr }> = [];
        while (this.peek().type !== 'RPAREN') {
          if (
            this.peek().type === 'IDENT' &&
            this.tokens[this.pos + 1]?.type === 'ASSIGN'
          ) {
            const argName = this.consume('IDENT').value;
            this.consume('ASSIGN');
            const argExpr = this.parseTernary();
            args.push({ name: argName, expr: argExpr });
          } else {
            args.push({ expr: this.parseTernary() });
          }
          if (this.peek().type === 'COMMA') {
            this.consume('COMMA');
          } else {
            break;
          }
        }
        this.consume('RPAREN');
        expr = { kind: 'call', uid: genNodeId(), callee, args };
      } else if (this.peek().type === 'LBRACKET') {
        this.consume('LBRACKET');
        const index = this.parseTernary();
        this.consume('RBRACKET');
        expr = { kind: 'subscript', uid: genNodeId(), target: expr, index };
      } else {
        break;
      }
    }
    return expr;
  }

  private parsePrimary(): Expr {
    const t = this.peek();
    if (t.type === 'NUMBER') {
      this.consume();
      return { kind: 'number', value: parseFloat(t.value) };
    }
    if (t.type === 'STRING' || t.type === 'COLOR') {
      this.consume();
      return { kind: 'string', value: t.value };
    }
    if (t.type === 'BOOL') {
      this.consume();
      return { kind: 'bool', value: t.value === 'true' };
    }
    if (t.type === 'NA') {
      this.consume();
      return { kind: 'na' };
    }
    if (t.type === 'IDENT') {
      this.consume();
      return { kind: 'ident', name: t.value };
    }
    if (t.type === 'LPAREN') {
      this.consume('LPAREN');
      const inner = this.parseTernary();
      this.consume('RPAREN');
      return inner;
    }
    throw new Error(`Unexpected token '${t.value || t.type}' in expression`);
  }
}

interface LogicalLine {
  lineNumber: number;
  indent: number;
  text: string;
}

function stripComment(raw: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "'" && !inDouble && raw[i - 1] !== '\\') inSingle = !inSingle;
    else if (ch === '"' && !inSingle && raw[i - 1] !== '\\') inDouble = !inDouble;
    else if (!inSingle && !inDouble && ch === '/' && raw[i + 1] === '/') {
      return raw.slice(0, i);
    }
  }
  return raw;
}

function countBracketDelta(text: string): number {
  let delta = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !inDouble && text[i - 1] !== '\\') inSingle = !inSingle;
    else if (ch === '"' && !inSingle && text[i - 1] !== '\\') inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '(' || ch === '[') delta++;
      else if (ch === ')' || ch === ']') delta--;
    }
  }
  return delta;
}

function preprocessLines(code: string): { version: number; lines: LogicalLine[] } {
  const rawLines = code.split(/\r?\n/);
  let version = 5;
  const lines: LogicalLine[] = [];

  for (let idx = 0; idx < rawLines.length; idx++) {
    const raw = rawLines[idx];
    const vMatch = raw.match(/\/\/@version\s*=\s*(\d+)/);
    if (vMatch) {
      version = parseInt(vMatch[1], 10);
      continue;
    }
    const noComment = stripComment(raw);
    const trimmed = noComment.trim();
    if (!trimmed) continue;

    const leadingMatch = noComment.match(/^([ \t]*)/);
    const indentStr = leadingMatch ? leadingMatch[1].replace(/\t/g, '    ') : '';
    let indent = indentStr.length;
    let combined = trimmed;
    const startLine = idx + 1;

    // Join multi-line expressions enclosed in () / [] or trailing operators
    let bracketDepth = countBracketDelta(combined);
    while (
      idx + 1 < rawLines.length &&
      (bracketDepth > 0 || /[+\-*/?,:=]$|\b(?:and|or)$/.test(combined))
    ) {
      idx++;
      const nextNoComment = stripComment(rawLines[idx]).trim();
      if (!nextNoComment) continue;
      combined += ' ' + nextNoComment;
      bracketDepth += countBracketDelta(nextNoComment);
    }

    lines.push({ lineNumber: startLine, indent, text: combined });
  }

  return { version, lines };
}

function splitTopLevelAssign(text: string): { left: string; op: '=' | ':='; right: string } | null {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !inDouble && text[i - 1] !== '\\') inSingle = !inSingle;
    else if (ch === '"' && !inSingle && text[i - 1] !== '\\') inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
      else if (depth === 0) {
        if (text[i] === ':' && text[i + 1] === '=') {
          return { left: text.slice(0, i).trim(), op: ':=', right: text.slice(i + 2).trim() };
        }
        if (
          text[i] === '=' &&
          text[i - 1] !== '!' &&
          text[i - 1] !== '=' &&
          text[i - 1] !== '>' &&
          text[i - 1] !== '<' &&
          text[i + 1] !== '='
        ) {
          return { left: text.slice(0, i).trim(), op: '=', right: text.slice(i + 1).trim() };
        }
      }
    }
  }
  return null;
}

function parseProgram(lines: LogicalLine[]): { stmts: Stmt[]; errors: PineDiagnostic[] } {
  const errors: PineDiagnostic[] = [];
  let cursor = 0;

  function parseBlock(minIndent: number): Stmt[] {
    const body: Stmt[] = [];
    while (cursor < lines.length) {
      const line = lines[cursor];
      if (line.indent < minIndent) break;

      if (line.text.startsWith('else ') || line.text === 'else') {
        break;
      }

      if (line.text.startsWith('if ') || line.text.startsWith('if(')) {
        cursor++;
        try {
          const condStr = line.text.slice(2).trim();
          const condExpr = new ExprParser(tokenizeExpression(condStr, line.lineNumber)).parseFullExpr();
          const thenIndent =
            cursor < lines.length && lines[cursor].indent > line.indent ? lines[cursor].indent : line.indent + 4;
          const thenBody = cursor < lines.length && lines[cursor].indent > line.indent ? parseBlock(thenIndent) : [];
          let elseBody: Stmt[] = [];
          if (
            cursor < lines.length &&
            lines[cursor].indent === line.indent &&
            (lines[cursor].text === 'else' || lines[cursor].text.startsWith('else '))
          ) {
            const elseLine = lines[cursor++];
            if (elseLine.text.startsWith('else if')) {
              const nestedIfLine: LogicalLine = {
                lineNumber: elseLine.lineNumber,
                indent: elseLine.indent,
                text: elseLine.text.slice(5).trim(),
              };
              const tempLines = [nestedIfLine];
              while (cursor < lines.length && lines[cursor].indent > elseLine.indent) {
                tempLines.push(lines[cursor++]);
              }
              elseBody = parseProgram(tempLines).stmts;
            } else if (cursor < lines.length && lines[cursor].indent > elseLine.indent) {
              elseBody = parseBlock(lines[cursor].indent);
            }
          }
          body.push({ kind: 'if', cond: condExpr, thenBody, elseBody, line: line.lineNumber });
        } catch (err) {
          errors.push({
            line: line.lineNumber,
            message: err instanceof Error ? err.message : 'Invalid if statement',
          });
        }
        continue;
      }

      if (line.text.startsWith('for ')) {
        cursor++;
        const forMatch = line.text.match(/^for\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+?)\s+to\s+(.+?)(?:\s+by\s+(.+))?$/);
        if (!forMatch) {
          errors.push({ line: line.lineNumber, message: 'Invalid for-loop syntax. Expected: for i = start to end' });
          continue;
        }
        try {
          const start = new ExprParser(tokenizeExpression(forMatch[2], line.lineNumber)).parseFullExpr();
          const end = new ExprParser(tokenizeExpression(forMatch[3], line.lineNumber)).parseFullExpr();
          const step = forMatch[4]
            ? new ExprParser(tokenizeExpression(forMatch[4], line.lineNumber)).parseFullExpr()
            : undefined;
          const loopBody =
            cursor < lines.length && lines[cursor].indent > line.indent ? parseBlock(lines[cursor].indent) : [];
          body.push({ kind: 'for', varName: forMatch[1], start, end, step, body: loopBody, line: line.lineNumber });
        } catch (err) {
          errors.push({ line: line.lineNumber, message: err instanceof Error ? err.message : 'Invalid for loop' });
        }
        continue;
      }

      cursor++;
      try {
        const assignSplit = splitTopLevelAssign(line.text);
        if (assignSplit) {
          const { left, op, right } = assignSplit;
          const rhsExpr = new ExprParser(tokenizeExpression(right, line.lineNumber)).parseFullExpr();

          if (left.startsWith('[') && left.endsWith(']')) {
            const targets = left
              .slice(1, -1)
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            body.push({ kind: 'tupleAssign', targets, expr: rhsExpr, line: line.lineNumber });
          } else {
            let isVar = false;
            let varName = left;
            if (varName.startsWith('var ')) {
              isVar = true;
              varName = varName.slice(4).trim();
            } else if (varName.startsWith('varip ')) {
              isVar = true;
              varName = varName.slice(6).trim();
            }
            // Strip optional type annotation (int x = ..., float y = ..., bool z = ...)
            const typeMatch = varName.match(/^(?:int|float|bool|string|color|series\s+\w+)\s+([a-zA-Z_][a-zA-Z0-9_]*)$/);
            if (typeMatch) {
              varName = typeMatch[1];
            }
            if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(varName)) {
              throw new Error(`Invalid assignment target '${left}'`);
            }
            body.push({
              kind: 'assign',
              isVar,
              isReassign: op === ':=',
              target: varName,
              expr: rhsExpr,
              line: line.lineNumber,
            });
          }
        } else {
          const expr = new ExprParser(tokenizeExpression(line.text, line.lineNumber)).parseFullExpr();
          if (
            expr.kind === 'call' &&
            (expr.callee === 'indicator' || expr.callee === 'study' || expr.callee === 'strategy')
          ) {
            body.push({ kind: 'directive', name: expr.callee, args: expr.args, line: line.lineNumber });
          } else {
            body.push({ kind: 'exprStmt', expr, line: line.lineNumber });
          }
        }
      } catch (err) {
        errors.push({
          line: line.lineNumber,
          message: err instanceof Error ? err.message : 'Syntax error',
        });
      }
    }
    return body;
  }

  const stmts = parseBlock(0);
  return { stmts, errors };
}

// ---------- INTERPRETER & TA BUILT-INS ----------

type PineVal = number | boolean | string | null | PineVal[];

function isNaVal(v: PineVal): boolean {
  return v === null || (typeof v === 'number' && !Number.isFinite(v));
}

function toNum(v: PineVal): number {
  if (v === null) return NaN;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const p = Number(v);
  return Number.isFinite(p) ? p : NaN;
}

function toBool(v: PineVal): boolean {
  if (v === null) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) && v !== 0;
  return v.length > 0;
}

interface CallHistoryState {
  inputs: number[][];
  outputs: PineVal[];
  aux: Record<string, any>;
}

interface OpenPositionState {
  id: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  entryTime: number;
  entryBar: number;
  stopPrice?: number;
  limitPrice?: number;
}

export function compileAndRunPineScript(
  code: string,
  candles: Candle[],
  inputOverrides?: Record<string, number | boolean | string>
): PineRunResult {
  nextNodeUid = 1;
  const warnings: string[] = [];
  const meta: PineScriptMeta = {
    version: 5,
    title: 'Custom Pine Script',
    shorttitle: 'Pine',
    type: 'indicator',
    overlay: true,
  };

  if (!code || !code.trim()) {
    return {
      ok: false,
      errors: [{ line: 1, message: 'Pine Script editor is empty.' }],
      warnings,
      meta,
      inputs: [],
      plots: [],
      hlines: [],
      markers: [],
    };
  }

  const { version, lines } = preprocessLines(code);
  meta.version = version;
  const { stmts, errors } = parseProgram(lines);

  if (errors.length > 0) {
    return {
      ok: false,
      errors,
      warnings,
      meta,
      inputs: [],
      plots: [],
      hlines: [],
      markers: [],
    };
  }

  if (!candles || candles.length === 0) {
    return {
      ok: true,
      errors: [],
      warnings: ['No chart candles loaded yet.'],
      meta,
      inputs: [],
      plots: [],
      hlines: [],
      markers: [],
    };
  }

  // Extract metadata & inputs first before bar loop
  const inputsMap = new Map<string, PineInputDef>();
  const plotsMap = new Map<string, PinePlotSeries>();
  const hlinesList: PineHLine[] = [];
  const hlineAdded = new Set<string>();
  const markers: PineChartMarker[] = [];

  // Variable storage: variable name -> per-bar history array
  const varSeries = new Map<string, PineVal[]>();
  const varCurrent = new Map<string, PineVal>();
  const varStickyNames = new Set<string>();

  // Expression/Call caches indexed by uid -> per-bar arrays
  const exprSeriesCache = new Map<number, PineVal[]>();
  const callStates = new Map<number, CallHistoryState>();

  // Strategy simulation state
  const openPosRef: { current: OpenPositionState | null } = { current: null };
  const executedTrades: PineExecutedTrade[] = [];
  let latestSignalEvent: PineLatestSignal | undefined;

  const getCallState = (uid: number): CallHistoryState => {
    let st = callStates.get(uid);
    if (!st) {
      st = { inputs: [], outputs: [], aux: {} };
      callStates.set(uid, st);
    }
    return st;
  };

  const resolveBuiltinSeriesAtBar = (name: string, barIdx: number): PineVal => {
    if (barIdx < 0 || barIdx >= candles.length) return NaN;
    const c = candles[barIdx];
    switch (name) {
      case 'open':
        return c.open;
      case 'high':
        return c.high;
      case 'low':
        return c.low;
      case 'close':
        return c.close;
      case 'volume':
        return c.volume;
      case 'hl2':
        return (c.high + c.low) / 2;
      case 'hlc3':
        return (c.high + c.low + c.close) / 3;
      case 'ohlc4':
        return (c.open + c.high + c.low + c.close) / 4;
      case 'tr': {
        if (barIdx === 0) return c.high - c.low;
        const prevClose = candles[barIdx - 1].close;
        return Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
      }
      case 'bar_index':
        return barIdx;
      case 'time':
        return c.time * 1000;
      case 'last_bar_index':
        return candles.length - 1;
      case 'syminfo.ticker':
        return 'ASSET';
      default:
        return NaN;
    }
  };

  const resolveNamespaceConst = (expr: Expr): PineVal | undefined => {
    if (expr.kind === 'member' && expr.object.kind === 'ident') {
      const ns = expr.object.name;
      const prop = expr.prop;
      if (ns === 'color') {
        return COLOR_MAP[prop.toLowerCase()] || '#0df2c9';
      }
      if (ns === 'strategy') {
        if (prop === 'long') return 'LONG';
        if (prop === 'short') return 'SHORT';
        if (prop === 'cash') return 'cash';
        if (prop === 'percent_of_equity') return 'percent_of_equity';
      }
      if (ns === 'location') return prop;
      if (ns === 'shape') return prop;
      if (ns === 'plot') return prop;
      if (ns === 'hline') return prop;
      if (ns === 'size') return prop;
      if (ns === 'ta' && prop === 'tr') return 'BUILTIN_TR';
      if (ns === 'math') {
        if (prop === 'pi') return Math.PI;
        if (prop === 'e') return Math.E;
      }
    }
    return undefined;
  };

  const findArg = (
    args: Array<{ name?: string; expr: Expr }>,
    posIdx: number,
    ...names: string[]
  ): Expr | undefined => {
    for (const n of names) {
      const named = args.find((a) => a.name === n);
      if (named) return named.expr;
    }
    if (posIdx >= 0 && posIdx < args.length && !args[posIdx].name) {
      return args[posIdx].expr;
    }
    return undefined;
  };

  const parseInputCall = (targetName: string, callee: string, args: Array<{ name?: string; expr: Expr }>, barIdx: number): PineVal => {
    const defvalExpr = findArg(args, 0, 'defval');
    const titleExpr = findArg(args, 1, 'title');
    const minExpr = findArg(args, -1, 'minval');
    const maxExpr = findArg(args, -1, 'maxval');
    const stepExpr = findArg(args, -1, 'step');

    const rawDefault = defvalExpr ? evalExpr(defvalExpr, barIdx) : 14;
    const rawTitle = titleExpr ? String(evalExpr(titleExpr, barIdx) ?? targetName) : targetName;

    let inputType: PineInputDef['inputType'] = 'float';
    if (callee === 'input.int') inputType = 'int';
    else if (callee === 'input.float') inputType = 'float';
    else if (callee === 'input.bool') inputType = 'bool';
    else if (callee === 'input.string') inputType = 'string';
    else if (callee === 'input.source') inputType = 'source';
    else if (typeof rawDefault === 'boolean') inputType = 'bool';
    else if (typeof rawDefault === 'string') inputType = 'string';
    else if (Number.isInteger(Number(rawDefault))) inputType = 'int';

    let normalizedDefault: number | boolean | string =
      typeof rawDefault === 'boolean' || typeof rawDefault === 'string'
        ? rawDefault
        : Number.isFinite(toNum(rawDefault))
        ? toNum(rawDefault)
        : 14;

    if (inputType === 'source') {
      const srcExpr = defvalExpr;
      if (srcExpr?.kind === 'ident') normalizedDefault = srcExpr.name;
      else normalizedDefault = 'close';
    }

    if (!inputsMap.has(targetName)) {
      inputsMap.set(targetName, {
        key: targetName,
        title: rawTitle,
        inputType,
        defaultValue: normalizedDefault,
        min: minExpr ? toNum(evalExpr(minExpr, barIdx)) : undefined,
        max: maxExpr ? toNum(evalExpr(maxExpr, barIdx)) : undefined,
        step: stepExpr ? toNum(evalExpr(stepExpr, barIdx)) : undefined,
      });
    }

    const override = inputOverrides?.[targetName];
    if (override !== undefined) {
      if (inputType === 'source' && typeof override === 'string') {
        return resolveBuiltinSeriesAtBar(override, barIdx);
      }
      return override;
    }

    if (inputType === 'source') {
      return resolveBuiltinSeriesAtBar(String(normalizedDefault), barIdx);
    }
    return normalizedDefault;
  };

  const evalCall = (expr: Extract<Expr, { kind: 'call' }>, barIdx: number): PineVal => {
    const rawCallee = expr.callee;
    // Normalize v4 unscoped TA/Math aliases to v5 namespace
    const v4Aliases: Record<string, string> = {
      sma: 'ta.sma',
      ema: 'ta.ema',
      rma: 'ta.rma',
      wma: 'ta.wma',
      rsi: 'ta.rsi',
      macd: 'ta.macd',
      bb: 'ta.bb',
      atr: 'ta.atr',
      tr: 'ta.tr',
      highest: 'ta.highest',
      lowest: 'ta.lowest',
      crossover: 'ta.crossover',
      crossunder: 'ta.crossunder',
      change: 'ta.change',
      stdev: 'ta.stdev',
      vwap: 'ta.vwap',
      stoch: 'ta.stoch',
      supertrend: 'ta.supertrend',
      dmi: 'ta.dmi',
      rising: 'ta.rising',
      falling: 'ta.falling',
      valuewhen: 'ta.valuewhen',
      barssince: 'ta.barssince',
      cum: 'ta.cum',
      abs: 'math.abs',
      max: 'math.max',
      min: 'math.min',
      round: 'math.round',
      sqrt: 'math.sqrt',
      log: 'math.log',
      pow: 'math.pow',
      floor: 'math.floor',
      ceil: 'math.ceil',
      sign: 'math.sign',
    };
    const fn = v4Aliases[rawCallee] || rawCallee;

    // 1. Utility / Math / Color
    if (fn === 'int') {
      const val = toNum(evalExpr(expr.args[0]?.expr, barIdx));
      return Number.isFinite(val) ? Math.trunc(val) : NaN;
    }
    if (fn === 'float') {
      return toNum(evalExpr(expr.args[0]?.expr, barIdx));
    }
    if (fn === 'bool') {
      return toBool(evalExpr(expr.args[0]?.expr, barIdx));
    }
    if (fn === 'string' || fn === 'str.tostring') {
      const v = evalExpr(expr.args[0]?.expr, barIdx);
      return isNaVal(v) ? 'NaN' : String(v);
    }
    if (fn === 'nz') {
      const val = evalExpr(expr.args[0]?.expr, barIdx);
      const rep = expr.args[1] ? evalExpr(expr.args[1].expr, barIdx) : 0;
      return isNaVal(val) ? rep : val;
    }
    if (fn === 'na') {
      if (expr.args.length === 0) return NaN;
      const val = evalExpr(expr.args[0].expr, barIdx);
      return isNaVal(val);
    }
    if (fn === 'fixnan') {
      const st = getCallState(expr.uid);
      const val = toNum(evalExpr(expr.args[0]?.expr, barIdx));
      const prev = barIdx > 0 ? toNum(st.outputs[barIdx - 1]) : NaN;
      const out = Number.isFinite(val) ? val : prev;
      st.outputs[barIdx] = out;
      return out;
    }
    if (fn === 'color.new' || fn === 'color.rgb') {
      if (fn === 'color.new') {
        const c = String(evalExpr(expr.args[0]?.expr, barIdx) || '#0df2c9');
        return c;
      }
      const r = Math.max(0, Math.min(255, Math.round(toNum(evalExpr(expr.args[0]?.expr, barIdx)) || 0)));
      const g = Math.max(0, Math.min(255, Math.round(toNum(evalExpr(expr.args[1]?.expr, barIdx)) || 0)));
      const b = Math.max(0, Math.min(255, Math.round(toNum(evalExpr(expr.args[2]?.expr, barIdx)) || 0)));
      return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
    }

    if (fn.startsWith('math.')) {
      const vals = expr.args.map((a) => toNum(evalExpr(a.expr, barIdx)));
      switch (fn) {
        case 'math.abs':
          return Math.abs(vals[0]);
        case 'math.max':
          return Math.max(...vals.filter(Number.isFinite));
        case 'math.min':
          return Math.min(...vals.filter(Number.isFinite));
        case 'math.round':
          return Math.round(vals[0]);
        case 'math.floor':
          return Math.floor(vals[0]);
        case 'math.ceil':
          return Math.ceil(vals[0]);
        case 'math.sqrt':
          return Math.sqrt(vals[0]);
        case 'math.log':
          return Math.log(vals[0]);
        case 'math.pow':
          return Math.pow(vals[0], vals[1]);
        case 'math.sign':
          return Math.sign(vals[0]);
        case 'math.avg': {
          const valid = vals.filter(Number.isFinite);
          return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : NaN;
        }
      }
    }

    // 2. Technical Analysis (ta.*)
    if (fn.startsWith('ta.')) {
      const st = getCallState(expr.uid);

      if (fn === 'ta.sma') {
        const src = toNum(evalExpr(findArg(expr.args, 0, 'source'), barIdx));
        const len = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 1, 'length'), barIdx)) || 14));
        if (!st.inputs[0]) st.inputs[0] = [];
        st.inputs[0][barIdx] = src;
        if (barIdx < len - 1) {
          st.outputs[barIdx] = NaN;
          return NaN;
        }
        let sum = 0;
        for (let k = barIdx - len + 1; k <= barIdx; k++) {
          const v = st.inputs[0][k];
          if (!Number.isFinite(v)) {
            st.outputs[barIdx] = NaN;
            return NaN;
          }
          sum += v;
        }
        const out = sum / len;
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.wma') {
        const src = toNum(evalExpr(findArg(expr.args, 0, 'source'), barIdx));
        const len = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 1, 'length'), barIdx)) || 14));
        if (!st.inputs[0]) st.inputs[0] = [];
        st.inputs[0][barIdx] = src;
        if (barIdx < len - 1) {
          st.outputs[barIdx] = NaN;
          return NaN;
        }
        let norm = 0;
        let sum = 0;
        for (let k = 0; k < len; k++) {
          const v = st.inputs[0][barIdx - k];
          if (!Number.isFinite(v)) {
            st.outputs[barIdx] = NaN;
            return NaN;
          }
          const w = len - k;
          sum += v * w;
          norm += w;
        }
        const out = sum / norm;
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.ema' || fn === 'ta.rma') {
        const src = toNum(evalExpr(findArg(expr.args, 0, 'source'), barIdx));
        const len = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 1, 'length'), barIdx)) || 14));
        if (!st.inputs[0]) st.inputs[0] = [];
        st.inputs[0][barIdx] = src;
        const alpha = fn === 'ta.ema' ? 2 / (len + 1) : 1 / len;
        const prev = barIdx > 0 ? toNum(st.outputs[barIdx - 1]) : NaN;
        let out = NaN;
        if (!Number.isFinite(src)) {
          out = prev;
        } else if (!Number.isFinite(prev)) {
          // Seed with SMA once `len` valid points exist (or immediate seed if valid count >= len)
          const validSlice: number[] = [];
          for (let k = Math.max(0, barIdx - len + 1); k <= barIdx; k++) {
            if (Number.isFinite(st.inputs[0][k])) validSlice.push(st.inputs[0][k]);
          }
          if (validSlice.length === len) {
            out = validSlice.reduce((a, b) => a + b, 0) / len;
          } else if (barIdx === 0) {
            out = NaN;
          }
        } else {
          out = alpha * src + (1 - alpha) * prev;
        }
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.rsi') {
        const src = toNum(evalExpr(findArg(expr.args, 0, 'source'), barIdx));
        const len = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 1, 'length'), barIdx)) || 14));
        if (!st.inputs[0]) st.inputs[0] = [];
        st.inputs[0][barIdx] = src;
        if (barIdx === 0 || !Number.isFinite(src) || !Number.isFinite(st.inputs[0][barIdx - 1])) {
          st.outputs[barIdx] = NaN;
          return NaN;
        }
        const diff = src - st.inputs[0][barIdx - 1];
        const gain = diff > 0 ? diff : 0;
        const loss = diff < 0 ? -diff : 0;
        if (!st.aux.gains) {
          st.aux.gains = [];
          st.aux.losses = [];
          st.aux.avgGain = NaN;
          st.aux.avgLoss = NaN;
        }
        st.aux.gains[barIdx] = gain;
        st.aux.losses[barIdx] = loss;
        if (barIdx < len) {
          st.outputs[barIdx] = NaN;
          return NaN;
        }
        if (barIdx === len || !Number.isFinite(st.aux.avgGain)) {
          let gSum = 0;
          let lSum = 0;
          for (let k = barIdx - len + 1; k <= barIdx; k++) {
            gSum += st.aux.gains[k] || 0;
            lSum += st.aux.losses[k] || 0;
          }
          st.aux.avgGain = gSum / len;
          st.aux.avgLoss = lSum / len;
        } else {
          st.aux.avgGain = (st.aux.avgGain * (len - 1) + gain) / len;
          st.aux.avgLoss = (st.aux.avgLoss * (len - 1) + loss) / len;
        }
        const rsi =
          st.aux.avgLoss === 0
            ? 100
            : st.aux.avgGain === 0
            ? 0
            : 100 - 100 / (1 + st.aux.avgGain / st.aux.avgLoss);
        st.outputs[barIdx] = rsi;
        return rsi;
      }

      if (fn === 'ta.atr') {
        const len = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 0, 'length'), barIdx)) || 14));
        const trVal = toNum(resolveBuiltinSeriesAtBar('tr', barIdx));
        if (!st.inputs[0]) st.inputs[0] = [];
        st.inputs[0][barIdx] = trVal;
        const prev = barIdx > 0 ? toNum(st.outputs[barIdx - 1]) : NaN;
        let out = NaN;
        if (!Number.isFinite(prev)) {
          if (barIdx >= len - 1) {
            let sum = 0;
            for (let k = barIdx - len + 1; k <= barIdx; k++) sum += st.inputs[0][k];
            out = sum / len;
          }
        } else {
          out = (prev * (len - 1) + trVal) / len;
        }
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.tr') {
        const out = resolveBuiltinSeriesAtBar('tr', barIdx);
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.highest' || fn === 'ta.lowest') {
        const hasExplicitSource = expr.args.length >= 2;
        const srcVal = hasExplicitSource
          ? toNum(evalExpr(expr.args[0].expr, barIdx))
          : fn === 'ta.highest'
          ? candles[barIdx].high
          : candles[barIdx].low;
        const len = Math.max(
          1,
          Math.round(toNum(evalExpr(hasExplicitSource ? expr.args[1].expr : expr.args[0]?.expr, barIdx)) || 14)
        );
        if (!st.inputs[0]) st.inputs[0] = [];
        st.inputs[0][barIdx] = srcVal;
        if (barIdx < len - 1) {
          st.outputs[barIdx] = NaN;
          return NaN;
        }
        let best = fn === 'ta.highest' ? -Infinity : Infinity;
        for (let k = barIdx - len + 1; k <= barIdx; k++) {
          const v = st.inputs[0][k];
          if (!Number.isFinite(v)) continue;
          best = fn === 'ta.highest' ? Math.max(best, v) : Math.min(best, v);
        }
        const out = Number.isFinite(best) ? best : NaN;
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.stdev') {
        const src = toNum(evalExpr(findArg(expr.args, 0, 'source'), barIdx));
        const len = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 1, 'length'), barIdx)) || 20));
        if (!st.inputs[0]) st.inputs[0] = [];
        st.inputs[0][barIdx] = src;
        if (barIdx < len - 1) {
          st.outputs[barIdx] = NaN;
          return NaN;
        }
        let sum = 0;
        for (let k = barIdx - len + 1; k <= barIdx; k++) {
          if (!Number.isFinite(st.inputs[0][k])) {
            st.outputs[barIdx] = NaN;
            return NaN;
          }
          sum += st.inputs[0][k];
        }
        const mean = sum / len;
        let sq = 0;
        for (let k = barIdx - len + 1; k <= barIdx; k++) {
          const d = st.inputs[0][k] - mean;
          sq += d * d;
        }
        const out = Math.sqrt(sq / len);
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.bb') {
        const src = toNum(evalExpr(findArg(expr.args, 0, 'series'), barIdx));
        const len = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 1, 'length'), barIdx)) || 20));
        const mult = toNum(evalExpr(findArg(expr.args, 2, 'mult'), barIdx)) || 2.0;
        if (!st.inputs[0]) st.inputs[0] = [];
        st.inputs[0][barIdx] = src;
        if (barIdx < len - 1) {
          const tuple = [NaN, NaN, NaN];
          st.outputs[barIdx] = tuple;
          return tuple;
        }
        let sum = 0;
        for (let k = barIdx - len + 1; k <= barIdx; k++) {
          if (!Number.isFinite(st.inputs[0][k])) {
            const tuple = [NaN, NaN, NaN];
            st.outputs[barIdx] = tuple;
            return tuple;
          }
          sum += st.inputs[0][k];
        }
        const mid = sum / len;
        let sq = 0;
        for (let k = barIdx - len + 1; k <= barIdx; k++) {
          sq += (st.inputs[0][k] - mid) ** 2;
        }
        const dev = Math.sqrt(sq / len) * mult;
        const tuple = [mid, mid + dev, mid - dev];
        st.outputs[barIdx] = tuple;
        return tuple;
      }

      if (fn === 'ta.macd') {
        const src = toNum(evalExpr(findArg(expr.args, 0, 'source'), barIdx));
        const fastLen = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 1, 'fastlen'), barIdx)) || 12));
        const slowLen = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 2, 'slowlen'), barIdx)) || 26));
        const sigLen = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 3, 'siglen'), barIdx)) || 9));
        if (!st.inputs[0]) st.inputs[0] = [];
        st.inputs[0][barIdx] = src;
        if (!st.aux.fastEma) {
          st.aux.fastEma = [];
          st.aux.slowEma = [];
          st.aux.sigEma = [];
        }
        const updateEma = (arr: number[], len: number, val: number): number => {
          const prev = barIdx > 0 ? arr[barIdx - 1] : NaN;
          if (!Number.isFinite(val)) return prev;
          if (!Number.isFinite(prev)) return val;
          return (2 / (len + 1)) * val + (1 - 2 / (len + 1)) * prev;
        };
        const f = updateEma(st.aux.fastEma, fastLen, src);
        const s = updateEma(st.aux.slowEma, slowLen, src);
        st.aux.fastEma[barIdx] = f;
        st.aux.slowEma[barIdx] = s;
        if (barIdx < slowLen - 1) {
          const tuple = [NaN, NaN, NaN];
          st.outputs[barIdx] = tuple;
          return tuple;
        }
        const macdLine = f - s;
        const prevSig = barIdx > 0 ? st.aux.sigEma[barIdx - 1] : NaN;
        const sigLine = Number.isFinite(prevSig)
          ? (2 / (sigLen + 1)) * macdLine + (1 - 2 / (sigLen + 1)) * prevSig
          : macdLine;
        st.aux.sigEma[barIdx] = sigLine;
        const hist = macdLine - sigLine;
        const tuple = [macdLine, sigLine, hist];
        st.outputs[barIdx] = tuple;
        return tuple;
      }

      if (fn === 'ta.supertrend') {
        const factor = toNum(evalExpr(findArg(expr.args, 0, 'factor'), barIdx)) || 3.0;
        const atrPeriod = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 1, 'atrPeriod'), barIdx)) || 10));
        if (!st.aux.tr) {
          st.aux.tr = [];
          st.aux.atr = [];
          st.aux.finalUpper = [];
          st.aux.finalLower = [];
          st.aux.dir = [];
          st.aux.stVal = [];
        }
        const c = candles[barIdx];
        const tr = toNum(resolveBuiltinSeriesAtBar('tr', barIdx));
        st.aux.tr[barIdx] = tr;
        const prevAtr = barIdx > 0 ? st.aux.atr[barIdx - 1] : NaN;
        let atr = NaN;
        if (!Number.isFinite(prevAtr)) {
          if (barIdx >= atrPeriod - 1) {
            let sum = 0;
            for (let k = barIdx - atrPeriod + 1; k <= barIdx; k++) sum += st.aux.tr[k];
            atr = sum / atrPeriod;
          }
        } else {
          atr = (prevAtr * (atrPeriod - 1) + tr) / atrPeriod;
        }
        st.aux.atr[barIdx] = atr;

        if (!Number.isFinite(atr)) {
          const tuple = [NaN, NaN];
          st.outputs[barIdx] = tuple;
          return tuple;
        }

        const hl2 = (c.high + c.low) / 2;
        const basicUpper = hl2 + factor * atr;
        const basicLower = hl2 - factor * atr;

        const prevFinalUpper = barIdx > 0 && Number.isFinite(st.aux.finalUpper[barIdx - 1]) ? st.aux.finalUpper[barIdx - 1] : basicUpper;
        const prevFinalLower = barIdx > 0 && Number.isFinite(st.aux.finalLower[barIdx - 1]) ? st.aux.finalLower[barIdx - 1] : basicLower;
        const prevClose = barIdx > 0 ? candles[barIdx - 1].close : c.close;

        const finalUpper = basicUpper < prevFinalUpper || prevClose > prevFinalUpper ? basicUpper : prevFinalUpper;
        const finalLower = basicLower > prevFinalLower || prevClose < prevFinalLower ? basicLower : prevFinalLower;
        st.aux.finalUpper[barIdx] = finalUpper;
        st.aux.finalLower[barIdx] = finalLower;

        const prevDir = barIdx > 0 && Number.isFinite(st.aux.dir[barIdx - 1]) ? st.aux.dir[barIdx - 1] : 1;
        let dir = prevDir;
        if (prevDir > 0 && c.close > finalUpper) {
          dir = -1; // Bullish (Pine convention: direction < 0 is uptrend!)
        } else if (prevDir < 0 && c.close < finalLower) {
          dir = 1; // Bearish
        }
        st.aux.dir[barIdx] = dir;
        const stVal = dir < 0 ? finalLower : finalUpper;
        st.aux.stVal[barIdx] = stVal;
        const tuple = [stVal, dir];
        st.outputs[barIdx] = tuple;
        return tuple;
      }

      if (fn === 'ta.stoch') {
        const src = toNum(evalExpr(findArg(expr.args, 0, 'source'), barIdx));
        const highVal = toNum(evalExpr(findArg(expr.args, 1, 'high'), barIdx));
        const lowVal = toNum(evalExpr(findArg(expr.args, 2, 'low'), barIdx));
        const len = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 3, 'length'), barIdx)) || 14));
        if (!st.inputs[0]) st.inputs[0] = [];
        if (!st.inputs[1]) st.inputs[1] = [];
        st.inputs[0][barIdx] = highVal;
        st.inputs[1][barIdx] = lowVal;
        if (barIdx < len - 1) {
          st.outputs[barIdx] = NaN;
          return NaN;
        }
        let hh = -Infinity;
        let ll = Infinity;
        for (let k = barIdx - len + 1; k <= barIdx; k++) {
          hh = Math.max(hh, st.inputs[0][k]);
          ll = Math.min(ll, st.inputs[1][k]);
        }
        const out = hh === ll ? 50 : ((src - ll) / (hh - ll)) * 100;
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.vwap') {
        const src = expr.args[0]
          ? toNum(evalExpr(expr.args[0].expr, barIdx))
          : toNum(resolveBuiltinSeriesAtBar('hlc3', barIdx));
        const vol = Math.max(1e-6, candles[barIdx].volume || 1);
        if (!st.aux.cumPV) {
          st.aux.cumPV = 0;
          st.aux.cumV = 0;
        }
        st.aux.cumPV += src * vol;
        st.aux.cumV += vol;
        const out = st.aux.cumPV / st.aux.cumV;
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.crossover' || fn === 'ta.crossunder') {
        const a = toNum(evalExpr(expr.args[0]?.expr, barIdx));
        const b = toNum(evalExpr(expr.args[1]?.expr, barIdx));
        if (!st.inputs[0]) st.inputs[0] = [];
        if (!st.inputs[1]) st.inputs[1] = [];
        st.inputs[0][barIdx] = a;
        st.inputs[1][barIdx] = b;
        if (barIdx === 0) {
          st.outputs[barIdx] = false;
          return false;
        }
        const pa = st.inputs[0][barIdx - 1];
        const pb = st.inputs[1][barIdx - 1];
        if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(pa) || !Number.isFinite(pb)) {
          st.outputs[barIdx] = false;
          return false;
        }
        const res = fn === 'ta.crossover' ? pa <= pb && a > b : pa >= pb && a < b;
        st.outputs[barIdx] = res;
        return res;
      }

      if (fn === 'ta.change') {
        const src = toNum(evalExpr(findArg(expr.args, 0, 'source'), barIdx));
        const len = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 1, 'length'), barIdx)) || 1));
        if (!st.inputs[0]) st.inputs[0] = [];
        st.inputs[0][barIdx] = src;
        const out = barIdx >= len ? src - st.inputs[0][barIdx - len] : NaN;
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.rising' || fn === 'ta.falling') {
        const src = toNum(evalExpr(findArg(expr.args, 0, 'source'), barIdx));
        const len = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 1, 'length'), barIdx)) || 1));
        if (!st.inputs[0]) st.inputs[0] = [];
        st.inputs[0][barIdx] = src;
        if (barIdx < len) {
          st.outputs[barIdx] = false;
          return false;
        }
        let ok = true;
        for (let k = barIdx - len + 1; k <= barIdx; k++) {
          const cur = st.inputs[0][k];
          const prev = st.inputs[0][k - 1];
          if (!Number.isFinite(cur) || !Number.isFinite(prev)) {
            ok = false;
            break;
          }
          if (fn === 'ta.rising' && !(cur > prev)) {
            ok = false;
            break;
          }
          if (fn === 'ta.falling' && !(cur < prev)) {
            ok = false;
            break;
          }
        }
        st.outputs[barIdx] = ok;
        return ok;
      }

      if (fn === 'ta.valuewhen') {
        const cond = toBool(evalExpr(expr.args[0]?.expr, barIdx));
        const src = evalExpr(expr.args[1]?.expr, barIdx);
        const occ = Math.max(0, Math.round(toNum(evalExpr(expr.args[2]?.expr, barIdx)) || 0));
        if (!st.aux.matches) st.aux.matches = [];
        if (cond) st.aux.matches.push(src);
        const idx = st.aux.matches.length - 1 - occ;
        const out = idx >= 0 ? st.aux.matches[idx] : NaN;
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.barssince') {
        const cond = toBool(evalExpr(expr.args[0]?.expr, barIdx));
        if (cond) st.aux.lastBar = barIdx;
        const out = typeof st.aux.lastBar === 'number' ? barIdx - st.aux.lastBar : NaN;
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.cum') {
        const src = toNum(evalExpr(expr.args[0]?.expr, barIdx));
        const prev = barIdx > 0 ? toNum(st.outputs[barIdx - 1]) : 0;
        const out = (Number.isFinite(prev) ? prev : 0) + (Number.isFinite(src) ? src : 0);
        st.outputs[barIdx] = out;
        return out;
      }

      if (fn === 'ta.dmi') {
        const diLen = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 0, 'diLength'), barIdx)) || 14));
        const adxSmooth = Math.max(1, Math.round(toNum(evalExpr(findArg(expr.args, 1, 'adxSmoothing'), barIdx)) || 14));
        if (!st.aux.trArr) {
          st.aux.trArr = [];
          st.aux.pdm = [];
          st.aux.ndm = [];
          st.aux.dx = [];
          st.aux.adx = [];
        }
        const c = candles[barIdx];
        const prev = barIdx > 0 ? candles[barIdx - 1] : c;
        const upMove = c.high - prev.high;
        const downMove = prev.low - c.low;
        const pdm = upMove > downMove && upMove > 0 ? upMove : 0;
        const ndm = downMove > upMove && downMove > 0 ? downMove : 0;
        const tr = toNum(resolveBuiltinSeriesAtBar('tr', barIdx));
        st.aux.trArr[barIdx] = (barIdx > 0 && Number.isFinite(st.aux.trArr[barIdx - 1]) ? st.aux.trArr[barIdx - 1] * (diLen - 1) / diLen : 0) + tr / diLen;
        st.aux.pdm[barIdx] = (barIdx > 0 && Number.isFinite(st.aux.pdm[barIdx - 1]) ? st.aux.pdm[barIdx - 1] * (diLen - 1) / diLen : 0) + pdm / diLen;
        st.aux.ndm[barIdx] = (barIdx > 0 && Number.isFinite(st.aux.ndm[barIdx - 1]) ? st.aux.ndm[barIdx - 1] * (diLen - 1) / diLen : 0) + ndm / diLen;
        const trS = st.aux.trArr[barIdx] || 1e-8;
        const plusDI = (100 * st.aux.pdm[barIdx]) / trS;
        const minusDI = (100 * st.aux.ndm[barIdx]) / trS;
        const dx = plusDI + minusDI > 0 ? (100 * Math.abs(plusDI - minusDI)) / (plusDI + minusDI) : 0;
        st.aux.dx[barIdx] = dx;
        const prevAdx = barIdx > 0 && Number.isFinite(st.aux.adx[barIdx - 1]) ? st.aux.adx[barIdx - 1] : dx;
        const adxVal = (prevAdx * (adxSmooth - 1) + dx) / adxSmooth;
        st.aux.adx[barIdx] = adxVal;
        const tuple = [plusDI, minusDI, adxVal];
        st.outputs[barIdx] = tuple;
        return tuple;
      }

      if (barIdx === 0) warnings.push(`Built-in '${fn}' approximated as na.`);
      return NaN;
    }

    // 3. Plotting & Output Statements
    if (fn === 'plot') {
      const seriesExpr = findArg(expr.args, 0, 'series');
      const val = seriesExpr ? toNum(evalExpr(seriesExpr, barIdx)) : NaN;
      const titleExpr = findArg(expr.args, 1, 'title');
      const colorExpr = findArg(expr.args, 2, 'color');
      const lwExpr = findArg(expr.args, 3, 'linewidth');
      const styleExpr = findArg(expr.args, 4, 'style');

      const plotId = `plot_${expr.uid}`;
      if (!plotsMap.has(plotId)) {
        const title = titleExpr ? String(evalExpr(titleExpr, barIdx) || `Plot ${plotsMap.size + 1}`) : `Plot ${plotsMap.size + 1}`;
        const rawColor = colorExpr ? evalExpr(colorExpr, barIdx) : '#0df2c9';
        const color = typeof rawColor === 'string' && rawColor.startsWith('#') ? rawColor : '#0df2c9';
        const linewidth = Math.max(1, Math.min(4, Math.round(lwExpr ? toNum(evalExpr(lwExpr, barIdx)) || 2 : 2)));
        const rawStyle = styleExpr ? String(evalExpr(styleExpr, barIdx) || 'line') : 'line';
        const style: PinePlotSeries['style'] =
          rawStyle.includes('histogram') || rawStyle.includes('columns')
            ? 'histogram'
            : rawStyle.includes('stepline')
            ? 'stepline'
            : rawStyle.includes('circles')
            ? 'circles'
            : 'line';

        plotsMap.set(plotId, {
          id: plotId,
          title,
          color,
          linewidth,
          style,
          overlay: meta.overlay,
          data: [],
        });
      }

      if (Number.isFinite(val)) {
        const dynColorVal = colorExpr ? evalExpr(colorExpr, barIdx) : undefined;
        const ptColor = typeof dynColorVal === 'string' && dynColorVal.startsWith('#') ? dynColorVal : undefined;
        plotsMap.get(plotId)!.data.push({
          time: candles[barIdx].time,
          value: val,
          color: ptColor,
        });
      }
      return val;
    }

    if (fn === 'hline') {
      const hKey = `hline_${expr.uid}`;
      if (!hlineAdded.has(hKey)) {
        hlineAdded.add(hKey);
        const priceExpr = findArg(expr.args, 0, 'price');
        const titleExpr = findArg(expr.args, 1, 'title');
        const colorExpr = findArg(expr.args, 2, 'color');
        const styleExpr = findArg(expr.args, 3, 'linestyle');
        const price = priceExpr ? toNum(evalExpr(priceExpr, barIdx)) : NaN;
        if (Number.isFinite(price)) {
          const rawStyle = styleExpr ? String(evalExpr(styleExpr, barIdx) || 'dashed') : 'dashed';
          const linestyle: PineHLine['linestyle'] = rawStyle.includes('dotted')
            ? 'dotted'
            : rawStyle.includes('solid')
            ? 'solid'
            : 'dashed';
          hlinesList.push({
            id: hKey,
            title: titleExpr ? String(evalExpr(titleExpr, barIdx) || `Level ${price}`) : `Level ${price}`,
            price,
            color: String((colorExpr ? evalExpr(colorExpr, barIdx) : null) || '#64748b'),
            linestyle,
            overlay: meta.overlay,
          });
        }
      }
      return NaN;
    }

    if (fn === 'plotshape' || fn === 'plotchar') {
      const condExpr = findArg(expr.args, 0, 'series');
      const cond = condExpr ? toBool(evalExpr(condExpr, barIdx)) : false;
      if (cond) {
        const titleExpr = findArg(expr.args, 1, 'title');
        const styleExpr = findArg(expr.args, 2, 'style');
        const locExpr = findArg(expr.args, 3, 'location');
        const colorExpr = findArg(expr.args, 4, 'color');
        const textExpr = findArg(expr.args, -1, 'text');

        const locStr = String((locExpr ? evalExpr(locExpr, barIdx) : 'abovebar') || 'abovebar').toLowerCase();
        const styleStr = String((styleExpr ? evalExpr(styleExpr, barIdx) : 'triangleup') || 'triangleup').toLowerCase();
        const colorStr = String((colorExpr ? evalExpr(colorExpr, barIdx) : '#0df2c9') || '#0df2c9');
        const textStr = textExpr
          ? String(evalExpr(textExpr, barIdx) || '')
          : titleExpr
          ? String(evalExpr(titleExpr, barIdx) || '')
          : '';

        const position: PineChartMarker['position'] =
          locStr.includes('below') || locStr.includes('bottom') ? 'belowBar' : 'aboveBar';
        const shape: PineChartMarker['shape'] =
          styleStr.includes('down')
            ? 'arrowDown'
            : styleStr.includes('up')
            ? 'arrowUp'
            : styleStr.includes('circle')
            ? 'circle'
            : position === 'belowBar'
            ? 'arrowUp'
            : 'arrowDown';

        markers.push({
          time: candles[barIdx].time,
          position,
          shape,
          color: colorStr.startsWith('#') ? colorStr : '#0df2c9',
          text: textStr.slice(0, 18),
        });

        const upperText = `${textStr} ${titleExpr ? String(evalExpr(titleExpr, barIdx) || '') : ''}`.toUpperCase();
        if (upperText.includes('BUY') || upperText.includes('LONG') || shape === 'arrowUp') {
          latestSignalEvent = {
            time: candles[barIdx].time,
            barIndex: barIdx,
            action: 'BUY',
            text: textStr || 'BUY Signal',
            price: candles[barIdx].close,
            stopPrice: openPosRef.current?.stopPrice,
            limitPrice: openPosRef.current?.limitPrice,
            isCurrentOpenBar: false,
          };
        } else if (upperText.includes('SELL') || upperText.includes('SHORT') || shape === 'arrowDown') {
          latestSignalEvent = {
            time: candles[barIdx].time,
            barIndex: barIdx,
            action: 'SELL',
            text: textStr || 'SELL Signal',
            price: candles[barIdx].close,
            stopPrice: openPosRef.current?.stopPrice,
            limitPrice: openPosRef.current?.limitPrice,
            isCurrentOpenBar: false,
          };
        }
      }
      return cond;
    }

    // 4. Strategy Orders
    if (fn === 'strategy.entry') {
      const id = String(evalExpr(findArg(expr.args, 0, 'id'), barIdx) || 'Order');
      const dirRaw = String(evalExpr(findArg(expr.args, 1, 'direction'), barIdx) || 'LONG').toUpperCase();
      const whenExpr = findArg(expr.args, -1, 'when');
      if (whenExpr && !toBool(evalExpr(whenExpr, barIdx))) return false;

      const side: 'LONG' | 'SHORT' = dirRaw.includes('SHORT') ? 'SHORT' : 'LONG';
      const limitArg = findArg(expr.args, -1, 'limit');
      const stopArg = findArg(expr.args, -1, 'stop');
      const fillPrice = candles[barIdx].close;

      if (openPosRef.current && openPosRef.current.side !== side) {
        const openPos = openPosRef.current;
        const pnlPct =
          openPos.side === 'LONG'
            ? ((fillPrice - openPos.entryPrice) / openPos.entryPrice) * 100
            : ((openPos.entryPrice - fillPrice) / openPos.entryPrice) * 100;
        executedTrades.push({
          id: openPos.id,
          side: openPos.side,
          entryTime: openPos.entryTime,
          exitTime: candles[barIdx].time,
          entryPrice: openPos.entryPrice,
          exitPrice: fillPrice,
          pnlPct,
          exitReason: 'Reverse',
        });
        openPosRef.current = null;
      }

      if (!openPosRef.current) {
        const sp = stopArg ? toNum(evalExpr(stopArg, barIdx)) : undefined;
        const lp = limitArg ? toNum(evalExpr(limitArg, barIdx)) : undefined;
        openPosRef.current = {
          id,
          side,
          entryPrice: fillPrice,
          entryTime: candles[barIdx].time,
          entryBar: barIdx,
          stopPrice: sp !== undefined && Number.isFinite(sp) ? sp : undefined,
          limitPrice: lp !== undefined && Number.isFinite(lp) ? lp : undefined,
        };
        markers.push({
          time: candles[barIdx].time,
          position: side === 'LONG' ? 'belowBar' : 'aboveBar',
          shape: side === 'LONG' ? 'arrowUp' : 'arrowDown',
          color: side === 'LONG' ? '#10b981' : '#f43f5e',
          text: side === 'LONG' ? `BUY ${id}` : `SELL ${id}`,
        });
        latestSignalEvent = {
          time: candles[barIdx].time,
          barIndex: barIdx,
          action: side === 'LONG' ? 'BUY' : 'SELL',
          text: `${side === 'LONG' ? 'BUY' : 'SELL'} ${id}`,
          price: fillPrice,
          stopPrice: openPosRef.current.stopPrice,
          limitPrice: openPosRef.current.limitPrice,
          isCurrentOpenBar: false,
        };
      }
      return true;
    }

    if (fn === 'strategy.exit') {
      const fromExpr = findArg(expr.args, 1, 'from_entry');
      const fromId = fromExpr ? String(evalExpr(fromExpr, barIdx) || '') : '';
      const stopExpr = findArg(expr.args, -1, 'stop');
      const limitExpr = findArg(expr.args, -1, 'limit');
      const lossExpr = findArg(expr.args, -1, 'loss');
      const profitExpr = findArg(expr.args, -1, 'profit');
      const whenExpr = findArg(expr.args, -1, 'when');
      if (whenExpr && !toBool(evalExpr(whenExpr, barIdx))) return false;

      const openPos = openPosRef.current;
      if (openPos && (!fromId || openPos.id === fromId)) {
        if (stopExpr) {
          const sp = toNum(evalExpr(stopExpr, barIdx));
          if (Number.isFinite(sp)) openPos.stopPrice = sp;
        } else if (lossExpr) {
          const ticks = toNum(evalExpr(lossExpr, barIdx));
          if (Number.isFinite(ticks)) {
            openPos.stopPrice =
              openPos.side === 'LONG' ? openPos.entryPrice - ticks : openPos.entryPrice + ticks;
          }
        }
        if (limitExpr) {
          const lp = toNum(evalExpr(limitExpr, barIdx));
          if (Number.isFinite(lp)) openPos.limitPrice = lp;
        } else if (profitExpr) {
          const ticks = toNum(evalExpr(profitExpr, barIdx));
          if (Number.isFinite(ticks)) {
            openPos.limitPrice =
              openPos.side === 'LONG' ? openPos.entryPrice + ticks : openPos.entryPrice - ticks;
          }
        }
        if (latestSignalEvent && latestSignalEvent.barIndex === openPos.entryBar) {
          latestSignalEvent.stopPrice = openPos.stopPrice;
          latestSignalEvent.limitPrice = openPos.limitPrice;
        }
      }
      return true;
    }

    if (fn === 'strategy.close' || fn === 'strategy.close_all') {
      const targetId = fn === 'strategy.close' ? String(evalExpr(findArg(expr.args, 0, 'id'), barIdx) || '') : '';
      const whenExpr = findArg(expr.args, -1, 'when');
      if (whenExpr && !toBool(evalExpr(whenExpr, barIdx))) return false;

      const openPos = openPosRef.current;
      if (openPos && (!targetId || openPos.id === targetId)) {
        const fillPrice = candles[barIdx].close;
        const pnlPct =
          openPos.side === 'LONG'
            ? ((fillPrice - openPos.entryPrice) / openPos.entryPrice) * 100
            : ((openPos.entryPrice - fillPrice) / openPos.entryPrice) * 100;
        executedTrades.push({
          id: openPos.id,
          side: openPos.side,
          entryTime: openPos.entryTime,
          exitTime: candles[barIdx].time,
          entryPrice: openPos.entryPrice,
          exitPrice: fillPrice,
          pnlPct,
          exitReason: 'Signal',
        });
        markers.push({
          time: candles[barIdx].time,
          position: openPos.side === 'LONG' ? 'aboveBar' : 'belowBar',
          shape: 'circle',
          color: pnlPct >= 0 ? '#0df2c9' : '#fbbf24',
          text: `EXIT ${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%`,
        });
        latestSignalEvent = {
          time: candles[barIdx].time,
          barIndex: barIdx,
          action: 'EXIT',
          text: `EXIT ${openPos.id}`,
          price: fillPrice,
          isCurrentOpenBar: false,
        };
        openPosRef.current = null;
      }
      return true;
    }

    if (fn === 'bgcolor' || fn === 'fill' || fn === 'alertcondition' || fn === 'plotcandle' || fn === 'barcolor') {
      return NaN;
    }

    if (barIdx === 0) warnings.push(`Function '${fn}' is not supported and returned na.`);
    return NaN;
  };

  function evalExpr(expr: Expr | undefined, barIdx: number): PineVal {
    if (!expr) return NaN;
    switch (expr.kind) {
      case 'number':
        return expr.value;
      case 'string':
        return expr.value;
      case 'bool':
        return expr.value;
      case 'na':
        return NaN;
      case 'ident': {
        if (varCurrent.has(expr.name)) {
          return varCurrent.get(expr.name)!;
        }
        return resolveBuiltinSeriesAtBar(expr.name, barIdx);
      }
      case 'member': {
        const nsVal = resolveNamespaceConst(expr);
        if (nsVal !== undefined) {
          if (nsVal === 'BUILTIN_TR') return resolveBuiltinSeriesAtBar('tr', barIdx);
          return nsVal;
        }
        if (expr.object.kind === 'ident' && expr.object.name === 'strategy' && expr.prop === 'position_size') {
          if (!openPosRef.current) return 0;
          return openPosRef.current.side === 'LONG' ? 1 : -1;
        }
        return NaN;
      }
      case 'subscript': {
        const offset = Math.max(0, Math.round(toNum(evalExpr(expr.index, barIdx)) || 0));
        const targetBar = barIdx - offset;
        if (targetBar < 0) return NaN;
        if (expr.target.kind === 'ident') {
          const hist = varSeries.get(expr.target.name);
          if (hist) return hist[targetBar] ?? NaN;
          return resolveBuiltinSeriesAtBar(expr.target.name, targetBar);
        }
        if (expr.target.kind === 'call') {
          const st = callStates.get(expr.target.uid);
          if (st && st.outputs[targetBar] !== undefined) {
            return st.outputs[targetBar];
          }
        }
        return evalExpr(expr.target, targetBar);
      }
      case 'unary': {
        const v = evalExpr(expr.arg, barIdx);
        if (expr.op === '-') return -toNum(v);
        if (expr.op === '+') return +toNum(v);
        if (expr.op === 'not') return !toBool(v);
        return NaN;
      }
      case 'binary': {
        if (expr.op === 'and') {
          return toBool(evalExpr(expr.left, barIdx)) && toBool(evalExpr(expr.right, barIdx));
        }
        if (expr.op === 'or') {
          return toBool(evalExpr(expr.left, barIdx)) || toBool(evalExpr(expr.right, barIdx));
        }
        const lVal = evalExpr(expr.left, barIdx);
        const rVal = evalExpr(expr.right, barIdx);
        if (expr.op === '==' || expr.op === '!=') {
          const eq =
            typeof lVal === 'string' || typeof rVal === 'string'
              ? String(lVal) === String(rVal)
              : typeof lVal === 'boolean' && typeof rVal === 'boolean'
              ? lVal === rVal
              : toNum(lVal) === toNum(rVal);
          return expr.op === '==' ? eq : !eq;
        }
        const lNum = toNum(lVal);
        const rNum = toNum(rVal);
        switch (expr.op) {
          case '+':
            return lNum + rNum;
          case '-':
            return lNum - rNum;
          case '*':
            return lNum * rNum;
          case '/':
            return rNum === 0 ? NaN : lNum / rNum;
          case '%':
            return rNum === 0 ? NaN : lNum % rNum;
          case '>':
            return lNum > rNum;
          case '<':
            return lNum < rNum;
          case '>=':
            return lNum >= rNum;
          case '<=':
            return lNum <= rNum;
          default:
            return NaN;
        }
      }
      case 'ternary': {
        const cond = toBool(evalExpr(expr.cond, barIdx));
        const val = cond ? evalExpr(expr.whenTrue, barIdx) : evalExpr(expr.whenFalse, barIdx);
        return val;
      }
      case 'call':
        return evalCall(expr, barIdx);
    }
  }

  const execStmts = (block: Stmt[], barIdx: number) => {
    for (const stmt of block) {
      if (stmt.kind === 'directive') {
        if (barIdx === 0) {
          meta.type = stmt.name === 'strategy' ? 'strategy' : 'indicator';
          const titleExpr = findArg(stmt.args, 0, 'title');
          const shortExpr = findArg(stmt.args, 1, 'shorttitle');
          const overlayExpr = findArg(stmt.args, -1, 'overlay');
          if (titleExpr) meta.title = String(evalExpr(titleExpr, barIdx) || meta.title);
          meta.shorttitle = shortExpr ? String(evalExpr(shortExpr, barIdx) || meta.title) : meta.title;
          if (overlayExpr) meta.overlay = toBool(evalExpr(overlayExpr, barIdx));
        }
        continue;
      }

      if (stmt.kind === 'assign') {
        if (stmt.isVar) {
          varStickyNames.add(stmt.target);
          if (barIdx === 0 || !varCurrent.has(stmt.target)) {
            const val =
              stmt.expr.kind === 'call' && (stmt.expr.callee === 'input' || stmt.expr.callee.startsWith('input.'))
                ? parseInputCall(stmt.target, stmt.expr.callee, stmt.expr.args, barIdx)
                : evalExpr(stmt.expr, barIdx);
            varCurrent.set(stmt.target, val);
          }
        } else {
          const val =
            stmt.expr.kind === 'call' && (stmt.expr.callee === 'input' || stmt.expr.callee.startsWith('input.'))
              ? parseInputCall(stmt.target, stmt.expr.callee, stmt.expr.args, barIdx)
              : evalExpr(stmt.expr, barIdx);
          varCurrent.set(stmt.target, val);
        }
        if (!varSeries.has(stmt.target)) varSeries.set(stmt.target, []);
        varSeries.get(stmt.target)![barIdx] = varCurrent.get(stmt.target)!;
        continue;
      }

      if (stmt.kind === 'tupleAssign') {
        const res = evalExpr(stmt.expr, barIdx);
        const arr = Array.isArray(res) ? res : [res];
        stmt.targets.forEach((name, idx) => {
          const v = arr[idx] ?? NaN;
          varCurrent.set(name, v);
          if (!varSeries.has(name)) varSeries.set(name, []);
          varSeries.get(name)![barIdx] = v;
        });
        continue;
      }

      if (stmt.kind === 'exprStmt') {
        evalExpr(stmt.expr, barIdx);
        continue;
      }

      if (stmt.kind === 'if') {
        if (toBool(evalExpr(stmt.cond, barIdx))) {
          execStmts(stmt.thenBody, barIdx);
        } else if (stmt.elseBody.length > 0) {
          execStmts(stmt.elseBody, barIdx);
        }
        continue;
      }

      if (stmt.kind === 'for') {
        const start = Math.round(toNum(evalExpr(stmt.start, barIdx)) || 0);
        const end = Math.round(toNum(evalExpr(stmt.end, barIdx)) || 0);
        const step = stmt.step ? Math.round(toNum(evalExpr(stmt.step, barIdx)) || 1) : start <= end ? 1 : -1;
        if (step !== 0) {
          let guard = 0;
          for (
            let i = start;
            step > 0 ? i <= end : i >= end;
            i += step
          ) {
            if (++guard > 200) break;
            varCurrent.set(stmt.varName, i);
            execStmts(stmt.body, barIdx);
          }
        }
      }
    }
  };

  // Run bar-by-bar interpreter across all candles
  for (let barIdx = 0; barIdx < candles.length; barIdx++) {
    const bar = candles[barIdx];

    // Check open strategy SL/TP intra-bar on bars after entry
    if (openPosRef.current && barIdx > openPosRef.current.entryBar) {
      const openPos = openPosRef.current;
      let exitPrice: number | null = null;
      let exitReason: PineExecutedTrade['exitReason'] | null = null;

      if (openPos.side === 'LONG') {
        if (openPos.stopPrice !== undefined && Number.isFinite(openPos.stopPrice) && bar.low <= openPos.stopPrice) {
          exitPrice = openPos.stopPrice;
          exitReason = 'Stop Loss';
        } else if (openPos.limitPrice !== undefined && Number.isFinite(openPos.limitPrice) && bar.high >= openPos.limitPrice) {
          exitPrice = openPos.limitPrice;
          exitReason = 'Take Profit';
        }
      } else {
        if (openPos.stopPrice !== undefined && Number.isFinite(openPos.stopPrice) && bar.high >= openPos.stopPrice) {
          exitPrice = openPos.stopPrice;
          exitReason = 'Stop Loss';
        } else if (openPos.limitPrice !== undefined && Number.isFinite(openPos.limitPrice) && bar.low <= openPos.limitPrice) {
          exitPrice = openPos.limitPrice;
          exitReason = 'Take Profit';
        }
      }

      if (exitPrice !== null && exitReason !== null) {
        const pnlPct =
          openPos.side === 'LONG'
            ? ((exitPrice - openPos.entryPrice) / openPos.entryPrice) * 100
            : ((openPos.entryPrice - exitPrice) / openPos.entryPrice) * 100;
        executedTrades.push({
          id: openPos.id,
          side: openPos.side,
          entryTime: openPos.entryTime,
          exitTime: bar.time,
          entryPrice: openPos.entryPrice,
          exitPrice,
          pnlPct,
          exitReason,
        });
        markers.push({
          time: bar.time,
          position: openPos.side === 'LONG' ? 'aboveBar' : 'belowBar',
          shape: 'circle',
          color: exitReason === 'Take Profit' ? '#10b981' : '#f59e0b',
          text: `${exitReason === 'Take Profit' ? 'TP' : 'SL'} ${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(1)}%`,
        });
        openPosRef.current = null;
      }
    }

    // Clear non-sticky per-bar variables before evaluating bar
    for (const key of Array.from(varCurrent.keys())) {
      if (!varStickyNames.has(key)) {
        varCurrent.delete(key);
      }
    }

    execStmts(stmts, barIdx);

    // Ensure sticky `var` variables record their history on every bar
    for (const stickyKey of varStickyNames) {
      if (!varSeries.has(stickyKey)) varSeries.set(stickyKey, []);
      varSeries.get(stickyKey)![barIdx] = varCurrent.get(stickyKey) ?? NaN;
    }
  }

  // Silence unused map warning if compiler checks
  void exprSeriesCache;

  // Build strategy metrics if this script is a strategy or generated trades
  let strategyMetrics: PineStrategyMetrics | undefined;
  const finalOpenPos = openPosRef.current;
  if (meta.type === 'strategy' || executedTrades.length > 0 || finalOpenPos) {
    let wins = 0;
    let losses = 0;
    let grossWin = 0;
    let grossLoss = 0;
    let equity = 100;
    let peak = 100;
    let maxDd = 0;

    for (const t of executedTrades) {
      if (t.pnlPct >= 0) {
        wins++;
        grossWin += t.pnlPct;
      } else {
        losses++;
        grossLoss += Math.abs(t.pnlPct);
      }
      equity *= 1 + t.pnlPct / 100;
      peak = Math.max(peak, equity);
      const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
      maxDd = Math.max(maxDd, dd);
    }

    const lastClose = candles[candles.length - 1].close;
    const openUnrealized = finalOpenPos
      ? finalOpenPos.side === 'LONG'
        ? ((lastClose - finalOpenPos.entryPrice) / finalOpenPos.entryPrice) * 100
        : ((finalOpenPos.entryPrice - lastClose) / finalOpenPos.entryPrice) * 100
      : 0;

    const netProfitPct = executedTrades.reduce((acc, t) => acc + t.pnlPct, 0);
    const totalTrades = executedTrades.length;
    const winRatePct = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;
    const profitFactor =
      grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 9.99 : 0;

    strategyMetrics = {
      totalTrades,
      wins,
      losses,
      winRatePct,
      netProfitPct,
      profitFactor,
      maxDrawdownPct: maxDd,
      openPosition: finalOpenPos
        ? {
            side: finalOpenPos.side,
            entryPrice: finalOpenPos.entryPrice,
            unrealizedPnlPct: openUnrealized,
          }
        : undefined,
      trades: executedTrades.slice(-50).reverse(),
    };
  }

  // Sort markers ascending by timestamp (required by lightweight-charts)
  markers.sort((a, b) => a.time - b.time);

  if (latestSignalEvent) {
    latestSignalEvent = {
      ...latestSignalEvent,
      isCurrentOpenBar: latestSignalEvent.barIndex >= candles.length - 2,
    };
  }

  return {
    ok: true,
    errors: [],
    warnings: Array.from(new Set(warnings)),
    meta,
    inputs: Array.from(inputsMap.values()),
    plots: Array.from(plotsMap.values()),
    hlines: hlinesList,
    markers,
    strategyMetrics,
    latestSignal: latestSignalEvent,
  };
}

/**
 * Deterministic, bounded parameter sweep over numeric input.int / input.float parameters.
 * Evaluates up to maxEvaluations parameter sets cleanly in ~40ms and ranks by Profit Factor,
 * Net Return %, Win Rate %, and Drawdown penalty.
 */
export function optimizePineScriptParameters(
  code: string,
  candles: Candle[],
  baseOverrides?: Record<string, number | boolean | string>,
  maxEvaluations = 36
): PineOptimizationCandidate[] {
  if (!candles || candles.length < 20) return [];
  const baseline = compileAndRunPineScript(code, candles, baseOverrides);
  if (!baseline.ok || !baseline.strategyMetrics) return [];

  const numericInputs = baseline.inputs.filter(
    (inp) => (inp.inputType === 'int' || inp.inputType === 'float') && typeof inp.defaultValue === 'number'
  );
  if (numericInputs.length === 0) {
    return [
      {
        rank: 1,
        overrides: { ...(baseOverrides || {}) },
        netProfitPct: baseline.strategyMetrics.netProfitPct,
        winRatePct: baseline.strategyMetrics.winRatePct,
        profitFactor: baseline.strategyMetrics.profitFactor,
        maxDrawdownPct: baseline.strategyMetrics.maxDrawdownPct,
        totalTrades: baseline.strategyMetrics.totalTrades,
        score: baseline.strategyMetrics.netProfitPct,
      },
    ];
  }

  const targetInputs = numericInputs.slice(0, 3);
  const buildValues = (inp: PineInputDef): number[] => {
    const baseVal =
      typeof baseOverrides?.[inp.key] === 'number'
        ? (baseOverrides[inp.key] as number)
        : Number(inp.defaultValue);
    const minVal = typeof inp.min === 'number' ? inp.min : inp.inputType === 'int' ? 2 : 0.2;
    const maxVal = typeof inp.max === 'number' ? inp.max : Math.max(minVal + 5, baseVal * 2.2);
    const step = inp.step ?? (inp.inputType === 'float' ? 0.25 : 1);

    const factors = [0.65, 0.85, 1.0, 1.25, 1.5];
    const vals = new Set<number>();
    for (const f of factors) {
      let candidate = baseVal * f;
      if (inp.inputType === 'int') {
        candidate = Math.round(candidate);
      } else {
        const inv = step > 0 ? Math.round(1 / step) : 10;
        candidate = Math.round(candidate * Math.max(1, inv)) / Math.max(1, inv);
      }
      candidate = Math.max(minVal, Math.min(maxVal, candidate));
      vals.add(Number(candidate.toFixed(4)));
    }
    return Array.from(vals).sort((a, b) => a - b);
  };

  const grids = targetInputs.map((inp) => ({
    key: inp.key,
    values: buildValues(inp),
  }));

  // Build candidate override combinations bounded by maxEvaluations
  const candidateConfigs: Array<Record<string, number | boolean | string>> = [];
  const seenKeys = new Set<string>();
  const pushConfig = (cfg: Record<string, number | boolean | string>) => {
    if (candidateConfigs.length >= maxEvaluations) return;
    const sig = JSON.stringify(cfg);
    if (seenKeys.has(sig)) return;
    seenKeys.add(sig);
    candidateConfigs.push(cfg);
  };

  pushConfig({ ...(baseOverrides || {}) });

  if (grids.length === 1) {
    for (const v of grids[0].values) {
      pushConfig({ ...(baseOverrides || {}), [grids[0].key]: v });
    }
  } else if (grids.length === 2) {
    for (const v0 of grids[0].values) {
      for (const v1 of grids[1].values) {
        pushConfig({ ...(baseOverrides || {}), [grids[0].key]: v0, [grids[1].key]: v1 });
      }
    }
  } else {
    // 3 inputs: evaluate focal grid + 1D coordinate variations around base
    const g0 = grids[0].values;
    const g1 = grids[1].values;
    const g2 = grids[2].values;
    const pickSubset = (arr: number[]) =>
      arr.length <= 3 ? arr : [arr[0], arr[Math.floor(arr.length / 2)], arr[arr.length - 1]];
    for (const v0 of pickSubset(g0)) {
      for (const v1 of pickSubset(g1)) {
        for (const v2 of pickSubset(g2)) {
          pushConfig({
            ...(baseOverrides || {}),
            [grids[0].key]: v0,
            [grids[1].key]: v1,
            [grids[2].key]: v2,
          });
        }
      }
    }
    // Fill remaining slots with 1D sweeps
    for (const g of grids) {
      for (const v of g.values) {
        pushConfig({ ...(baseOverrides || {}), [g.key]: v });
      }
    }
  }

  const scored: PineOptimizationCandidate[] = [];
  for (const overrides of candidateConfigs) {
    const run = compileAndRunPineScript(code, candles, overrides);
    if (!run.ok || !run.strategyMetrics) continue;
    const m = run.strategyMetrics;
    const tradeBonus =
      m.totalTrades === 0
        ? -1000
        : m.totalTrades >= 3
        ? Math.min(8, m.totalTrades * 0.6)
        : m.totalTrades * 1.5;
    const score =
      m.netProfitPct * 1.4 +
      Math.min(5, m.profitFactor) * 10 +
      (m.winRatePct - 50) * 0.25 -
      m.maxDrawdownPct * 1.1 +
      tradeBonus;

    scored.push({
      rank: 0,
      overrides,
      netProfitPct: m.netProfitPct,
      winRatePct: m.winRatePct,
      profitFactor: m.profitFactor,
      maxDrawdownPct: m.maxDrawdownPct,
      totalTrades: m.totalTrades,
      score,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 8).map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));
}
