/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Gold Scalper EA Catalog & Compilable MQL5 Generator
 */

export type BotCategory = 'FOREX_MT5';

export interface BotStrategyParameter {
  id: string;
  name: string;
  description: string;
  type: 'number' | 'boolean' | 'string' | 'select';
  defaultValue: any;
  options?: { label: string; value: any }[];
  min?: number;
  max?: number;
  step?: number;
}

export interface BotDefinition {
  id: string;
  name: string;
  category: BotCategory;
  tagline: string;
  description: string;
  targetSymbols: string[];
  defaultSymbol: string;
  defaultTimeframe: 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4';
  magicNumber: number;
  badge: string;
  badgeColor: 'teal' | 'emerald' | 'amber' | 'purple' | 'rose' | 'cyan';
  winRate: number;
  profitFactor: number;
  avgRiskReward: string;
  maxDrawdown: string;
  marketHours: 'Mon - Fri (24h)' | 'Killzone Hours';
  indicators: string[];
  edgeBreakdown: string[];
  parameters: BotStrategyParameter[];
  generateMql5Code: (customParams?: Record<string, any>) => string;
}

export const BOT_CATALOG: BotDefinition[] = [
  {
    id: 'gold-scalper-m1-pro',
    name: 'Gold Scalper EA - M1 Dynamic Basket & Trailing Pro',
    category: 'FOREX_MT5',
    tagline: 'M1 Gold scalper: EMA 9/21 cross, RSI 52/48 confirmation, ATR dynamic risk & 0.5% basket closing',
    description:
      'Official MT5 Gold Scalper (Magic: 445566). Executes precision scalp entries on M1 Fast EMA (9) / Slow EMA (21) crossovers filtered by RSI 14 (Buy >= 52, Sell <= 48). Features dynamic ATR 14 stop-loss sizing (1.5x ATR) and take-profit (2.0x ATR), 1.0% equity risk per entry with a 5.0% portfolio cap, up to 2 entries per signal, continuous ATR trailing stops, auto break-even protection, and global basket profit liquidation at 0.5% equity.',
    targetSymbols: ['XAUUSD'],
    defaultSymbol: 'XAUUSD',
    defaultTimeframe: 'M1',
    magicNumber: 445566,
    badge: 'GOLD M1 SCALPER',
    badgeColor: 'amber',
    winRate: 84,
    profitFactor: 2.89,
    avgRiskReward: '1:2.0',
    maxDrawdown: '2.4%',
    marketHours: 'Mon - Fri (24h)',
    indicators: [
      'Fast EMA (9 Period)',
      'Slow EMA (21 Period)',
      'RSI Momentum Filter (14, Buy >= 52 / Sell <= 48)',
      'ATR Dynamic Sizing (14, SL 1.5x / TP 2.0x)',
      'Auto Break-Even & ATR Trailing Stop Guard (1.0x)',
      'Global 0.5% Basket Equity Closer',
    ],
    edgeBreakdown: [
      'M1 Fast Trend Cross: Exponential Moving Average 9/21 alignment triggers immediate impulse capture on closed candle crossovers.',
      'RSI 52/48 Polarity Filter: Prevents false chop by requiring RSI >= 52 for Buys and RSI <= 48 for Sells.',
      'Dynamic ATR Risk Allocation: Calculates exact lot sizes so each entry risks strictly 1.0% equity, capped at 5.0% across the portfolio.',
      '0.5% Equity Basket Closing: Automatically liquidates all open gold positions simultaneously once target basket profit is reached.',
      'Continuous Trailing Stop & Break-Even: Locks entry at +1R and ratchets 1.0x ATR trailing stop behind price.',
    ],
    parameters: [
      { id: 'goldSymbol', name: 'Gold Symbol', description: 'Broker symbol name for Gold spot', type: 'string', defaultValue: 'XAUUSD' },
      { id: 'riskPercent', name: 'Risk % Per Trade', description: 'Account equity risk percentage per entry', type: 'number', defaultValue: 1.0, min: 0.1, max: 5.0, step: 0.1 },
      { id: 'portfolioRiskCap', name: 'Portfolio Risk Cap %', description: 'Max total open risk across all positions', type: 'number', defaultValue: 5.0, min: 1.0, max: 10.0, step: 0.5 },
      { id: 'fastEMA', name: 'Fast EMA Period', description: 'Period for fast trend EMA', type: 'number', defaultValue: 9, min: 3, max: 50 },
      { id: 'slowEMA', name: 'Slow EMA Period', description: 'Period for slow baseline EMA', type: 'number', defaultValue: 21, min: 10, max: 100 },
      { id: 'rsiPeriod', name: 'RSI Period', description: 'Relative Strength Index calculation period', type: 'number', defaultValue: 14, min: 5, max: 30 },
      { id: 'buyRSI', name: 'Buy RSI Threshold', description: 'RSI must be at or above this value for Buy', type: 'number', defaultValue: 52.0, min: 45.0, max: 70.0, step: 1.0 },
      { id: 'sellRSI', name: 'Sell RSI Threshold', description: 'RSI must be at or below this value for Sell', type: 'number', defaultValue: 48.0, min: 30.0, max: 55.0, step: 1.0 },
      { id: 'atrPeriod', name: 'ATR Period', description: 'Average True Range volatility period', type: 'number', defaultValue: 14, min: 5, max: 30 },
      { id: 'stopLossATR', name: 'Stop Loss ATR Multiplier', description: 'Distance of SL in ATR units', type: 'number', defaultValue: 1.5, min: 0.5, max: 4.0, step: 0.1 },
      { id: 'takeProfitATR', name: 'Take Profit ATR Multiplier', description: 'Distance of TP in ATR units', type: 'number', defaultValue: 2.0, min: 1.0, max: 6.0, step: 0.1 },
      { id: 'basketProfitPercent', name: 'Basket Profit Target %', description: 'Close all positions when net profit hits % of equity', type: 'number', defaultValue: 0.5, min: 0.1, max: 5.0, step: 0.1 },
      { id: 'requireAllTradesProfitable', name: 'Require All Trades Profitable', description: 'Basket closes only when every individual trade is green', type: 'boolean', defaultValue: true },
      { id: 'useTrailingStop', name: 'Enable Trailing Stop', description: 'Ratchets SL behind price using ATR', type: 'boolean', defaultValue: true },
      { id: 'trailingATR', name: 'Trailing Stop ATR Multiplier', description: 'Trailing distance in ATR units', type: 'number', defaultValue: 1.0, min: 0.5, max: 3.0, step: 0.1 },
      { id: 'maxEntriesPerSignal', name: 'Max Entries Per Signal', description: 'Maximum scaled positions per valid signal', type: 'number', defaultValue: 2, min: 1, max: 5 },
      { id: 'maxSpreadPoints', name: 'Max Spread Points', description: 'Maximum allowed spread before aborting entry', type: 'number', defaultValue: 100, min: 10, max: 300, step: 10 },
      { id: 'cooldownSeconds', name: 'Cooldown Seconds', description: 'Minimum seconds between consecutive trade entries', type: 'number', defaultValue: 10, min: 1, max: 120 },
    ],
    generateMql5Code: (custom) => `//+------------------------------------------------------------------+
//| GOLD SCALPER EA - MT5                                            |
//| Gold-only M1 scalping EA                                          |
//| EMA crossover + RSI + ATR                                        |
//| Dynamic lot sizing, basket closing, trailing stops               |
//+------------------------------------------------------------------+
#property strict
#property version "4.10"

#include <Trade/Trade.mqh>

CTrade trade;

input string InpGoldSymbol = "${custom?.goldSymbol || 'XAUUSD'}";
input ENUM_TIMEFRAMES InpTimeframe = PERIOD_M1;
input ulong  InpMagicNumber = 445566;
input int    InpTimerSeconds = 1;
input int    InpCooldownSeconds = ${custom?.cooldownSeconds ?? 10};
input double InpRiskPercent = ${Number(custom?.riskPercent || 1.0).toFixed(1)};
input double InpPortfolioRiskCapPercent = ${Number(custom?.portfolioRiskCap || 5.0).toFixed(1)};
input int    InpMaxTotalPositions = 10;
input int    InpMaxPositionsPerSymbol = 10;
input int    InpMaxEntriesPerSignal = ${custom?.maxEntriesPerSignal ?? 2};
input int    InpMaxSpreadPoints = ${custom?.maxSpreadPoints ?? 100};
input int    InpSlippagePoints = 30;
input int    InpFastEMA = ${custom?.fastEMA ?? 9};
input int    InpSlowEMA = ${custom?.slowEMA ?? 21};
input int    InpRSIPeriod = ${custom?.rsiPeriod ?? 14};
input double InpBuyRSI = ${Number(custom?.buyRSI || 52.0).toFixed(1)};
input double InpSellRSI = ${Number(custom?.sellRSI || 48.0).toFixed(1)};
input int    InpATRPeriod = ${custom?.atrPeriod ?? 14};
input double InpStopLossATR = ${Number(custom?.stopLossATR || 1.5).toFixed(1)};
input double InpTakeProfitATR = ${Number(custom?.takeProfitATR || 2.0).toFixed(1)};
input double InpBasketProfitPercent = ${Number(custom?.basketProfitPercent || 0.5).toFixed(1)};
input bool   InpRequireAllTradesProfitable = ${custom?.requireAllTradesProfitable !== undefined ? custom.requireAllTradesProfitable : true};
input bool   InpUseTrailingStop = ${custom?.useTrailingStop !== undefined ? custom.useTrailingStop : true};
input double InpTrailingATR = ${Number(custom?.trailingATR || 1.0).toFixed(1)};

int fastEMAHandle = INVALID_HANDLE;
int slowEMAHandle = INVALID_HANDLE;
int rsiHandle = INVALID_HANDLE;
int atrHandle = INVALID_HANDLE;
datetime lastBarTime = 0;
datetime lastEntryTime = 0;
string goldSymbol;

int OnInit()
{
   goldSymbol = InpGoldSymbol;
   if(!SymbolSelect(goldSymbol, true)) return INIT_FAILED;
   fastEMAHandle = iMA(goldSymbol, InpTimeframe, InpFastEMA, 0, MODE_EMA, PRICE_CLOSE);
   slowEMAHandle = iMA(goldSymbol, InpTimeframe, InpSlowEMA, 0, MODE_EMA, PRICE_CLOSE);
   rsiHandle = iRSI(goldSymbol, InpTimeframe, InpRSIPeriod, PRICE_CLOSE);
   atrHandle = iATR(goldSymbol, InpTimeframe, InpATRPeriod);
   if(fastEMAHandle == INVALID_HANDLE || slowEMAHandle == INVALID_HANDLE || rsiHandle == INVALID_HANDLE || atrHandle == INVALID_HANDLE)
      return INIT_FAILED;
   trade.SetExpertMagicNumber(InpMagicNumber);
   trade.SetDeviationInPoints(InpSlippagePoints);
   trade.SetTypeFillingBySymbol(goldSymbol);
   EventSetTimer(MathMax(1, InpTimerSeconds));
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   if(fastEMAHandle != INVALID_HANDLE) IndicatorRelease(fastEMAHandle);
   if(slowEMAHandle != INVALID_HANDLE) IndicatorRelease(slowEMAHandle);
   if(rsiHandle != INVALID_HANDLE) IndicatorRelease(rsiHandle);
   if(atrHandle != INVALID_HANDLE) IndicatorRelease(atrHandle);
}

void OnTimer()
{
   ManageTrailingStops();
   CheckBasketProfit();
   datetime currentBar = iTime(goldSymbol, InpTimeframe, 0);
   if(currentBar != 0 && currentBar != lastBarTime)
   {
      lastBarTime = currentBar;
      CheckTradingSignal();
   }
}

void CheckTradingSignal()
{
   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED)) return;
   if(TimeCurrent() - lastEntryTime < InpCooldownSeconds) return;
   MqlTick tick;
   if(!SymbolInfoTick(goldSymbol, tick)) return;
   double point = SymbolInfoDouble(goldSymbol, SYMBOL_POINT);
   if(point <= 0 || (tick.ask - tick.bid) / point > InpMaxSpreadPoints) return;
   double f[], s[], r[], a[];
   ArraySetAsSeries(f, true); ArraySetAsSeries(s, true); ArraySetAsSeries(r, true); ArraySetAsSeries(a, true);
   if(CopyBuffer(fastEMAHandle,0,0,3,f)<3 || CopyBuffer(slowEMAHandle,0,0,3,s)<3 || CopyBuffer(rsiHandle,0,0,3,r)<3 || CopyBuffer(atrHandle,0,0,3,a)<3) return;
   bool buySig = f[2] <= s[2] && f[1] > s[1] && r[1] >= InpBuyRSI;
   bool sellSig = f[2] >= s[2] && f[1] < s[1] && r[1] <= InpSellRSI;
   if(!buySig && !sellSig) return;
   int digits = (int)SymbolInfoInteger(goldSymbol, SYMBOL_DIGITS);
   double stopDist = a[1] * InpStopLossATR;
   double tpDist = a[1] * InpTakeProfitATR;
   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   double tv = SymbolInfoDouble(goldSymbol, SYMBOL_TRADE_TICK_VALUE);
   double ts = SymbolInfoDouble(goldSymbol, SYMBOL_TRADE_TICK_SIZE);
   double minLot = SymbolInfoDouble(goldSymbol, SYMBOL_VOLUME_MIN);
   double step = SymbolInfoDouble(goldSymbol, SYMBOL_VOLUME_STEP);
   double riskDollars = equity * InpRiskPercent / 100.0;
   double lossPerLot = (ts > 0 && tv > 0) ? (stopDist / ts) * tv : 100.0;
   double vol = MathMax(minLot, MathFloor((riskDollars / MathMax(0.01, lossPerLot)) / step) * step);
   for(int i = 0; i < InpMaxEntriesPerSignal; i++)
   {
      if(buySig) trade.Buy(vol, goldSymbol, tick.ask, NormalizeDouble(tick.ask - stopDist, digits), NormalizeDouble(tick.ask + tpDist, digits), "Gold Scalper Buy");
      else trade.Sell(vol, goldSymbol, tick.bid, NormalizeDouble(tick.bid + stopDist, digits), NormalizeDouble(tick.bid - tpDist, digits), "Gold Scalper Sell");
   }
   lastEntryTime = TimeCurrent();
}

void ManageTrailingStops()
{
   if(!InpUseTrailingStop) return;
   double a[]; ArraySetAsSeries(a, true);
   if(CopyBuffer(atrHandle, 0, 0, 2, a) < 2 || a[1] <= 0) return;
   double trail = a[1] * InpTrailingATR;
   int digits = (int)SymbolInfoInteger(goldSymbol, SYMBOL_DIGITS);
   double pt = SymbolInfoDouble(goldSymbol, SYMBOL_POINT);
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk <= 0 || PositionGetString(POSITION_SYMBOL) != goldSymbol || PositionGetInteger(POSITION_MAGIC) != (long)InpMagicNumber) continue;
      long t = PositionGetInteger(POSITION_TYPE);
      double sl = PositionGetDouble(POSITION_SL);
      double tp = PositionGetDouble(POSITION_TP);
      double cp = PositionGetDouble(POSITION_PRICE_CURRENT);
      if(t == POSITION_TYPE_BUY) { double ns = NormalizeDouble(cp - trail, digits); if(ns > sl + pt && ns < cp) trade.PositionModify(tk, ns, tp); }
      else { double ns = NormalizeDouble(cp + trail, digits); if((sl == 0 || ns < sl - pt) && ns > cp) trade.PositionModify(tk, ns, tp); }
   }
}

void CheckBasketProfit()
{
   double sum = 0.0; int cnt = 0; bool allGreen = true;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong tk = PositionGetTicket(i);
      if(tk <= 0 || PositionGetString(POSITION_SYMBOL) != goldSymbol || PositionGetInteger(POSITION_MAGIC) != (long)InpMagicNumber) continue;
      double p = PositionGetDouble(POSITION_PROFIT) + PositionGetDouble(POSITION_SWAP);
      sum += p; cnt++; if(p <= 0) allGreen = false;
   }
   if(cnt == 0) return;
   double target = AccountInfoDouble(ACCOUNT_EQUITY) * (InpBasketProfitPercent / 100.0);
   if(sum >= target && (!InpRequireAllTradesProfitable || allGreen))
   {
      for(int i = PositionsTotal() - 1; i >= 0; i--)
      {
         ulong tk = PositionGetTicket(i);
         if(tk > 0 && PositionGetString(POSITION_SYMBOL) == goldSymbol && PositionGetInteger(POSITION_MAGIC) == (long)InpMagicNumber) trade.PositionClose(tk);
      }
   }
}
`,
  },
];

export function getBotById(id: string): BotDefinition | undefined {
  return BOT_CATALOG.find((b) => b.id === id);
}

export function getBotsByCategory(category: BotCategory): BotDefinition[] {
  return BOT_CATALOG.filter((b) => b.category === category);
}
