/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Shared MT5 Bridge Script Templates (zero hardcoded secrets — all credentials via env vars).
 * Pure module usable by both backend routes and browser UI so downloads & copy work instantly.
 */

export type Mt5BridgeFileName =
  | 'mt5_python_bridge.py'
  | 'NjiaFedha_MT5_Bridge.mq5'
  | 'requirements.txt';

export interface Mql5EaOptions {
  symbol?: string;
  syncSeconds?: number;
  magicNumber?: number;
  timeframe?: 'M1' | 'M5' | 'M15' | 'M30' | 'H1';
}

function sanitizeMqlSymbol(raw?: string): string {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 16);
}

function sanitizeTf(raw?: string): 'M1' | 'M5' | 'M15' | 'M30' | 'H1' {
  const u = String(raw || 'M5').toUpperCase().trim();
  if (u === 'M1' || u === 'M5' || u === 'M15' || u === 'M30' || u === 'H1') return u;
  return 'M5';
}

export function buildRequirementsTxt(): string {
  return `MetaTrader5>=5.0.45\nrequests>=2.31.0\n`;
}

export function buildPythonBridgeScript(serverOrigin: string): string {
  const safeOrigin = serverOrigin.replace(/\/+$/, '').replace(/["'\\\r\n]/g, '');
  return `"""
MT5 Python Bridge (Windows + MetaTrader 5 Desktop Terminal)
===========================================================
Data flow:
  MT5 Terminal (logged in) -> this Python script -> Backend API -> Website

Setup (Windows PowerShell):
  1. pip install -r requirements.txt
  2. Set environment variables (never hardcode secrets or passwords):
       setx MT5_BRIDGE_URL "${safeOrigin}"
       setx EA_BRIDGE_SECRET "your-secret-matching-server-env"
       setx MT5_SYMBOL "XAUUSD"
  3. Open MetaTrader 5, log in to your DEMO account first, enable Algo Trading,
     and verify your broker's gold symbol name in Market Watch (e.g. XAUUSD, GOLD, XAUUSD.m).
  4. Run:
       python mt5_python_bridge.py

Safety reminder:
  - Test on a DEMO account for weeks before considering live funds.
  - Scalping costs (spread + slippage on gold) can erase thin edges.
  - Keep all secrets in environment variables.
"""

import os
import sys
import time
from typing import Any, Dict, List, Optional

import MetaTrader5 as mt5
import requests

BACKEND_URL = os.environ.get("MT5_BRIDGE_URL", "${safeOrigin}").rstrip("/")
BRIDGE_SECRET = os.environ.get("EA_BRIDGE_SECRET", "").strip()
SYMBOL = os.environ.get("MT5_SYMBOL", "XAUUSD").strip()
POLL_SECONDS = max(5, int(os.environ.get("MT5_POLL_SECONDS", "15")))
CANDLE_COUNT = max(50, min(300, int(os.environ.get("MT5_CANDLE_COUNT", "120"))))
TIMEFRAME_LABEL = os.environ.get("MT5_TIMEFRAME", "M5").upper().strip()
MAGIC = int(os.environ.get("MT5_MAGIC", "445566"))

TIMEFRAME_MAP = {
    "M1": mt5.TIMEFRAME_M1,
    "M5": mt5.TIMEFRAME_M5,
    "M15": mt5.TIMEFRAME_M15,
    "M30": mt5.TIMEFRAME_M30,
    "H1": mt5.TIMEFRAME_H1,
}


def auth_headers() -> Dict[str, str]:
    headers = {"Content-Type": "application/json"}
    if BRIDGE_SECRET:
        headers["X-EA-Bridge-Secret"] = BRIDGE_SECRET
    return headers


def ensure_symbol(symbol: str) -> bool:
    info = mt5.symbol_info(symbol)
    if info is None:
        print(f"[ERROR] Symbol '{symbol}' not found in Market Watch. Check your broker naming (e.g. GOLD, XAUUSD.m).")
        return False
    if not info.visible:
        if not mt5.symbol_select(symbol, True):
            print(f"[ERROR] Could not enable symbol '{symbol}' in Market Watch.")
            return False
    return True


def fetch_candles(symbol: str, tf_code: int, count: int) -> List[Dict[str, Any]]:
    rates = mt5.copy_rates_from_pos(symbol, tf_code, 0, count)
    if rates is None or len(rates) == 0:
        return []
    return [
        {
            "time": int(r["time"]),
            "open": float(r["open"]),
            "high": float(r["high"]),
            "low": float(r["low"]),
            "close": float(r["close"]),
            "volume": float(r["tick_volume"]),
        }
        for r in rates
    ]


def collect_positions(symbol: str) -> List[Dict[str, Any]]:
    positions = mt5.positions_get(symbol=symbol)
    if not positions:
        return []
    out = []
    for p in positions:
        out.append(
            {
                "ticket": int(p.ticket),
                "symbol": str(p.symbol),
                "type": "BUY" if p.type == mt5.POSITION_TYPE_BUY else "SELL",
                "volume": float(p.volume),
                "openPrice": float(p.price_open),
                "currentPrice": float(p.price_current),
                "sl": float(p.sl),
                "tp": float(p.tp),
                "profit": float(p.profit),
                "openTime": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(int(p.time))),
            }
        )
    return out


def pick_filling_mode(symbol: str) -> int:
    info = mt5.symbol_info(symbol)
    if info is None:
        return mt5.ORDER_FILLING_FOK
    filling = info.filling_mode
    if filling & 2:
        return mt5.ORDER_FILLING_IOC
    if filling & 1:
        return mt5.ORDER_FILLING_FOK
    return mt5.ORDER_FILLING_RETURN


def close_position_by_ticket(ticket: int) -> bool:
    pos_list = mt5.positions_get(ticket=ticket)
    if not pos_list:
        print(f"[WARN] Ticket #{ticket} not found to close.")
        return False
    p = pos_list[0]
    tick = mt5.symbol_info_tick(p.symbol)
    if tick is None:
        return False
    is_buy = p.type == mt5.POSITION_TYPE_BUY
    req = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": p.symbol,
        "volume": p.volume,
        "type": mt5.ORDER_TYPE_SELL if is_buy else mt5.ORDER_TYPE_BUY,
        "position": p.ticket,
        "price": tick.bid if is_buy else tick.ask,
        "deviation": 30,
        "magic": MAGIC,
        "comment": "MT5Bridge Close",
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": pick_filling_mode(p.symbol),
    }
    res = mt5.order_send(req)
    ok = res is not None and res.retcode == mt5.TRADE_RETCODE_DONE
    print(f"[CLOSE] Ticket #{ticket} -> retcode={getattr(res, 'retcode', None)} ok={ok}")
    return ok


def execute_queued_order(order: Optional[Dict[str, Any]]) -> None:
    if not order:
        return
    action = str(order.get("action", "")).upper()
    sym = str(order.get("symbol") or SYMBOL).strip()

    if action == "CLOSE_ALL":
        for p in mt5.positions_get(symbol=sym) or []:
            close_position_by_ticket(int(p.ticket))
        return

    if action == "CLOSE":
        ticket = int(order.get("ticket") or 0)
        if ticket > 0:
            close_position_by_ticket(ticket)
        return

    if action not in ("BUY", "SELL"):
        return

    if not ensure_symbol(sym):
        return
    tick = mt5.symbol_info_tick(sym)
    if tick is None:
        print(f"[ERROR] No tick available for {sym}.")
        return

    vol = max(0.01, float(order.get("volume") or 0.01))
    sl = float(order.get("sl") or 0.0)
    tp = float(order.get("tp") or 0.0)
    is_buy = action == "BUY"
    req = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": sym,
        "volume": vol,
        "type": mt5.ORDER_TYPE_BUY if is_buy else mt5.ORDER_TYPE_SELL,
        "price": tick.ask if is_buy else tick.bid,
        "sl": sl if sl > 0 else 0.0,
        "tp": tp if tp > 0 else 0.0,
        "deviation": 30,
        "magic": int(order.get("magic") or MAGIC),
        "comment": "MT5Terminal",
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": pick_filling_mode(sym),
    }
    res = mt5.order_send(req)
    print(f"[ORDER] {action} {vol} {sym} -> retcode={getattr(res, 'retcode', None)} ticket={getattr(res, 'order', None)}")


def main() -> None:
    if not BRIDGE_SECRET:
        print("[WARN] EA_BRIDGE_SECRET is not set. Protected backend routes will reject unauthenticated calls.")

    if not mt5.initialize():
        print(f"[FATAL] mt5.initialize() failed: {mt5.last_error()}")
        sys.exit(1)

    if not ensure_symbol(SYMBOL):
        mt5.shutdown()
        sys.exit(1)

    tf_code = TIMEFRAME_MAP.get(TIMEFRAME_LABEL, mt5.TIMEFRAME_M5)
    print(f"[OK] Connected to MT5. Bridging {SYMBOL} ({TIMEFRAME_LABEL}) -> {BACKEND_URL} every {POLL_SECONDS}s")

    try:
        while True:
            acct = mt5.account_info()
            tick = mt5.symbol_info_tick(SYMBOL)
            info = mt5.symbol_info(SYMBOL)
            spread_pts = int(getattr(info, "spread", 0)) if info else 0
            candles = fetch_candles(SYMBOL, tf_code, CANDLE_COUNT)
            positions = collect_positions(SYMBOL)

            if candles:
                try:
                    c_resp = requests.post(
                        f"{BACKEND_URL}/api/mt5/candles",
                        headers=auth_headers(),
                        json={
                            "symbol": SYMBOL,
                            "timeframe": TIMEFRAME_LABEL,
                            "spreadPoints": spread_pts,
                            "bid": float(tick.bid) if tick else 0.0,
                            "ask": float(tick.ask) if tick else 0.0,
                            "candles": candles,
                            "bridgeType": "python_mt5",
                        },
                        timeout=12,
                    )
                    if not c_resp.ok:
                        print(f"[WARN] /api/mt5/candles HTTP {c_resp.status_code}: {c_resp.text[:160]}")
                except Exception as exc:
                    print(f"[WARN] Candle upload failed: {exc}")

            try:
                hb_payload = {
                    "symbol": SYMBOL,
                    "bridgeType": "python_mt5",
                    "login": str(acct.login) if acct else "",
                    "server": str(acct.server) if acct else "",
                    "balance": float(acct.balance) if acct else 0.0,
                    "equity": float(acct.equity) if acct else 0.0,
                    "currency": str(acct.currency) if acct else "USD",
                    "tradeMode": "DEMO" if acct and acct.trade_mode == mt5.ACCOUNT_TRADE_MODE_DEMO else "LIVE",
                    "spreadPoints": spread_pts,
                    "bid": float(tick.bid) if tick else 0.0,
                    "ask": float(tick.ask) if tick else 0.0,
                    "positions": positions,
                }
                hb_resp = requests.post(
                    f"{BACKEND_URL}/api/mt5/bridge/heartbeat",
                    headers=auth_headers(),
                    json=hb_payload,
                    timeout=12,
                )
                if hb_resp.ok:
                    data = hb_resp.json()
                    order = data.get("order")
                    if order:
                        execute_queued_order(order)
                else:
                    print(f"[WARN] /api/mt5/bridge/heartbeat HTTP {hb_resp.status_code}: {hb_resp.text[:160]}")
            except Exception as exc:
                print(f"[WARN] Heartbeat failed: {exc}")

            time.sleep(POLL_SECONDS)
    except KeyboardInterrupt:
        print("\\n[STOP] Shutting down MT5 bridge cleanly.")
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()
`;
}

export function buildMql5EaScript(serverOrigin: string, options: Mql5EaOptions = {}): string {
  const safeOrigin = serverOrigin.replace(/\/+$/, '').replace(/["'\\\r\n]/g, '');
  const safeSymbol = sanitizeMqlSymbol(options.symbol);
  const safeSync = Math.max(3, Math.min(60, Math.round(Number(options.syncSeconds) || 5)));
  const safeMagic = Math.max(1, Math.min(999999999, Math.round(Number(options.magicNumber) || 445566)));
  const safeTf = sanitizeTf(options.timeframe);
  const mqlPeriod = `PERIOD_${safeTf}`;

  return `//+------------------------------------------------------------------+
//|                                          NjiaFedha_MT5_Bridge.mq5|
//|  FREE Built-In MT5 Bridge (Works with JustMarkets & any MT5)     |
//|                                                                  |
//|  1. In MT5: Tools -> Options -> Expert Advisors                  |
//|     [x] Allow Algorithmic Trading                                |
//|     [x] Allow WebRequest for listed URL                          |
//|     Add: ${safeOrigin}
//|  2. Copy this file to MQL5/Experts/ and compile (F7).            |
//|  3. Drag onto your Gold chart, enter BridgeSecret (matching      |
//|     EA_BRIDGE_SECRET in server Secrets), click OK.               |
//|  4. Click Algo Trading so it turns GREEN. Test on DEMO first!    |
//+------------------------------------------------------------------+
#property strict
#include <Trade/Trade.mqh>

input string BackendUrl       = "${safeOrigin}";
input string BridgeSecret     = "";            // Must match EA_BRIDGE_SECRET env var on server
input string SymbolOverride   = "${safeSymbol}"; // Broker symbol (e.g. XAUUSD, XAUUSDm, GOLD). Blank = chart symbol
input int    SyncSeconds      = ${safeSync};    // Heartbeat & order poll interval (seconds)
input int    CandleSyncSec    = 60;            // Upload real broker candles interval (seconds)
input int    CandleCount      = 100;           // Number of bars synced to website chart
input ulong  MagicNumber      = ${safeMagic};

CTrade trade;
datetime g_lastCandleSync = 0;

string ActiveSymbol()
{
   return (StringLen(SymbolOverride) > 0) ? SymbolOverride : _Symbol;
}

string JsonEscape(string s)
{
   StringReplace(s, "\\\\", "\\\\\\\\");
   StringReplace(s, "\\"", "'");
   StringReplace(s, "\\r", " ");
   StringReplace(s, "\\n", " ");
   return s;
}

string BuildHeaders()
{
   string headers = "Content-Type: application/json\\r\\n";
   if(StringLen(BridgeSecret) > 0)
      headers += "X-EA-Bridge-Secret: " + BridgeSecret + "\\r\\n";
   return headers;
}

void SendAck(string orderId, string action, string status, long retcode, ulong ticket, double price, string msg)
{
   string payload = StringFormat(
      "{\\"orderId\\":\\"%s\\",\\"action\\":\\"%s\\",\\"status\\":\\"%s\\",\\"retcode\\":%I64d,\\"ticket\\":%I64u,\\"price\\":%.3f,\\"message\\":\\"%s\\",\\"bridgeType\\":\\"mt5_ea\\"}",
      JsonEscape(orderId),
      JsonEscape(action),
      JsonEscape(status),
      retcode,
      ticket,
      price,
      JsonEscape(msg)
   );
   char post[], result[];
   StringToCharArray(payload, post, 0, WHOLE_ARRAY, CP_UTF8);
   ArrayResize(post, ArraySize(post) - 1);
   string respHeaders;
   string url = BackendUrl + "/api/mt5/bridge/ack";
   WebRequest("POST", url, BuildHeaders(), 6000, post, result, respHeaders);
}

string BuildPositionsJson(string sym)
{
   string json = "[";
   bool first = true;
   int total = PositionsTotal();
   for(int i = 0; i < total; i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0 || !PositionSelectByTicket(ticket)) continue;
      string psym = PositionGetString(POSITION_SYMBOL);
      if(psym != sym) continue;

      if(!first) json += ",";
      first = false;
      long ptype = PositionGetInteger(POSITION_TYPE);
      string dir = (ptype == POSITION_TYPE_BUY) ? "BUY" : "SELL";
      int digits = (int)SymbolInfoInteger(psym, SYMBOL_DIGITS);
      if(digits < 2 || digits > 5) digits = 3;
      json += StringFormat(
         "{\\"ticket\\":%I64u,\\"symbol\\":\\"%s\\",\\"type\\":\\"%s\\",\\"volume\\":%.2f,\\"openPrice\\":%s,\\"currentPrice\\":%s,\\"sl\\":%s,\\"tp\\":%s,\\"profit\\":%.2f}",
         ticket, psym, dir,
         PositionGetDouble(POSITION_VOLUME),
         DoubleToString(PositionGetDouble(POSITION_PRICE_OPEN), digits),
         DoubleToString(PositionGetDouble(POSITION_PRICE_CURRENT), digits),
         DoubleToString(PositionGetDouble(POSITION_SL), digits),
         DoubleToString(PositionGetDouble(POSITION_TP), digits),
         PositionGetDouble(POSITION_PROFIT)
      );
   }
   json += "]";
   return json;
}

string JsonExtractString(string body, string key)
{
   string token = "\\"" + key + "\\":\\"";
   int start = StringFind(body, token);
   if(start < 0) return "";
   start += StringLen(token);
   int end = StringFind(body, "\\"", start);
   if(end < 0) return "";
   return StringSubstr(body, start, end - start);
}

double JsonExtractNumber(string body, string key)
{
   string token = "\\"" + key + "\\":";
   int start = StringFind(body, token);
   if(start < 0) return 0.0;
   start += StringLen(token);
   int end = start;
   int len = StringLen(body);
   while(end < len)
   {
      ushort ch = StringGetCharacter(body, end);
      if((ch >= '0' && ch <= '9') || ch == '.' || ch == '-' || ch == '+')
         end++;
      else
         break;
   }
   return StringToDouble(StringSubstr(body, start, end - start));
}

void UploadCandles(string sym)
{
   MqlRates rates[];
   ArraySetAsSeries(rates, false);
   int count = MathMax(50, MathMin(200, CandleCount));
   int copied = CopyRates(sym, ${mqlPeriod}, 0, count, rates);
   if(copied <= 0) return;

   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   if(digits < 2 || digits > 5) digits = 3;
   double bid = SymbolInfoDouble(sym, SYMBOL_BID);
   double ask = SymbolInfoDouble(sym, SYMBOL_ASK);
   int spread = (int)SymbolInfoInteger(sym, SYMBOL_SPREAD);

   string bars = "[";
   for(int i = 0; i < copied; i++)
   {
      if(i > 0) bars += ",";
      bars += StringFormat(
         "{\\"time\\":%I64d,\\"open\\":%s,\\"high\\":%s,\\"low\\":%s,\\"close\\":%s,\\"volume\\":%I64d}",
         (long)rates[i].time,
         DoubleToString(rates[i].open, digits),
         DoubleToString(rates[i].high, digits),
         DoubleToString(rates[i].low, digits),
         DoubleToString(rates[i].close, digits),
         (long)rates[i].tick_volume
      );
   }
   bars += "]";

   string payload = StringFormat(
      "{\\"symbol\\":\\"%s\\",\\"timeframe\\":\\"${safeTf}\\",\\"bridgeType\\":\\"mt5_ea\\",\\"spreadPoints\\":%d,\\"bid\\":%s,\\"ask\\":%s,\\"candles\\":%s}",
      sym, spread, DoubleToString(bid, digits), DoubleToString(ask, digits), bars
   );

   char post[], result[];
   StringToCharArray(payload, post, 0, WHOLE_ARRAY, CP_UTF8);
   ArrayResize(post, ArraySize(post) - 1);
   string respHeaders;
   string url = BackendUrl + "/api/mt5/candles";
   int code = WebRequest("POST", url, BuildHeaders(), 10000, post, result, respHeaders);
   if(code != 200)
      Print("MT5 Bridge candle sync HTTP ", code, " err=", GetLastError());
}

void HandleQueuedOrder(string resp, string sym)
{
   if(StringFind(resp, "\\"order\\":null") >= 0) return;

   int orderPos = StringFind(resp, "\\"order\\":{");
   string orderJson = (orderPos >= 0) ? StringSubstr(resp, orderPos) : resp;
   string orderId = JsonExtractString(orderJson, "id");
   string action  = JsonExtractString(orderJson, "action");
   string reqSym  = JsonExtractString(orderJson, "symbol");
   string targetSym = (StringLen(reqSym) > 0 && SymbolSelect(reqSym, true)) ? reqSym : sym;

   if(action == "PING")
   {
      string acctSrv = AccountInfoString(ACCOUNT_SERVER);
      SendAck(orderId, "PING", "OK", 0, 0, SymbolInfoDouble(targetSym, SYMBOL_BID), "Round-trip verified on " + acctSrv + " (" + targetSym + ")");
      return;
   }

   if(!TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) || !MQLInfoInteger(MQL_TRADE_ALLOWED))
   {
      SendAck(orderId, action, "ERROR", 10027, 0, 0.0, "Algo Trading is OFF in MT5. Click the Algo Trading button so it turns green.");
      return;
   }

   trade.SetExpertMagicNumber(MagicNumber);
   trade.SetTypeFillingBySymbol(targetSym);
   trade.SetDeviationInPoints(30);

   if(action == "CLOSE_ALL")
   {
      int closed = 0;
      for(int i = PositionsTotal() - 1; i >= 0; i--)
      {
         ulong ticket = PositionGetTicket(i);
         if(ticket > 0 && PositionSelectByTicket(ticket) && PositionGetString(POSITION_SYMBOL) == targetSym)
         {
            if(trade.PositionClose(ticket)) closed++;
         }
      }
      SendAck(orderId, "CLOSE_ALL", "OK", trade.ResultRetcode(), 0, trade.ResultPrice(), StringFormat("Closed %d position(s) on %s", closed, targetSym));
      return;
   }

   if(action == "CLOSE")
   {
      ulong ticket = (ulong)JsonExtractNumber(orderJson, "ticket");
      if(ticket > 0 && trade.PositionClose(ticket))
         SendAck(orderId, "CLOSE", "OK", trade.ResultRetcode(), ticket, trade.ResultPrice(), StringFormat("Closed ticket #%I64u", ticket));
      else
         SendAck(orderId, "CLOSE", "ERROR", trade.ResultRetcode(), ticket, 0.0, "Close failed: " + trade.ResultRetcodeDescription());
      return;
   }

   if(action != "BUY" && action != "SELL") return;

   double vol = JsonExtractNumber(orderJson, "volume");
   double sl  = JsonExtractNumber(orderJson, "sl");
   double tp  = JsonExtractNumber(orderJson, "tp");
   if(vol < 0.01) vol = 0.01;
   int digits = (int)SymbolInfoInteger(targetSym, SYMBOL_DIGITS);
   if(sl > 0) sl = NormalizeDouble(sl, digits);
   if(tp > 0) tp = NormalizeDouble(tp, digits);

   bool ok = (action == "BUY")
      ? trade.Buy(vol, targetSym, 0.0, sl, tp, "MT5Bridge")
      : trade.Sell(vol, targetSym, 0.0, sl, tp, "MT5Bridge");

   if(ok)
      SendAck(orderId, action, "OK", trade.ResultRetcode(), trade.ResultOrder(), trade.ResultPrice(), StringFormat("Filled %s %.2f %s @ %.3f", action, vol, targetSym, trade.ResultPrice()));
   else
      SendAck(orderId, action, "ERROR", trade.ResultRetcode(), 0, 0.0, "Rejected: " + trade.ResultRetcodeDescription());
}

void SyncWithBackend()
{
   string sym = ActiveSymbol();
   if(!SymbolSelect(sym, true))
   {
      Print("MT5 Bridge WARNING: Symbol ", sym, " not found in Market Watch. Check your broker naming.");
      return;
   }

   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   if(digits < 2 || digits > 5) digits = 3;
   double bid = SymbolInfoDouble(sym, SYMBOL_BID);
   double ask = SymbolInfoDouble(sym, SYMBOL_ASK);
   int spread = (int)SymbolInfoInteger(sym, SYMBOL_SPREAD);
   long tradeMode = AccountInfoInteger(ACCOUNT_TRADE_MODE);
   string modeLabel = (tradeMode == ACCOUNT_TRADE_MODE_DEMO) ? "DEMO" : "LIVE";

   string payload = StringFormat(
      "{\\"symbol\\":\\"%s\\",\\"bridgeType\\":\\"mt5_ea\\",\\"login\\":\\"%I64d\\",\\"server\\":\\"%s\\",\\"balance\\":%.2f,\\"equity\\":%.2f,\\"currency\\":\\"%s\\",\\"tradeMode\\":\\"%s\\",\\"spreadPoints\\":%d,\\"bid\\":%s,\\"ask\\":%s,\\"positions\\":%s}",
      sym,
      AccountInfoInteger(ACCOUNT_LOGIN),
      JsonEscape(AccountInfoString(ACCOUNT_SERVER)),
      AccountInfoDouble(ACCOUNT_BALANCE),
      AccountInfoDouble(ACCOUNT_EQUITY),
      AccountInfoString(ACCOUNT_CURRENCY),
      modeLabel,
      spread,
      DoubleToString(bid, digits),
      DoubleToString(ask, digits),
      BuildPositionsJson(sym)
   );

   char post[], result[];
   StringToCharArray(payload, post, 0, WHOLE_ARRAY, CP_UTF8);
   ArrayResize(post, ArraySize(post) - 1);

   string respHeaders;
   string url = BackendUrl + "/api/mt5/bridge/heartbeat";
   int code = WebRequest("POST", url, BuildHeaders(), 8000, post, result, respHeaders);
   if(code == 200)
   {
      string respBody = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
      HandleQueuedOrder(respBody, sym);
   }
   else
   {
      Print("MT5 Bridge WebRequest HTTP ", code, " err=", GetLastError());
   }

   if(TimeCurrent() - g_lastCandleSync >= MathMax(15, CandleSyncSec))
   {
      g_lastCandleSync = TimeCurrent();
      UploadCandles(sym);
   }
}

int OnInit()
{
   EventSetTimer(MathMax(3, SyncSeconds));
   Print("NjiaFedha FREE MT5 Bridge started on ", ActiveSymbol(), " -> ", BackendUrl);
   SyncWithBackend();
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   EventKillTimer();
}

void OnTimer()
{
   SyncWithBackend();
}
`;
}

export function getMt5BridgeFile(
  fileName: string,
  serverOrigin: string,
  eaOptions?: Mql5EaOptions
): { content: string; contentType: string; downloadName: string } | null {
  switch (fileName) {
    case 'mt5_python_bridge.py':
      return {
        content: buildPythonBridgeScript(serverOrigin),
        contentType: 'text/x-python; charset=utf-8',
        downloadName: 'mt5_python_bridge.py',
      };
    case 'NjiaFedha_MT5_Bridge.mq5':
      return {
        content: buildMql5EaScript(serverOrigin, eaOptions),
        contentType: 'text/plain; charset=utf-8',
        downloadName: 'NjiaFedha_MT5_Bridge.mq5',
      };
    case 'requirements.txt':
      return {
        content: buildRequirementsTxt(),
        contentType: 'text/plain; charset=utf-8',
        downloadName: 'requirements.txt',
      };
    default:
      return null;
  }
}
