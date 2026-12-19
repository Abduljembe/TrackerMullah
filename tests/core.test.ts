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
import {
  DEFAULT_GOLD_STRATEGY_PARAMS,
  computeGoldIndicators,
  computeAdxSeries,
  computeHtfTrendAlignment,
  evaluateGoldEntrySignal,
  evaluateBasketClose,
  calculateOpenGoldRiskDollars,
  calculateGoldLotSize,
  evaluateGoldPositionTick,
  runGoldHistoricalBacktest,
  optimizeGoldStrategyParams,
  type GoldOhlcBar,
  type GoldPosition,
} from '../src/utils/goldScalperEngine.ts';
import {
  SAMPLE_BARCHART_GC_TABLE,
  analyzeGoldOptionsChain,
  computeBlack76Greeks,
  computeBlackScholesGreeks,
  generateGoldOptionsPineScript,
  generateGoldOptionsPythonScript,
  gradeGoldOptionsSnapshots,
  mergeBarchartGoldTables,
  parseBarchartGoldTable,
} from '../src/utils/goldOptionsEngine.ts';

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

test('goldScalperEngine detects real EMA9/21 crossovers and enforces spread, cooldown, daily cap, killzone, and news guards', () => {
  // Build downtrend bars then upside rally and stop on the exact bar where EMA9 crosses above EMA21
  const bars: GoldOhlcBar[] = [];
  let price = 3700;
  for (let i = 0; i < 30; i++) {
    const open = price;
    const close = open - 1.4;
    bars.push({ open, high: open + 0.6, low: close - 0.6, close, timeLabel: `Bar-${i}` });
    price = close;
  }
  let indicators = computeGoldIndicators(bars, DEFAULT_GOLD_STRATEGY_PARAMS, price);
  for (let i = 0; i < 12 && indicators.crossover !== 'BULLISH'; i++) {
    const open = price;
    const close = open + 3.2;
    bars.push({ open, high: close + 0.8, low: open - 0.4, close, timeLabel: `Surge-${i}` });
    price = close;
    indicators = computeGoldIndicators(bars, DEFAULT_GOLD_STRATEGY_PARAMS, price);
  }

  assert.equal(indicators.source, 'OHLCV');
  assert.equal(indicators.crossover, 'BULLISH');
  assert.ok(indicators.rsiNow >= DEFAULT_GOLD_STRATEGY_PARAMS.buyRSI);
  assert.ok(indicators.atrNow > 0);

  const baseEval = {
    indicators,
    params: DEFAULT_GOLD_STRATEGY_PARAMS,
    isMarketOpen: true,
    spreadPoints: 18,
    secondsSinceLastEntry: 30,
    openPositionsCount: 0,
    openRiskDollars: 0,
    accountEquity: 10000,
    dailyNetPnl: 0,
    utcHour: 13,
    isNewsBlocked: false,
  };

  // Fires BUY when all guards pass
  const allowed = evaluateGoldEntrySignal(baseEval);
  assert.equal(allowed.signal, 'BUY');
  assert.equal(allowed.blockedBy, null);

  // Blocked by wide spread
  assert.equal(
    evaluateGoldEntrySignal({ ...baseEval, spreadPoints: 150 }).blockedBy,
    'SPREAD_TOO_HIGH'
  );

  // Blocked by cooldown
  assert.equal(
    evaluateGoldEntrySignal({ ...baseEval, secondsSinceLastEntry: 4 }).blockedBy,
    'COOLDOWN'
  );

  // Blocked by prop-firm daily loss limit
  assert.equal(
    evaluateGoldEntrySignal({ ...baseEval, dailyNetPnl: -450 }).blockedBy,
    'DAILY_LOSS_CAP'
  );

  // Blocked by USD high-impact news guard
  assert.equal(
    evaluateGoldEntrySignal({ ...baseEval, isNewsBlocked: true, newsTitle: 'US CPI' }).blockedBy,
    'NEWS_BLACKOUT'
  );

  // Blocked outside London/NY Killzone when sessionMode === LONDON_NY_KILLZONE
  assert.equal(
    evaluateGoldEntrySignal({
      ...baseEval,
      utcHour: 2,
      params: { ...DEFAULT_GOLD_STRATEGY_PARAMS, sessionMode: 'LONDON_NY_KILLZONE' },
    }).blockedBy,
    'SESSION_FILTER'
  );
});

test('goldScalperEngine calculates risk-capped XAUUSD lot sizes and respects portfolio open-risk ceiling', () => {
  const openPos: GoldPosition = {
    ticket: 9001,
    symbol: 'XAUUSD',
    type: 'BUY',
    volume: 0.4,
    openPrice: 3650.0,
    currentPrice: 3652.0,
    sl: 3640.0, // $10 * 0.4 * 100 = $400 risk
    tp: 3670.0,
    trailingSl: 3640.0,
    profit: 80,
    openTime: '12:00:00',
  };

  const openRisk = calculateOpenGoldRiskDollars([openPos]);
  assert.equal(openRisk, 400);

  // $10,000 equity, 5% portfolio cap = $500 -> only $100 remaining cap; 1% trade risk = $100
  const sized = calculateGoldLotSize({
    equity: 10000,
    riskPercent: 1.0,
    portfolioRiskCapPercent: 5.0,
    openRiskDollars: openRisk,
    stopDistDollars: 10, // $1,000/lot -> $100 / $1,000 = 0.10 lots
  });
  assert.equal(sized.lot, 0.1);
  assert.equal(sized.remainingCapDollars, 100);

  // At or above portfolio cap -> 0 lots
  const blocked = calculateGoldLotSize({
    equity: 10000,
    riskPercent: 1.0,
    portfolioRiskCapPercent: 5.0,
    openRiskDollars: 500,
    stopDistDollars: 10,
  });
  assert.equal(blocked.lot, 0);
});

test('goldScalperEngine applies +1R Break-Even protection, ratchets Trailing SL, and closes on Trailing SL hit', () => {
  const pos: GoldPosition = {
    ticket: 9002,
    symbol: 'XAUUSD',
    type: 'BUY',
    volume: 0.2,
    openPrice: 3600.0,
    currentPrice: 3600.0,
    sl: 3594.0, // 1R = $6.00
    tp: 3630.0,
    trailingSl: 3594.0,
    profit: 0,
    openTime: '13:00:00',
  };

  // Price moves +$10 (well past +1R = +$6): Break-Even moves SL to 3600.15 and Trailing SL trails by 1.0 * ATR(4) = 4.0 -> 3606.0
  const tick1 = evaluateGoldPositionTick(
    pos,
    3610.0,
    3610.2,
    4.0,
    { useTrailingStop: true, trailingATR: 1.0, useBreakEven: true, breakEvenTriggerR: 1.0 },
    3
  );
  assert.equal(tick1.closed, undefined);
  assert.equal(tick1.updatedPosition.breakEvenMoved, true);
  assert.equal(tick1.updatedPosition.sl, 3600.15);
  assert.equal(tick1.updatedPosition.trailingSl, 3606.0);

  // Price pulls back to 3605.5 -> hits Trailing SL (3606.0) and closes profitably with TRAILING_SL exitReason
  const tick2 = evaluateGoldPositionTick(
    tick1.updatedPosition,
    3605.5,
    3605.7,
    4.0,
    { useTrailingStop: true, trailingATR: 1.0, useBreakEven: true, breakEvenTriggerR: 1.0 },
    3
  );
  assert.ok(tick2.closed);
  assert.equal(tick2.closed.exitReason, 'TRAILING_SL');
  assert.equal(tick2.closed.closePrice, 3606.0);
  assert.equal(tick2.closed.profit, 120); // $6 * 0.2 * 100 = $120
});

test('runGoldHistoricalBacktest simulates crossover trades, drawdown, and equity curve on OHLCV bars', () => {
  const bars: GoldOhlcBar[] = [];
  let price = 3650;
  // Wave 1 down, wave 2 strong up, wave 3 strong down -> multiple clean EMA9/21 crossovers
  for (let i = 0; i < 90; i++) {
    const delta = i < 28 ? -1.1 : i < 58 ? 2.4 : -2.2;
    const open = price;
    const close = open + delta;
    bars.push({
      open,
      high: Math.max(open, close) + 1.2,
      low: Math.min(open, close) - 1.2,
      close,
      timeLabel: `Bar-${i}`,
    });
    price = close;
  }

  const bt = runGoldHistoricalBacktest(bars, DEFAULT_GOLD_STRATEGY_PARAMS, 10000);
  assert.ok(bt.totalTrades >= 2);
  assert.ok(bt.equityCurve.length > 20);
  assert.ok(bt.maxDrawdownPercent >= 0);
  assert.ok(Number.isFinite(bt.profitFactor));
  assert.equal(bt.startingBalance, 10000);
  assert.ok(bt.totalCommissionDollars >= 0);
});

test('goldScalperEngine enforces Cycle Lock, Instant All-Green USD close, ADX chop filter, M5 HTF alignment, and circuit breaker', () => {
  const bullishIndicators = {
    fastEmaNow: 3655,
    fastEmaPrev: 3650,
    slowEmaNow: 3652,
    slowEmaPrev: 3651,
    rsiNow: 58,
    rsiPrev: 53,
    atrNow: 3.2,
    adxNow: 24,
    crossover: 'BULLISH' as const,
    alignment: 'BULLISH' as const,
    barsCount: 60,
    source: 'OHLCV' as const,
  };

  // 1. Cycle Lock halts new entries while a 4-trade batch is still open
  const lockedEval = evaluateGoldEntrySignal({
    indicators: bullishIndicators,
    params: { ...DEFAULT_GOLD_STRATEGY_PARAMS, cycleLockUntilFlat: true },
    isMarketOpen: true,
    spreadPoints: 20,
    secondsSinceLastEntry: 45,
    openPositionsCount: 4,
    openRiskDollars: 150,
    accountEquity: 10000,
    dailyNetPnl: 0,
    utcHour: 14,
    htfAlignment: 'BULLISH',
  });
  assert.equal(lockedEval.blockedBy, 'CYCLE_LOCKED');

  // 2. Chop Filter blocks low-ADX sideways markets
  const chopEval = evaluateGoldEntrySignal({
    indicators: { ...bullishIndicators, adxNow: 12 },
    params: { ...DEFAULT_GOLD_STRATEGY_PARAMS, minAdxTrend: 18 },
    isMarketOpen: true,
    spreadPoints: 20,
    secondsSinceLastEntry: 45,
    openPositionsCount: 0,
    openRiskDollars: 0,
    accountEquity: 10000,
    dailyNetPnl: 0,
    utcHour: 14,
    htfAlignment: 'BULLISH',
  });
  assert.equal(chopEval.blockedBy, 'CHOP_FILTER');

  // 3. M5 HTF Trend Filter blocks counter-trend BUY
  const htfBlocked = evaluateGoldEntrySignal({
    indicators: bullishIndicators,
    params: { ...DEFAULT_GOLD_STRATEGY_PARAMS, requireHtfTrend: true },
    isMarketOpen: true,
    spreadPoints: 20,
    secondsSinceLastEntry: 45,
    openPositionsCount: 0,
    openRiskDollars: 0,
    accountEquity: 10000,
    dailyNetPnl: 0,
    utcHour: 14,
    htfAlignment: 'BEARISH',
  });
  assert.equal(htfBlocked.blockedBy, 'HTF_TREND_CONFLICT');

  // 4. Consecutive-Loss Circuit Breaker blocks entries during cooldown pause
  const breakerBlocked = evaluateGoldEntrySignal({
    indicators: bullishIndicators,
    params: { ...DEFAULT_GOLD_STRATEGY_PARAMS, maxConsecutiveLosses: 3 },
    isMarketOpen: true,
    spreadPoints: 20,
    secondsSinceLastEntry: 45,
    openPositionsCount: 0,
    openRiskDollars: 0,
    accountEquity: 10000,
    dailyNetPnl: -60,
    utcHour: 14,
    htfAlignment: 'BULLISH',
    consecutiveLosses: 3,
    circuitBreakerRemainingSec: 600,
  });
  assert.equal(breakerBlocked.blockedBy, 'CIRCUIT_BREAKER');

  // 5. Instant All-Green USD close waits until ALL open trades are positive
  const basePos = (ticket: number, profit: number): GoldPosition => ({
    ticket,
    symbol: 'XAUUSD',
    type: 'BUY',
    volume: 0.05,
    openPrice: 3650,
    currentPrice: 3651,
    sl: 3645,
    tp: 3660,
    trailingSl: 3645,
    profit,
    openTime: '14:00:00',
  });

  const partialRed = evaluateBasketClose(
    [basePos(1, 4.0), basePos(2, 3.0), basePos(3, 2.0), basePos(4, -0.5)],
    10000,
    { ...DEFAULT_GOLD_STRATEGY_PARAMS, basketCloseMode: 'INSTANT_ALL_GREEN_USD', instantAllGreenMinDollars: 5.0 }
  );
  assert.equal(partialRed.shouldClose, false);
  assert.equal(partialRed.allGreen, false);

  const allGreenReady = evaluateBasketClose(
    [basePos(1, 2.2), basePos(2, 1.8), basePos(3, 1.4), basePos(4, 0.9)],
    10000,
    { ...DEFAULT_GOLD_STRATEGY_PARAMS, basketCloseMode: 'INSTANT_ALL_GREEN_USD', instantAllGreenMinDollars: 5.0 }
  );
  assert.equal(allGreenReady.shouldClose, true);
  assert.equal(allGreenReady.allGreen, true);

  // 6. Verify ADX and M5 HTF helpers produce directional readings
  const upBars: GoldOhlcBar[] = [];
  let p = 3600;
  for (let i = 0; i < 40; i++) {
    upBars.push({ open: p, high: p + 2.5, low: p - 0.5, close: p + 1.8 });
    p += 1.8;
  }
  const adx = computeAdxSeries(upBars, 14);
  assert.ok(adx[adx.length - 1] > 25);
  assert.equal(computeHtfTrendAlignment(upBars, 8, 21), 'BULLISH');

  // 7. Verify TREND_OR_CROSSOVER triggers immediately on aligned trend even without fresh crossover
  const trendOnlySnapshot = {
    ...bullishIndicators,
    crossover: 'NONE' as const,
    alignment: 'BULLISH' as const,
  };
  const immediateBuy = evaluateGoldEntrySignal({
    indicators: trendOnlySnapshot,
    params: { ...DEFAULT_GOLD_STRATEGY_PARAMS, entryMode: 'TREND_OR_CROSSOVER' },
    isMarketOpen: true,
    spreadPoints: 20,
    secondsSinceLastEntry: 45,
    openPositionsCount: 0,
    openRiskDollars: 0,
    accountEquity: 10000,
    dailyNetPnl: 0,
    utcHour: 2, // Also confirms 24/5 default works during Asian hours
    htfAlignment: 'BULLISH',
  });
  assert.equal(immediateBuy.signal, 'BUY');

  const waitCross = evaluateGoldEntrySignal({
    indicators: trendOnlySnapshot,
    params: { ...DEFAULT_GOLD_STRATEGY_PARAMS, entryMode: 'CROSSOVER_ONLY' },
    isMarketOpen: true,
    spreadPoints: 20,
    secondsSinceLastEntry: 45,
    openPositionsCount: 0,
    openRiskDollars: 0,
    accountEquity: 10000,
    dailyNetPnl: 0,
    utcHour: 2,
    htfAlignment: 'BULLISH',
  });
  assert.equal(waitCross.blockedBy, 'NO_CROSSOVER');
});

test('goldScalperEngine starts at 0.01 lot and steps +0.01 as profit grows while respecting risk caps', () => {
  // Profit = $0 -> starts at 0.01 base lot, needs $25 for next +0.01 step
  const step0 = calculateGoldLotSize({
    equity: 1000,
    riskPercent: 0.5,
    portfolioRiskCapPercent: 5,
    openRiskDollars: 0,
    stopDistDollars: 4,
    lotSizingMode: 'PROFIT_STEP_001',
    baseLotSize: 0.01,
    profitStepDollars: 25,
    realizedProfitDollars: 0,
    maxLot: 1.0,
  });
  assert.equal(step0.lot, 0.01);
  assert.equal(step0.nextStepProfitRemaining, 25);

  // Profit = $25 -> increases to 0.02 lot
  const step1 = calculateGoldLotSize({
    equity: 1025,
    riskPercent: 0.5,
    portfolioRiskCapPercent: 5,
    openRiskDollars: 0,
    stopDistDollars: 4,
    lotSizingMode: 'PROFIT_STEP_001',
    baseLotSize: 0.01,
    profitStepDollars: 25,
    realizedProfitDollars: 25,
    maxLot: 1.0,
  });
  assert.equal(step1.lot, 0.02);
  assert.equal(step1.nextStepProfitRemaining, 25);

  // Profit = $60 -> 2 completed steps => 0.03 lot, $15 away from 0.04
  const step2 = calculateGoldLotSize({
    equity: 1060,
    riskPercent: 0.5,
    portfolioRiskCapPercent: 5,
    openRiskDollars: 0,
    stopDistDollars: 4,
    lotSizingMode: 'PROFIT_STEP_001',
    baseLotSize: 0.01,
    profitStepDollars: 25,
    realizedProfitDollars: 60,
    maxLot: 1.0,
  });
  assert.equal(step2.lot, 0.03);
  assert.equal(step2.nextStepProfitRemaining, 15);

  // Respects maxLot ceiling even at high realized profits
  const cappedMax = calculateGoldLotSize({
    equity: 5000,
    riskPercent: 0.5,
    portfolioRiskCapPercent: 10,
    openRiskDollars: 0,
    stopDistDollars: 4,
    lotSizingMode: 'PROFIT_STEP_001',
    baseLotSize: 0.01,
    profitStepDollars: 25,
    realizedProfitDollars: 500,
    maxLot: 0.15,
  });
  assert.equal(cappedMax.lot, 0.15);

  // Respects portfolio remaining risk budget if nearly exhausted
  const cappedRisk = calculateGoldLotSize({
    equity: 1000,
    riskPercent: 0.5,
    portfolioRiskCapPercent: 5, // $50 max open risk
    openRiskDollars: 48,        // only $2 remaining (< $4 loss for 0.01 lot)
    stopDistDollars: 4,
    lotSizingMode: 'PROFIT_STEP_001',
    baseLotSize: 0.01,
    profitStepDollars: 25,
    realizedProfitDollars: 100,
    maxLot: 1.0,
  });
  assert.equal(cappedRisk.lot, 0);
});

test('goldScalperEngine supports lot-scaled commission-aware target, high-water basket trailing, anti-chase EMA guard, cycle escapes, and optimizer', () => {
  const mkPos = (ticket: number, volume: number, profit: number, type: 'BUY' | 'SELL' = 'BUY'): GoldPosition => ({
    ticket,
    symbol: 'XAUUSD',
    type,
    volume,
    openPrice: 3650,
    currentPrice: 3652,
    sl: 3645,
    tp: 3660,
    trailingSl: 3645,
    profit,
    openTime: '14:00:00',
  });

  // 1. Lot-scaled target + commission check: 4 x 0.10 = 0.40 lots -> $10.00 net target; $0.50 gross on 0.10 lot is -$0.10 net after $0.60 fee
  const feeCheck = evaluateBasketClose(
    [mkPos(1, 0.1, 4.0), mkPos(2, 0.1, 4.0), mkPos(3, 0.1, 4.0), mkPos(4, 0.1, 0.5)],
    10000,
    { ...DEFAULT_GOLD_STRATEGY_PARAMS, basketProfitPerLotDollars: 25, commissionPerLotDollars: 6, instantAllGreenMinDollars: 2 }
  );
  assert.equal(feeCheck.targetDollars, 10);
  assert.equal(feeCheck.estimatedCommission, 2.4);
  assert.equal(feeCheck.allGreen, false);
  assert.equal(feeCheck.shouldClose, false);

  // 2. High-water basket profit trailing: arms at $2.00 net, holds at $5.00 peak (floor $3.75), closes on pullback to $3.70 net
  const microParams = {
    ...DEFAULT_GOLD_STRATEGY_PARAMS,
    basketProfitPerLotDollars: 25,
    commissionPerLotDollars: 6,
    instantAllGreenMinDollars: 2.0,
    useBasketTrailing: true,
    basketTrailKeepPercent: 75,
  };
  // 4 x 0.01 = 0.04 lots ($0.24 total fee). Peak gross $5.24 = $5.00 net -> floor $3.75
  const surgeHold = evaluateBasketClose(
    [mkPos(1, 0.01, 1.31), mkPos(2, 0.01, 1.31), mkPos(3, 0.01, 1.31), mkPos(4, 0.01, 1.31)],
    10000,
    microParams,
    { peakNetProfit: 2.2, cycleAgeMinutes: 2, htfAlignment: 'BULLISH' }
  );
  assert.equal(surgeHold.shouldClose, false);
  assert.equal(surgeHold.trailArmed, true);
  assert.equal(surgeHold.peakNetProfit, 5);
  assert.equal(surgeHold.trailFloorDollars, 3.75);

  const pullbackLock = evaluateBasketClose(
    [mkPos(1, 0.01, 0.98), mkPos(2, 0.01, 0.98), mkPos(3, 0.01, 0.98), mkPos(4, 0.01, 0.98)], // $3.92 - $0.24 = $3.68 <= $3.75
    10000,
    microParams,
    { peakNetProfit: 5.0, cycleAgeMinutes: 3, htfAlignment: 'BULLISH' }
  );
  assert.equal(pullbackLock.shouldClose, true);
  assert.ok(pullbackLock.reason.includes('Trail Locked'));

  // 3. Stagnant-cycle time exit & M5 trend-flip escape
  const timeoutExit = evaluateBasketClose(
    [mkPos(1, 0.01, -0.5), mkPos(2, 0.01, -0.5)],
    10000,
    { ...microParams, maxCycleHoldMinutes: 20 },
    { peakNetProfit: 0, cycleAgeMinutes: 21, htfAlignment: 'BULLISH' }
  );
  assert.equal(timeoutExit.shouldClose, true);
  assert.ok(timeoutExit.reason.includes('Timeout'));

  const flipEscape = evaluateBasketClose(
    [mkPos(1, 0.01, 0.35), mkPos(2, 0.01, 0.35)], // +$0.58 net > 0 while M5 flipped BEARISH
    10000,
    { ...microParams, closeOnHtfFlip: true },
    { peakNetProfit: 0, cycleAgeMinutes: 2, htfAlignment: 'BEARISH' }
  );
  assert.equal(flipEscape.shouldClose, true);
  assert.ok(flipEscape.reason.includes('Trend-Flip'));

  // 4. Anti-Chase EMA extension guard blocks extended continuation entries
  const extendedEval = evaluateGoldEntrySignal({
    indicators: {
      fastEmaNow: 3650,
      fastEmaPrev: 3649,
      slowEmaNow: 3646,
      slowEmaPrev: 3645.5,
      rsiNow: 60,
      rsiPrev: 58,
      atrNow: 2.0,
      adxNow: 26,
      currentPrice: 3654.0, // 2.0x ATR above EMA8 (> 1.4x limit)
      crossover: 'NONE',
      alignment: 'BULLISH',
      barsCount: 60,
      source: 'OHLCV',
    },
    params: { ...DEFAULT_GOLD_STRATEGY_PARAMS, maxEmaExtensionATR: 1.4 },
    isMarketOpen: true,
    spreadPoints: 20,
    secondsSinceLastEntry: 30,
    openPositionsCount: 0,
    openRiskDollars: 0,
    accountEquity: 10000,
    dailyNetPnl: 0,
    utcHour: 14,
    htfAlignment: 'BULLISH',
  });
  assert.equal(extendedEval.blockedBy, 'EMA_EXTENDED');

  // 5. 1-Click Strategy Auto-Tuner finds valid optimized parameters across bars
  const optBars: GoldOhlcBar[] = [];
  let px = 3650;
  for (let i = 0; i < 110; i++) {
    const delta = i < 30 ? -1.0 : i < 70 ? 2.2 : -1.9;
    optBars.push({
      open: px,
      high: Math.max(px, px + delta) + 1.0,
      low: Math.min(px, px + delta) - 1.0,
      close: px + delta,
      timeLabel: `Opt-${i}`,
    });
    px += delta;
  }
  const opt = optimizeGoldStrategyParams(optBars, DEFAULT_GOLD_STRATEGY_PARAMS, 10000);
  assert.ok(opt.testedCount >= 70);
  assert.ok(Number.isFinite(opt.bestResult.profitFactor));
  assert.equal(opt.walkForwardSummary.enabled, true);
  assert.ok(opt.walkForwardSummary.inSampleBars > 0 && opt.walkForwardSummary.outOfSampleBars > 0);
  assert.ok(opt.walkForwardSummary.inSampleBars + opt.walkForwardSummary.outOfSampleBars >= optBars.length);
  assert.ok(Number.isFinite(opt.walkForwardSummary.outOfSampleProfitFactor));

  // 6. Realistic execution slippage cost lowers net profit proportionally when slippagePoints > 0
  const slipBaseParams = {
    ...DEFAULT_GOLD_STRATEGY_PARAMS,
    lotSizingMode: 'RISK_PERCENT' as const,
    riskPercent: 0.5,
    useBasketTrailing: false,
    basketProfitPerLotDollars: 0,
    instantAllGreenMinDollars: 0,
    basketProfitPercent: 0,
  };
  const zeroSlip = runGoldHistoricalBacktest(optBars, { ...slipBaseParams, slippagePoints: 0 }, 10000);
  const highSlip = runGoldHistoricalBacktest(optBars, { ...slipBaseParams, slippagePoints: 25 }, 10000);
  assert.equal(zeroSlip.totalSlippageDollars, 0);
  assert.ok(highSlip.totalTrades > 0);
  assert.ok(highSlip.totalSlippageDollars > 0);
  assert.ok(highSlip.netProfit < zeroSlip.netProfit);
});

test('goldOptionsEngine parses Barchart GC tables, subtracts basis, computes 25D skew, GVZ percentile, Gamma×OI levels, and exports scripts', () => {
  // 1. Parse sample Barchart table
  const parsed = parseBarchartGoldTable(SAMPLE_BARCHART_GC_TABLE, { gcPrice: 3675, daysToExpiry: 7 });
  assert.equal(parsed.rows.length, 20);
  assert.equal(parsed.warnings.length, 0);

  // 2. Also handle suffix strike format ("4,300.00C") without header Greeks (Black-Scholes backfill)
  const bsParsed = parseBarchartGoldTable(
    'Strike\tIV\tOpen Int\n4,300.00C\t22.5%\t1500\n4,300.00P\t21.0%\t1200',
    { gcPrice: 4300, daysToExpiry: 14 }
  );
  assert.equal(bsParsed.rows.length, 2);
  assert.ok(bsParsed.rows[0].delta > 0.4 && bsParsed.rows[0].gamma > 0);
  assert.ok(bsParsed.rows[1].delta < -0.4 && bsParsed.rows[1].theta < 0);

  // 3. Full 5-check analysis with basis = +30 (GC 3680 vs XAUUSD 3650)
  const gvzHistory = Array.from({ length: 100 }, (_, i) => ({
    date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
    value: 15 + i * 0.15, // range 15.0 to 29.85
  }));
  const analysis = analyzeGoldOptionsChain({
    source: 'BARCHART_PASTE',
    gcPrice: 3680,
    xauSpotPrice: 3650,
    rows: parsed.rows,
    gvzCurrent: 28.5, // high percentile (>80%)
    gvzYearHistory: gvzHistory,
    expiryMode: 'WEEKLY',
    expiryLabel: 'Weekly Test',
    strikeWindowDollars: 50,
    previousSnapshots: [
      {
        date: '2026-12-18',
        savedAt: '2026-12-18T12:00:00Z',
        gcPrice: 3675,
        xauSpotPrice: 3645,
        basis: 30,
        gvz: 27.1,
        gvzPercentile1Y: 82,
        atmIv: 23.0,
        atmGamma: 0.004,
        atmVega: 1.2,
        skew25Delta: 0.5,
        topLevelsSpot: [3670, 3650, 3640],
        verdict: 'NO_TRADE',
        source: 'BARCHART_PASTE',
      },
    ],
  });

  assert.equal(analysis.basis, 30);
  assert.equal(analysis.topLevels.length, 3);
  // Every top level must satisfy spotStrike = gcStrike - 30
  for (const lvl of analysis.topLevels) {
    assert.equal(lvl.spotStrike, Number((lvl.gcStrike - 30).toFixed(2)));
  }
  // Interpolated 25D Call (25.26%) minus interpolated Put (24.07%) => +1.19%
  assert.equal(analysis.checks.skew.call25Interpolated, true);
  assert.equal(analysis.checks.skew.put25Interpolated, true);
  assert.equal(analysis.checks.skew.skewValue, 1.19);
  assert.equal(analysis.checks.skew.bias, 'BULLISH');
  assert.equal(analysis.checks.skew.changeVsYesterday, 0.69);
  assert.equal(analysis.checks.iv.regime, 'HIGH');
  assert.equal(analysis.checks.theta.isSaneNegative, true);
  assert.equal(analysis.pricingModel, 'BLACK_76_FUTURES');
  assert.ok(analysis.structure.maxPainSpot !== null);
  assert.ok(analysis.structure.expectedMoveDollars !== null && analysis.structure.expectedMoveDollars > 0);
  assert.ok(analysis.checks.delta.bestCall && analysis.checks.delta.bestCall.delta > 0.5);
  assert.ok(analysis.checks.delta.bestPut && analysis.checks.delta.bestPut.delta < -0.5);

  // 4. Black-76 futures options parity sanity (ATM futures call & put deltas sum close to 0 with discount)
  const cB76 = computeBlack76Greeks({ futuresPrice: 3680, strike: 3680, timeYears: 30 / 365, ivDecimal: 0.24, type: 'CALL' });
  const pB76 = computeBlack76Greeks({ futuresPrice: 3680, strike: 3680, timeYears: 30 / 365, ivDecimal: 0.24, type: 'PUT' });
  assert.ok(cB76.delta > 0.48 && cB76.delta < 0.54);
  assert.ok(pB76.delta < -0.45 && pB76.delta > -0.51);
  assert.ok(Math.abs(cB76.gamma - pB76.gamma) < 0.00001);
  assert.ok(cB76.vega > 0 && cB76.theta < 0);

  // Legacy Black-Scholes helper still intact
  const cGreeks = computeBlackScholesGreeks({ spot: 3680, strike: 3680, timeYears: 7 / 365, ivDecimal: 0.24, type: 'CALL' });
  assert.ok(cGreeks.delta > 0.48 && cGreeks.delta < 0.56);

  // 5. Exporters produce valid Pine Script v5 & Python 3 code with REAL embedded rows (no placeholder 22.5/0.0045)
  const pine = generateGoldOptionsPineScript(analysis);
  const py = generateGoldOptionsPythonScript(analysis);
  assert.ok(pine.includes('//@version=5') && pine.includes('gcBasis     = input.float(30.00') && pine.includes('Gamma Flip'));
  assert.ok(py.includes('def main():') && py.includes('GC_PRICE = 3680.00') && py.includes('3680.00,Call,23.60,0.4300,0.004700'));
});

test('goldOptionsEngine merges dual Barchart Options + Greeks tables and grades historical outcomes', () => {
  const optRows = parseBarchartGoldTable(
    'Strike,Type,IV,Open Int,Volume\n3680,Call,23.5%,4200,880\n3680,Put,22.9%,1750,310',
    { gcPrice: 3680, daysToExpiry: 10 }
  ).rows;
  const greekRows = parseBarchartGoldTable(
    'Strike,Type,IV,Delta,Gamma,Theta,Vega\n3680,Call,23.8%,0.51,0.0044,-0.41,1.38\n3680,Put,23.2%,-0.49,0.0043,-0.39,1.35',
    { gcPrice: 3680, daysToExpiry: 10 }
  ).rows;
  const merged = mergeBarchartGoldTables(optRows, greekRows, { gcPrice: 3680, daysToExpiry: 10 });
  assert.equal(merged.length, 2);
  const call = merged.find((r) => r.type === 'CALL')!;
  assert.equal(call.openInterest, 4200);
  assert.equal(call.volume, 880);
  assert.equal(call.gamma, 0.0044);
  assert.equal(call.iv, 23.8);

  const scorecard = gradeGoldOptionsSnapshots([
    {
      date: '2026-12-16',
      savedAt: '2026-12-16T12:00:00Z',
      gcPrice: 3650,
      xauSpotPrice: 3620,
      basis: 30,
      gvz: 18,
      gvzPercentile1Y: 20,
      atmIv: 18,
      atmGamma: 0.003,
      atmVega: 1.4,
      skew25Delta: 1.1,
      topLevelsSpot: [3625],
      verdict: 'BREAKOUT',
      bias: 'BULLISH',
      vegaRegime: 'HIGH',
      source: 'BARCHART_PASTE',
    },
    {
      date: '2026-12-17',
      savedAt: '2026-12-17T12:00:00Z',
      gcPrice: 3675,
      xauSpotPrice: 3645, // +$25 bullish breakout WIN + HIGH vega WIN
      basis: 30,
      gvz: 24,
      gvzPercentile1Y: 80,
      atmIv: 24,
      atmGamma: 0.005,
      atmVega: 1.2,
      skew25Delta: -0.6,
      topLevelsSpot: [3645],
      verdict: 'REVERSAL',
      bias: 'BEARISH',
      vegaRegime: 'LOW',
      source: 'BARCHART_PASTE',
    },
    {
      date: '2026-12-18',
      savedAt: '2026-12-18T12:00:00Z',
      gcPrice: 3668,
      xauSpotPrice: 3638, // -$7 reversal WIN + LOW vega WIN
      basis: 30,
      gvz: 22,
      gvzPercentile1Y: 60,
      atmIv: 22,
      atmGamma: 0.004,
      atmVega: 1.2,
      skew25Delta: 0.1,
      topLevelsSpot: [3640],
      verdict: 'NO_TRADE',
      bias: 'NEUTRAL',
      vegaRegime: 'NORMAL',
      source: 'BARCHART_PASTE',
    },
  ]);

  assert.equal(scorecard.gradedCount, 2);
  assert.equal(scorecard.wins, 2);
  assert.equal(scorecard.winRatePct, 100);
  assert.equal(scorecard.breakoutWins, 1);
  assert.equal(scorecard.reversalWins, 1);
  assert.equal(scorecard.vegaRuleWins, 2);
  assert.equal(scorecard.vegaRuleTotal, 2);
});





