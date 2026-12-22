import test from 'node:test';
import assert from 'node:assert/strict';
import { getMt5BridgeFile } from '../server/services/mt5BridgeTemplates.ts';

test('getMt5BridgeFile returns Python bridge with env var auth and backend routes', () => {
  const file = getMt5BridgeFile('mt5_python_bridge.py', 'https://example.run.app/');
  assert.ok(file);
  assert.equal(file.downloadName, 'mt5_python_bridge.py');
  assert.match(file.content, /\/api\/mt5\/candles/);
  assert.match(file.content, /\/api\/mt5\/bridge\/heartbeat/);
  assert.match(file.content, /os\.environ\.get\("EA_BRIDGE_SECRET"/);
  assert.match(file.content, /https:\/\/example\.run\.app/);
  assert.doesNotMatch(file.content, /AIza|sk-[A-Za-z0-9]/);
});

test('getMt5BridgeFile returns upgraded MQL5 EA with candle sync, ack, PING, and sanitized options', () => {
  const file = getMt5BridgeFile('NjiaFedha_MT5_Bridge.mq5', 'https://example.run.app', {
    symbol: 'xauusdm";DROP',
    syncSeconds: 5,
    timeframe: 'M5',
    magicNumber: 778899,
  });
  assert.ok(file);
  assert.equal(file.downloadName, 'NjiaFedha_MT5_Bridge.mq5');
  assert.match(file.content, /Allow WebRequest for listed URL/);
  assert.match(file.content, /X-EA-Bridge-Secret/);
  assert.match(file.content, /\/api\/mt5\/bridge\/heartbeat/);
  assert.match(file.content, /\/api\/mt5\/candles/);
  assert.match(file.content, /\/api\/mt5\/bridge\/ack/);
  assert.match(file.content, /SetTypeFillingBySymbol/);
  assert.match(file.content, /action == "PING"/);
  assert.match(file.content, /input string SymbolOverride\s+=\s+"XAUUSDMDROP"/);
  assert.match(file.content, /input int\s+SyncSeconds\s+=\s+5/);
  assert.match(file.content, /input ulong\s+MagicNumber\s+=\s+778899/);
});

test('getMt5BridgeFile blocks unknown files and path traversal', () => {
  assert.equal(getMt5BridgeFile('../../.env', 'https://example.run.app'), null);
  assert.equal(getMt5BridgeFile('server.ts', 'https://example.run.app'), null);
});
