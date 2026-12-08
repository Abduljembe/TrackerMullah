import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  MAX_RISK_REWARD,
  computeCurrencyStrengthFromQuotes,
  computeTimeframeSignalLevels,
  evaluateDirectionalConfluence,
  findBestPairSignal,
  sanitizeRiskRewardString,
  clearSignalStabilityCache,
  type SignalCandleInput,
} from '../src/utils/signalEngine.ts';
import { calculateKenyaPaye } from '../src/utils/kenyaTaxCalculator.ts';
import { parseMpesaSms } from '../src/utils/mpesaParser.ts';
import {
  isOriginAllowed,
  verifyFirebaseJwtWithCerts,
  timingSafeSecretMatch,
} from '../server/middleware/security.ts';
import { SignalOutcomeGrader } from '../server/services/signalOutcomeGrader.ts';
import {
  resolveDerivSpec,
  computeServerOhlcTechnicals,
  buildDerivQuoteFromCandlesAndTick,
  mapTimeframeToDerivGranularity,
  type ServerOhlcBar,
} from '../server/services/derivFeedService.ts';

function buildTrendingCandles(direction: 'up' | 'down', startPrice = 1.1, count = 60): SignalCandleInput[] {
  const candles: SignalCandleInput[] = [];
  let price = startPrice;
  const step = direction === 'up' ? 0.0008 : -0.0008;
  for (let i = 0; i < count; i++) {
    const open = price;
    const close = open + step;
    const high = Math.max(open, close) + 0.0003;
    const low = Math.min(open, close) - 0.0003;
    candles.push({
      timeLabel: `2026-10-01T${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}:00Z`,
      open,
      high,
      low,
      close,
      volume: 1500 + i * 25,
    });
    price = close;
  }
  return candles;
}

function signTestJwt(
  payload: Record<string, unknown>,
  privateKeyPem: string,
  kid = 'test-kid-1'
): string {
  const header = { alg: 'RS256', typ: 'JWT', kid };
  const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const encodedHeader = b64(header);
  const encodedPayload = b64(payload);
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${encodedHeader}.${encodedPayload}`);
  signer.end();
  const sig = signer.sign(privateKeyPem).toString('base64url');
  return `${encodedHeader}.${encodedPayload}.${sig}`;
}

test('signalEngine always produces valid directional BUY/SELL signals with capped R:R', () => {
  clearSignalStabilityCache();
  const bullCandles = buildTrendingCandles('up', 1.1, 60);
  const lastClose = bullCandles[bullCandles.length - 1].close;

  const result = computeTimeframeSignalLevels({
    symbol: 'EUR/USD',
    spotPrice: lastClose,
    timeframe: '15m',
    candles: bullCandles,
    market: 'FOREX',
  });

  assert.ok(['BUY', 'SELL'].includes(result.direction));
  assert.ok(['STRONG BUY', 'BUY', 'SELL', 'STRONG SELL'].includes(result.action));
  assert.notEqual(result.action, 'NEUTRAL');
  assert.ok(['A+', 'A', 'B', 'C'].includes(result.signalGrade));
  assert.ok(result.riskRewardRatio <= MAX_RISK_REWARD);
  assert.ok(result.sl > 0 && result.tp1 > 0 && result.tp2 > 0);
  if (result.direction === 'BUY') {
    assert.ok(result.sl < result.entryPrice);
    assert.ok(result.tp1 > result.entryPrice);
    assert.ok(result.tp2 >= result.tp1);
  } else {
    assert.ok(result.sl > result.entryPrice);
    assert.ok(result.tp1 < result.entryPrice);
    assert.ok(result.tp2 <= result.tp1);
  }
});

test('signalEngine flags news blackout with Grade C while keeping actionable levels', () => {
  clearSignalStabilityCache();
  const candles = buildTrendingCandles('down', 3620, 60);
  const lastClose = candles[candles.length - 1].close;

  const result = computeTimeframeSignalLevels({
    symbol: 'XAUUSD',
    spotPrice: lastClose,
    timeframe: '1H',
    candles,
    market: 'METALS',
    newsHazard: {
      isHazardWindow: true,
      severity: 'HIGH_PAUSE',
      title: 'US Non-Farm Payrolls',
      currency: 'USD',
      minutesToNext: 8,
    },
  });

  assert.equal(result.newsBlocked, true);
  assert.equal(result.isTradeable, false);
  assert.equal(result.signalGrade, 'C');
  assert.ok(result.action.includes('SELL') || result.action.includes('BUY'));
  assert.ok(result.sl > 0 && result.tp1 > 0);
});

test('signalEngine directional confluence and R:R sanitizer clamp extreme values', () => {
  const capped = sanitizeRiskRewardString('1:28.5');
  assert.equal(capped, `1:${MAX_RISK_REWARD.toFixed(1)}`);

  const bullCandles = buildTrendingCandles('up', 1.3, 60);
  const confluence = evaluateDirectionalConfluence(
    undefined,
    bullCandles[bullCandles.length - 1].close,
    '1H',
    undefined,
    bullCandles,
    'GBPUSD',
    'FOREX'
  );
  assert.ok(confluence.confidenceScore >= 50 && confluence.confidenceScore <= 99);
  assert.equal(confluence.direction, 'BUY');
});

test('calculateKenyaPaye computes statutory NSSF, SHIF, Housing Levy, and progressive PAYE accurately', () => {
  const zero = calculateKenyaPaye(0);
  assert.equal(zero.netSalary, 0);
  assert.equal(zero.netPaye, 0);

  const lowIncome = calculateKenyaPaye(20000);
  assert.equal(lowIncome.netPaye, 0); // Below KES 24,000 personal relief threshold
  assert.equal(lowIncome.totalNssf, 1200);
  assert.equal(lowIncome.housingLevy, 300);
  assert.equal(lowIncome.shif, 550);

  const midIncome = calculateKenyaPaye(100000);
  assert.equal(midIncome.nssfTier1, 420);
  assert.equal(midIncome.nssfTier2, 1740);
  assert.equal(midIncome.totalNssf, 2160);
  assert.equal(midIncome.housingLevy, 1500);
  assert.equal(midIncome.shif, 2750);
  assert.equal(midIncome.taxablePay, 97840);
  assert.ok(midIncome.netPaye > 20000 && midIncome.netPaye < 25000);
  assert.equal(
    midIncome.netSalary,
    100000 - (midIncome.netPaye + midIncome.totalNssf + midIncome.housingLevy + midIncome.shif)
  );

  const topBracket = calculateKenyaPaye(1000000);
  assert.ok(topBracket.effectiveTaxRatePercent > 30);
});

test('parseMpesaSms parses M-Pesa inflows, paybill, till, withdrawals, and invalid text', () => {
  const received = parseMpesaSms(
    'QBK82X91P Confirmed. You have received Ksh15,000.00 from JOHN DOE 254712345678 on 12/10/26 at 10:30 AM. New M-PESA balance is Ksh25,400.00.'
  );
  assert.ok(received);
  assert.equal(received.refCode, 'QBK82X91P');
  assert.equal(received.type, 'received');
  assert.equal(received.amount, 15000);
  assert.equal(received.balance, 25400);
  assert.equal(received.date, '2026-10-12');

  const paybill = parseMpesaSms(
    'TK74H9Q87Z Confirmed. Ksh2,350.00 paid to KPLC PREPAID for account 1425364758 on 14/10/26 at 6:15 PM. New M-PESA balance is Ksh4,120.00. Transaction cost, Ksh23.00.'
  );
  assert.ok(paybill);
  assert.equal(paybill.type, 'paid');
  assert.equal(paybill.channel, 'Paybill');
  assert.equal(paybill.accountNumber, '1425364758');
  assert.equal(paybill.suggestedCategory, 'Utilities & Bills');
  assert.equal(paybill.fee, 23);

  const till = parseMpesaSms(
    'UB29M1P09K Confirmed. Ksh1,840.00 paid to NAIVAS SUPERMARKET on 15/10/26 at 4:05 PM. New M-PESA balance is Ksh2,280.00.'
  );
  assert.ok(till);
  assert.equal(till.channel, 'Till / Buy Goods');
  assert.equal(till.suggestedCategory, 'Food & Groceries');

  const withdraw = parseMpesaSms(
    'WDA1234567 Confirmed. on 15/10/26 at 5:00 PM Withdraw Ksh2,000.00 from WESTLANDS AGENT on 15/10/26.'
  );
  assert.ok(withdraw);
  assert.equal(withdraw.type, 'withdraw');
  assert.equal(withdraw.fee, 31);

  assert.equal(parseMpesaSms('Hello world, not a receipt'), null);
  assert.equal(parseMpesaSms(''), null);
});

test('security middleware enforces CORS allowlist, RSA JWT verification, and timing-safe secret match', () => {
  // CORS Origin allowlist checks
  assert.equal(isOriginAllowed('http://localhost:3000'), true);
  assert.equal(isOriginAllowed('https://ais-dev-wb5sbhc2gwqccxc75smfwf-957546840207.europe-west2.run.app'), true);
  assert.equal(isOriginAllowed('https://ais-pre-demo123.us-central1.run.app'), true);
  assert.equal(isOriginAllowed('https://my-app-preview.vercel.app'), true);
  assert.equal(isOriginAllowed('https://evil-attacker.example.com', 'mullahtracker.app'), false);
  assert.equal(isOriginAllowed('javascript:alert(1)'), false);

  // Firebase JWT RS256 signature + claim validation
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const certs = { 'test-kid-1': publicKey };
  const projectId = 'gen-lang-client-0161221010';
  const now = 1_800_000_000;

  const validToken = signTestJwt(
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'user-uid-123',
      email: 'trader@example.com',
      iat: now - 60,
      exp: now + 3600,
    },
    privateKey
  );
  const verified = verifyFirebaseJwtWithCerts(validToken, certs, projectId, now);
  assert.deepEqual(verified, { uid: 'user-uid-123', email: 'trader@example.com' });

  // Expired token rejected
  const expiredToken = signTestJwt(
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'user-uid-123',
      iat: now - 7200,
      exp: now - 10,
    },
    privateKey
  );
  assert.equal(verifyFirebaseJwtWithCerts(expiredToken, certs, projectId, now), null);

  // Wrong audience rejected
  const wrongAudToken = signTestJwt(
    {
      aud: 'different-project',
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'user-uid-123',
      iat: now - 60,
      exp: now + 3600,
    },
    privateKey
  );
  assert.equal(verifyFirebaseJwtWithCerts(wrongAudToken, certs, projectId, now), null);

  // Tampered payload rejected
  const parts = validToken.split('.');
  const tamperedPayload = Buffer.from(
    JSON.stringify({
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'admin-override',
      iat: now - 60,
      exp: now + 3600,
    })
  ).toString('base64url');
  assert.equal(
    verifyFirebaseJwtWithCerts(`${parts[0]}.${tamperedPayload}.${parts[2]}`, certs, projectId, now),
    null
  );

  // Timing-safe EA bridge secret check
  assert.equal(timingSafeSecretMatch('super-secret-token', 'super-secret-token'), true);
  assert.equal(timingSafeSecretMatch('super-secret-token', 'wrong-secret-token'), false);
  assert.equal(timingSafeSecretMatch('', 'super-secret-token'), false);
});

test('installAuthenticatedFetch safely handles read-only/getter-only Window.fetch without throwing', async () => {
  const prevWindow = (globalThis as { window?: unknown }).window;
  const fakeWindow: Record<string, unknown> = {
    location: { origin: 'https://example.com' },
  };
  Object.defineProperty(fakeWindow, 'fetch', {
    get() {
      return async () => new Response('ok');
    },
    configurable: false,
  });
  (globalThis as { window?: unknown }).window = fakeWindow;

  try {
    const { installAuthenticatedFetch } = await import('../src/utils/apiClient.ts');
    assert.doesNotThrow(() => {
      installAuthenticatedFetch();
    });
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

test('computeCurrencyStrengthFromQuotes measures cross-pair currency strength divergence accurately', () => {
  const quotes = {
    EURUSD: { price: 1.095, changePercent: 0.55, recommendAll: 0.65, rsi: 64 },
    EURJPY: { price: 164.2, changePercent: 0.72, recommendAll: 0.75, rsi: 68 },
    GBPUSD: { price: 1.281, changePercent: 0.35, recommendAll: 0.45, rsi: 59 },
    USDJPY: { price: 150.1, changePercent: 0.15, recommendAll: 0.1, rsi: 51 },
    USDCHF: { price: 0.875, changePercent: -0.45, recommendAll: -0.55, rsi: 37 },
    AUDJPY: { price: 98.4, changePercent: 0.25, recommendAll: 0.3, rsi: 55 },
  };
  const strengths = computeCurrencyStrengthFromQuotes(quotes, '1H');
  assert.ok(strengths.EUR > 0.5, `Expected EUR positive strength, got ${strengths.EUR}`);
  assert.ok(strengths.CHF > 0.2, `Expected CHF positive strength, got ${strengths.CHF}`);
  assert.ok(strengths.EUR > strengths.JPY, 'Expected EUR to outperform JPY');
});

test('computeTimeframeSignalLevels generates distinct pair-specific profiles and setup labels across asset classes', () => {
  clearSignalStabilityCache();
  const goldCandles = buildTrendingCandles('up', 3600, 60);
  const jpyCandles = buildTrendingCandles('up', 158.0, 60);
  const eurCandles = buildTrendingCandles('up', 1.09, 60);

  const macroContext = {
    dxyChangePercent: -0.42,
    dxyRecAll: -0.5,
    us10yChangePercent: -0.65,
    us10yRecAll: -0.4,
    currencyStrengths: { EUR: 1.4, USD: -0.9, JPY: -1.3 },
  };

  const goldSig = computeTimeframeSignalLevels({
    symbol: 'XAUUSD',
    spotPrice: goldCandles[goldCandles.length - 1].close,
    timeframe: '1H',
    candles: goldCandles,
    market: 'METALS',
    macroContext,
    disableStability: true,
  });

  const jpySig = computeTimeframeSignalLevels({
    symbol: 'USDJPY',
    spotPrice: jpyCandles[jpyCandles.length - 1].close,
    timeframe: '1H',
    candles: jpyCandles,
    market: 'FOREX',
    macroContext,
    disableStability: true,
  });

  const eurSig = computeTimeframeSignalLevels({
    symbol: 'EURUSD',
    spotPrice: eurCandles[eurCandles.length - 1].close,
    timeframe: '1H',
    candles: eurCandles,
    market: 'FOREX',
    macroContext,
    disableStability: true,
  });

  assert.notEqual(goldSig.setupLabel, jpySig.setupLabel);
  assert.notEqual(eurSig.setupLabel, goldSig.setupLabel);
  assert.notEqual(goldSig.pairProfileLabel, jpySig.pairProfileLabel);
  assert.ok(eurSig.currencyEdgeNote && eurSig.currencyEdgeNote.includes('EUR'));
});

test('findBestPairSignal picks the highest-probability aligned timeframe over choppy or conflicted timeframes', () => {
  clearSignalStabilityCache();
  const mockQuote = {
    price: 1.095,
    changePercent: 0.42,
    recommendAll: 0.58,
    recommendMa: 0.65,
    recommendOther: 0.45,
    adx: 31,
    rsi: 62,
    macd: 0.0012,
    macdSignal: 0.0005,
    ema20: 1.092,
    ema50: 1.089,
    ema200: 1.082,
    timeframeSignals: {
      '15': {
        recommendAll: 0.04,
        recommendMa: 0.05,
        recommendOther: 0.02,
        rsi: 50.5,
        adx: 11.2, // Low-ADX chop on 15m
        ema20: 1.0949,
        ema50: 1.0950,
      },
      '60': {
        recommendAll: 0.72,
        recommendMa: 0.85,
        recommendOther: 0.55,
        rsi: 63.4,
        adx: 33.8, // Strong clean trend on 1H
        ema20: 1.0925,
        ema50: 1.0890,
        macd: 0.0014,
        macdSignal: 0.0006,
      },
      '240': {
        recommendAll: 0.64,
        recommendMa: 0.78,
        recommendOther: 0.48,
        rsi: 61.2,
        adx: 29.4,
        ema20: 1.0905,
        ema50: 1.0865,
      },
    },
  };

  const result = findBestPairSignal({
    symbol: 'EURUSD',
    spotPrice: 1.095,
    quote: mockQuote,
    market: 'FOREX',
    macroContext: {
      dxyChangePercent: -0.38,
      dxyRecAll: -0.45,
      currencyStrengths: { EUR: 1.3, USD: -0.8 },
    },
  });

  assert.equal(result.bestTimeframe, '1H');
  assert.equal(result.bestSignal.isTradeable, true);
  assert.ok(['A+', 'A'].includes(result.bestSignal.signalGrade));
  const m15Row = result.timeframeComparison.find((row) => row.timeframe === '15m');
  const h1Row = result.timeframeComparison.find((row) => row.timeframe === '1H');
  assert.ok(h1Row && m15Row && h1Row.rankScore > m15Row.rankScore);
});

test('SignalOutcomeGrader ignores fallback quotes, protects TP1 with breakeven, and aggregates leaderboard metrics', () => {
  const grader = new SignalOutcomeGrader(null);
  const t0 = 1_800_000_000_000;

  // Register a BUY setup and verify geometry validation rejects bad inputs
  assert.equal(
    grader.registerSignal({
      symbol: 'EUR/USD',
      market: 'FOREX',
      timeframe: '1H',
      source: 'RADAR',
      direction: 'BUY',
      action: 'BUY',
      entryPrice: 1.1,
      sl: 1.11, // Invalid SL above entry for BUY
      tp1: 1.12,
      tp2: 1.13,
      riskReward: '1:3.0',
      confidenceScore: 84,
      nowMs: t0,
    }),
    null
  );

  const goldSig = grader.registerSignal({
    symbol: 'XAU/USD',
    market: 'METALS',
    timeframe: '1H',
    source: 'RADAR',
    direction: 'BUY',
    action: 'STRONG BUY',
    signalGrade: 'A+',
    entryPrice: 3600,
    sl: 3580,
    tp1: 3624,
    tp2: 3650,
    riskReward: '1:2.5',
    confidenceScore: 89,
    nowMs: t0,
  });
  assert.ok(goldSig);

  const eurusdSig = grader.registerSignal({
    symbol: 'EUR/USD',
    market: 'FOREX',
    timeframe: '15m',
    source: 'RADAR',
    direction: 'SELL',
    action: 'SELL',
    signalGrade: 'A',
    entryPrice: 1.1,
    sl: 1.105,
    tp1: 1.094,
    tp2: 1.088,
    riskReward: '1:2.4',
    confidenceScore: 82,
    nowMs: t0,
  });
  assert.ok(eurusdSig);

  // Fallback quotes MUST NOT resolve TP/SL outcomes
  const fallbackPass = grader.gradeAgainstQuotes(
    {
      XAUUSD: { price: 3660, isFallback: true },
      EURUSD: { price: 1.11, isFallback: true },
    },
    { nowMs: t0 + 60_000 }
  );
  assert.equal(fallbackPass.gradedCount, 0);

  // Live ticks: XAUUSD hits TP1, EURUSD stops out
  const livePass1 = grader.gradeAgainstQuotes(
    {
      XAUUSD: { price: 3625, isFallback: false },
      EURUSD: { price: 1.106, isFallback: false },
    },
    { nowMs: t0 + 120_000 }
  );
  assert.equal(livePass1.gradedCount, 2);
  const afterPass1 = grader.getRecords();
  assert.equal(afterPass1.find((r) => r.symbol === 'XAU/USD')?.status, 'TP1_HIT');
  assert.equal(afterPass1.find((r) => r.symbol === 'EUR/USD')?.status, 'STOPPED_OUT');

  // Pullback to entry on XAUUSD after TP1_HIT triggers auto-breakeven partial win instead of -1R loss
  grader.gradeAgainstQuotes(
    {
      XAUUSD: { price: 3599, isFallback: false },
    },
    { nowMs: t0 + 180_000 }
  );
  const afterBe = grader.getRecords().find((r) => r.symbol === 'XAU/USD');
  assert.equal(afterBe?.status, 'TP1_HIT');
  assert.ok((afterBe?.realizedR || 0) > 0);

  const board = grader.getLeaderboard();
  assert.equal(board.summary.wins, 1);
  assert.equal(board.summary.losses, 1);
  assert.equal(board.summary.winRate, 50);
  assert.ok(board.summary.profitFactor > 0);
  assert.equal(board.byPair.length, 2);
});

test('computeTimeframeSignalLevels downgrades fallback quotes without real OHLCV to Grade C EARLY_BIAS', () => {
  clearSignalStabilityCache();
  const res = computeTimeframeSignalLevels({
    symbol: 'EURUSD',
    spotPrice: 1.096,
    timeframe: '1H',
    quote: {
      price: 1.096,
      changePercent: 0.65,
      recommendAll: 0.85,
      recommendMa: 0.9,
      recommendOther: 0.75,
      adx: 34,
      rsi: 64,
      isFallback: true,
    },
    market: 'FOREX',
    disableStability: true,
  });

  assert.equal(res.feedStatus, 'FALLBACK');
  assert.equal(res.isTradeable, false);
  assert.equal(res.signalGrade, 'C');
  assert.equal(res.signalTier, 'EARLY_BIAS');
  assert.ok(res.feedWarning && res.feedWarning.toLowerCase().includes('fallback'));
});

test('missing quote without OHLCV marks feedStatus FALLBACK, avoids fake 1/5 HTF confluence, and unlocks immediately on live quote', () => {
  clearSignalStabilityCache();
  const t0 = 1_800_000_000_000;
  const key = 'NZDUSD:1H:active';

  // Frame 1: Unhydrated initial render before live quotes arrive
  const unhydrated = computeTimeframeSignalLevels({
    symbol: 'NZDUSD',
    spotPrice: 0.5529,
    timeframe: '1H',
    quote: undefined,
    candles: undefined,
    market: 'FOREX',
    stabilityKey: key,
    nowMs: t0,
  });

  assert.equal(unhydrated.feedStatus, 'FALLBACK');
  assert.equal(unhydrated.isTradeable, false);
  assert.equal(unhydrated.signalGrade, 'C');
  assert.equal(unhydrated.confluenceCount, 0);

  // Frame 2: Live TradingView SELL quote arrives 100ms later — must immediately override the placeholder BUY lock
  const hydrated = computeTimeframeSignalLevels({
    symbol: 'NZDUSD',
    spotPrice: 0.53973,
    timeframe: '1H',
    quote: {
      price: 0.53973,
      changePercent: -0.45,
      recommendAll: -0.49,
      recommendMa: -0.62,
      recommendOther: -0.35,
      adx: 44,
      rsi: 32,
      ema20: 0.542,
      ema50: 0.546,
      isFallback: false,
      timeframeSignals: {
        '60': { recommendAll: -0.49, recommendMa: -0.62, recommendOther: -0.35, adx: 44, rsi: 32 },
        '240': { recommendAll: -0.58, recommendMa: -0.7, recommendOther: -0.42, adx: 39, rsi: 36 },
        '1D': { recommendAll: -0.61, recommendMa: -0.75, recommendOther: -0.45, adx: 41, rsi: 38 },
      },
    },
    market: 'FOREX',
    stabilityKey: key,
    nowMs: t0 + 100,
  });

  assert.equal(hydrated.feedStatus, 'LIVE');
  assert.equal(hydrated.direction, 'SELL');
  assert.ok(hydrated.action.includes('SELL'));
  assert.equal(hydrated.isTradeable, true);
  assert.ok(hydrated.confluenceCount >= 3);
});

test('computeTimeframeSignalLevels automatically uses live quote bid/ask spread over static estimates', () => {
  clearSignalStabilityCache();
  const wideSpreadQuote = {
    price: 1.095,
    bid: 1.0942,
    ask: 1.0968, // 26 pips wide live spread — far above 25% of a 5m TP1 target!
    changePercent: 0.45,
    recommendAll: 0.65,
    recommendMa: 0.72,
    recommendOther: 0.55,
    adx: 32,
    rsi: 62,
    ema20: 1.0935,
    ema50: 1.0915,
    isFallback: false,
    timeframeSignals: {
      '5': { recommendAll: 0.65, recommendMa: 0.72, recommendOther: 0.55, adx: 32, rsi: 62 },
      '15': { recommendAll: 0.6, recommendMa: 0.68, recommendOther: 0.5, adx: 30, rsi: 60 },
      '60': { recommendAll: 0.58, recommendMa: 0.65, recommendOther: 0.48, adx: 29, rsi: 59 },
    },
  };

  const blockedByLiveSpread = computeTimeframeSignalLevels({
    symbol: 'EURUSD',
    spotPrice: 1.095,
    timeframe: '5m',
    quote: wideSpreadQuote,
    pipSpreadStr: '0.6 pips', // Static estimate would look tight, but live bid/ask must block it
    market: 'FOREX',
    disableStability: true,
  });

  assert.equal(blockedByLiveSpread.isTradeable, false);
  assert.equal(blockedByLiveSpread.signalGrade, 'C');
  assert.ok(blockedByLiveSpread.spreadGuardNote?.includes('Live Spread Caution'));
});

test('findBestPairSignal verifies candidates with real OHLCV structure, Order Flow zones, and live bid/ask spreads', () => {
  clearSignalStabilityCache();
  const bullBars = buildTrendingCandles('up', 1.09, 60);
  const lastClose = bullBars[bullBars.length - 1].close;
  const best = findBestPairSignal({
    symbol: 'EURUSD',
    spotPrice: lastClose,
    quote: {
      price: lastClose,
      bid: lastClose - 0.00004,
      ask: lastClose + 0.00004,
      changePercent: 0.5,
      recommendAll: 0.68,
      recommendMa: 0.75,
      recommendOther: 0.55,
      adx: 33,
      rsi: 63,
      isFallback: false,
    },
    market: 'FOREX',
    htfCandles: {
      '15m': bullBars,
      '1H': bullBars,
      '4H': bullBars,
    },
    resolveOrderFlowZones: () => ({
      orderBlocks: [
        {
          type: 'BEARISH',
          kind: 'OB',
          priceLow: lastClose + 0.0042,
          priceHigh: lastClose + 0.0055,
          midpoint: lastClose + 0.0048,
        },
      ],
      liquidityPools: [{ type: 'BSL', price: lastClose + 0.006 }],
    }),
    candidateTimeframes: ['1H', '15m'],
  });

  assert.equal(best.bestSignal.feedStatus, 'OHLCV');
  assert.equal(best.bestSignal.isTradeable, true);
  assert.ok(best.bestSignal.spreadGuardNote?.includes('Live Spread'));
});

test('derivFeedService resolves Deriv aliases, computes OHLC technicals, and builds non-fallback multi-TF quotes', () => {
  assert.equal(resolveDerivSpec('VOL75')?.derivApiSymbol, 'R_75');
  assert.equal(resolveDerivSpec('BOOM300')?.derivApiSymbol, 'BOOM300N');
  assert.equal(resolveDerivSpec('STEPINDEX')?.derivApiSymbol, 'stpRNG');
  assert.equal(mapTimeframeToDerivGranularity('15m'), 900);
  assert.equal(mapTimeframeToDerivGranularity('1H'), 3600);
  assert.equal(mapTimeframeToDerivGranularity('4H'), 14400);

  const rawTrend = buildTrendingCandles('up', 428000, 60);
  const derivBars: ServerOhlcBar[] = rawTrend.map((bar, idx) => ({
    time: 1_800_000_000 + idx * 900,
    timeLabel: bar.timeLabel || '12:00',
    fullDate: bar.timeLabel || '2026-10-01 12:00',
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close * (1 + idx * 0.0005),
  }));

  const tech = computeServerOhlcTechnicals(derivBars);
  assert.ok(tech);
  assert.ok(tech.rsi > 55);
  assert.ok(tech.atr > 0);
  assert.ok(tech.recommendAll > 0);

  const builtQuote = buildDerivQuoteFromCandlesAndTick({
    symbol: 'R_75',
    m15Candles: derivBars,
    h1Candles: derivBars,
    tickPrice: derivBars[derivBars.length - 1].close,
    bid: derivBars[derivBars.length - 1].close - 12,
    ask: derivBars[derivBars.length - 1].close + 12,
  });

  assert.ok(builtQuote);
  assert.equal(builtQuote.isFallback, false);
  assert.ok(builtQuote.timeframeSignals?.['15']);
  assert.ok(builtQuote.timeframeSignals?.['60']);
  assert.ok(builtQuote.timeframeSignals?.['240']);

  clearSignalStabilityCache();
  const signal = computeTimeframeSignalLevels({
    symbol: 'R_75',
    spotPrice: builtQuote.price,
    timeframe: '15m',
    quote: builtQuote,
    candles: derivBars.map((b) => ({ ...b, volume: 0 })),
    htfCandles: {
      '15m': derivBars.map((b) => ({ ...b, volume: 0 })),
      '1H': derivBars.map((b) => ({ ...b, volume: 0 })),
    },
    bid: builtQuote.bid,
    ask: builtQuote.ask,
    market: 'SYNTHETICS',
    disableStability: true,
  });

  assert.equal(signal.feedStatus, 'OHLCV');
  assert.equal(signal.direction, 'BUY');
  assert.ok(signal.sl < signal.entryPrice);
});



