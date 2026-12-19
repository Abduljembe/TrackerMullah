/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Interactive Manual: How to Read COMEX GC Options, Net GEX & Spot Gold Reversals
 */

import React, { useState } from 'react';
import {
  BookOpen,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  CheckCircle2,
  Target,
  Layers,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { GoldOptionsAnalysis } from '../../utils/goldOptionsEngine.ts';

interface GoldOptionsManualModalProps {
  analysis: GoldOptionsAnalysis;
  isNewsHazard: boolean;
  onClose: () => void;
}

type ManualTab = 'reversals' | 'routine' | 'matrix' | 'watchouts' | 'glossary';

export const GoldOptionsManualModal: React.FC<GoldOptionsManualModalProps> = ({
  analysis,
  isNewsHazard,
  onClose,
}) => {
  const [tab, setTab] = useState<ManualTab>('reversals');

  const spot = analysis.xauSpotPrice;
  const callWall = analysis.structure.callWallSpot;
  const putWall = analysis.structure.putWallSpot;
  const flip = analysis.structure.zeroGammaFlipSpot;
  const maxPain = analysis.structure.maxPainSpot;
  const emUpper = analysis.structure.em1dUpperSpot;
  const emLower = analysis.structure.em1dLowerSpot;
  const top1 = analysis.topLevels[0];

  const distLabel = (lvl: number | null) => {
    if (lvl === null) return '—';
    const d = lvl - spot;
    return `${d >= 0 ? '+' : '-'}$${Math.abs(d).toFixed(2)} from spot`;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gc-options-manual-title"
    >
      <div className="bg-[#081224] border border-cyan-500/40 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-cyan-500/20 bg-[#050d1b]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-400/40 flex items-center justify-center text-cyan-300">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <h3
                id="gc-options-manual-title"
                className="text-sm sm:text-base font-black tracking-[0.08em] text-white uppercase"
              >
                GC Options &amp; GEX Manual — How to Spot Reversals
              </h3>
              <p className="text-[11px] text-slate-400">
                Plain-English guide using your live XAU/USD numbers ({spot.toFixed(2)} · Basis{' '}
                {analysis.basis >= 0 ? `+${analysis.basis.toFixed(2)}` : analysis.basis.toFixed(2)})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close manual"
            className="w-8 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="flex flex-wrap gap-1.5 px-5 py-2.5 border-b border-cyan-500/15 bg-[#040a16]">
          {[
            { id: 'reversals' as const, label: 'Where Reversals Happen' },
            { id: 'routine' as const, label: '5-Step Daily Routine' },
            { id: 'matrix' as const, label: 'Reversal vs Breakout' },
            { id: 'watchouts' as const, label: 'Things to Watch' },
            { id: 'glossary' as const, label: 'Terms Explained' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold tracking-wide transition-colors cursor-pointer ${
                tab === t.id
                  ? 'bg-cyan-400 text-[#020a18]'
                  : 'bg-[#071830] hover:bg-[#0d274d] text-slate-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Scrollable Content */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs text-slate-300 leading-relaxed">
          {isNewsHazard && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/40 text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <div>
                <strong className="text-rose-100">Active US Data Release Window:</strong> Skip reversal fading until the release settles, then hit <strong>Refresh</strong> and recheck Gamma &amp; IV before marking new levels.
              </div>
            </div>
          )}

          {tab === 'reversals' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[#041124] border border-cyan-500/25 space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5" /> Core Rule: Never Blindly Limit at a Line
                </div>
                <p>
                  These levels are <strong>reaction zones</strong> (XAU/USD prices after subtracting basis), not guaranteed tops or bottoms. Wait for price to <strong>reach the zone</strong>, then look for a real chart trigger (rejection wick, sweep-and-reclaim, M5/M15 structure break, or momentum divergence) before entering.
                </p>
              </div>

              {/* Live Reversal Zones */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl bg-rose-500/5 border border-rose-400/35 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-rose-300 font-bold uppercase text-[10px]">
                    <TrendingDown className="w-3.5 h-3.5" /> Bearish Reversal Zone (Sell Fade)
                  </div>
                  <div className="text-lg font-mono font-black text-white">
                    {callWall !== null ? `$${callWall.toFixed(2)}` : '—'}
                  </div>
                  <div className="text-[10px] font-mono text-rose-300">
                    Call Wall · {distLabel(callWall)}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Highest Call Gamma × OI. When price rallies here <strong>with HIGH GVZ (≥70th %ile)</strong> or <strong>Positive Net GEX</strong>, upside often stalls and rejects lower.
                  </p>
                  {emUpper !== null && (
                    <div className="pt-1 border-t border-rose-400/20 text-[10px] font-mono text-sky-300">
                      Stretch ceiling (1D EM+): ${emUpper.toFixed(2)}
                    </div>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-emerald-500/5 border border-emerald-400/35 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-emerald-300 font-bold uppercase text-[10px]">
                    <TrendingUp className="w-3.5 h-3.5" /> Bullish Reversal Zone (Buy Bounce)
                  </div>
                  <div className="text-lg font-mono font-black text-white">
                    {putWall !== null ? `$${putWall.toFixed(2)}` : '—'}
                  </div>
                  <div className="text-[10px] font-mono text-emerald-300">
                    Put Wall · {distLabel(putWall)}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Highest Put Gamma × OI. When price drops here <strong>with HIGH GVZ</strong> or <strong>Positive Net GEX</strong>, selling pressure often exhausts and bounces higher.
                  </p>
                  {emLower !== null && (
                    <div className="pt-1 border-t border-emerald-400/20 text-[10px] font-mono text-sky-300">
                      Stretch floor (1D EM−): ${emLower.toFixed(2)}
                    </div>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-purple-500/5 border border-purple-400/35 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-purple-300 font-bold uppercase text-[10px]">
                    <Layers className="w-3.5 h-3.5" /> Regime Pivot (Pin vs Trend)
                  </div>
                  <div className="text-lg font-mono font-black text-white">
                    {flip !== null ? `$${flip.toFixed(2)}` : 'No Flip'}
                  </div>
                  <div className="text-[10px] font-mono text-purple-300">
                    Zero-Gamma Flip · {distLabel(flip)}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    <strong>Above Flip:</strong> calmer mean-reverting swings (fade walls). <strong>Below Flip:</strong> faster, wider moves (breakouts follow through harder—tighten stops).
                  </p>
                  {maxPain !== null && (
                    <div className="pt-1 border-t border-purple-400/20 text-[10px] font-mono text-amber-300">
                      Expiry magnet (Max Pain): ${maxPain.toFixed(2)}
                    </div>
                  )}
                </div>
              </div>

              {/* Entry Trigger Checklist */}
              <div className="p-4 rounded-xl bg-[#041124] border border-amber-500/30 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                  4-Point Reversal Confirmation Checklist (Check on Your XAU/USD Chart)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  {[
                    `1. Price touches within ±$2–$4 of Call Wall, Put Wall, or #1 Gamma×OI (${top1 ? `$${top1.spotStrike.toFixed(1)}` : 'wait for data'}).`,
                    '2. Regime allows fading: GVZ is HIGH (≥70th %ile) OR Net Dealer GEX is positive ("Pin / Mean-revert").',
                    '3. Chart rejection appears: long wick sweep, engulfing candle, or M5/M15 break of structure back inside the range.',
                    '4. Skew & news check: No CPI/NFP/FOMC window active, and 25Δ skew is flattening or turning with your fade.',
                  ].map((item, idx) => (
                    <div key={idx} className="flex items-start gap-2 p-2 rounded-lg bg-[#071830]">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-slate-400 pt-1">
                  <strong>Invalidation rule:</strong> If a strong 15-minute candle <em>closes cleanly beyond</em> the wall with expanding volume and negative Net GEX, <strong>do not keep fading it</strong>—the reversal thesis failed and it may be a breakout.
                </p>
              </div>
            </div>
          )}

          {tab === 'routine' && (
            <div className="space-y-2.5">
              {[
                {
                  step: 'Step 1',
                  title: 'Check Today’s GCG27 − XAU/USD Discrepancy',
                  body: `The desk auto-fetches GCG27 (Feb 2027) and XAU/USD at the same instant (currently ${analysis.basis >= 0 ? `+${analysis.basis.toFixed(2)}` : analysis.basis.toFixed(2)}). Always convert every futures strike with: Spot Level = GCG27 Level − Discrepancy (e.g., 3,715 − 25 = 3,690). If today’s discrepancy jumps ≥$5 from recent days, double-check the contract month matches Barchart.`,
                },
                {
                  step: 'Step 2',
                  title: 'Check the Volatility Regime (GVZ)',
                  body: 'Look at Card 2 (IV / GVZ). Bottom 30% (LOW) means options are cheap → favor BREAKOUTS through key levels. Top 30% (HIGH) means options are expensive → favor REVERSALS/fades back toward the range.',
                },
                {
                  step: 'Step 3',
                  title: 'Read 25Δ Skew & Day-Over-Day Flip',
                  body: 'Card 4 compares Call (+0.25Δ) IV minus Put (−0.25Δ) IV. Positive (+0.40% or higher) favors buyers; Negative (−0.40% or lower) favors sellers. Compare the small number in parentheses against yesterday—a sharp flip often warns of a swing turn.',
                },
                {
                  step: 'Step 4',
                  title: 'Mark Top 3 Gamma×OI + Walls on MT5 / TradingView',
                  body: 'Hit Copy Levels or Pine v5 to plot your Top 3 adjusted levels, Call Wall, Put Wall, Gamma Flip, and 1D Expected Move (±1D EM). Toggle Alert ON if you want an audio chime when live XAU/USD comes within ±$2 of a top level.',
                },
                {
                  step: 'Step 5',
                  title: 'Click "Save Today" & Track What Actually Works',
                  body: 'Saving once per session builds your cloud-synced history for ATM Gamma, ATM Vega (speaker’s rule), Basis drift, and Skew. Starting on day 2, the Outcome Scorecard automatically grades every Reversal, Breakout, and Vega Rule call against next session’s real gold move.',
                },
              ].map((s) => (
                <div key={s.step} className="p-3.5 rounded-xl bg-[#041124] border border-cyan-500/20 flex gap-3">
                  <span className="px-2 py-0.5 h-fit rounded bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 font-mono font-bold text-[10px] shrink-0">
                    {s.step}
                  </span>
                  <div>
                    <div className="font-bold text-white text-xs">{s.title}</div>
                    <p className="text-[11px] text-slate-400 mt-0.5">{s.body}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'matrix' && (
            <div className="space-y-3">
              <div className="overflow-x-auto rounded-xl border border-cyan-500/25">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-[#041124] text-cyan-300 font-mono uppercase text-[10px]">
                    <tr>
                      <th className="py-2.5 px-3">Scenario</th>
                      <th className="py-2.5 px-3">GVZ (%ile)</th>
                      <th className="py-2.5 px-3">Net GEX</th>
                      <th className="py-2.5 px-3">Location</th>
                      <th className="py-2.5 px-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-cyan-500/15 bg-[#061224]">
                    <tr>
                      <td className="py-2.5 px-3 font-bold text-amber-300">REVERSAL (Sell)</td>
                      <td className="py-2.5 px-3">HIGH (≥70%)</td>
                      <td className="py-2.5 px-3 text-emerald-300">Positive / Pin</td>
                      <td className="py-2.5 px-3">At Call Wall or 1D EM+</td>
                      <td className="py-2.5 px-3">Wait for wick/BOS rejection → fade toward Max Pain / midpoint.</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-bold text-amber-300">REVERSAL (Buy)</td>
                      <td className="py-2.5 px-3">HIGH (≥70%)</td>
                      <td className="py-2.5 px-3 text-emerald-300">Positive / Pin</td>
                      <td className="py-2.5 px-3">At Put Wall or 1D EM−</td>
                      <td className="py-2.5 px-3">Wait for sweep &amp; reclaim → buy bounce toward Flip / midpoint.</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-bold text-emerald-400">BREAKOUT (Buy)</td>
                      <td className="py-2.5 px-3">LOW (≤30%)</td>
                      <td className="py-2.5 px-3 text-rose-300">Negative / Trend</td>
                      <td className="py-2.5 px-3">Breaking above Call Wall</td>
                      <td className="py-2.5 px-3">Only if 25Δ skew is positive (+0.40%+). Enter on clean close/retest.</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-bold text-emerald-400">BREAKOUT (Sell)</td>
                      <td className="py-2.5 px-3">LOW (≤30%)</td>
                      <td className="py-2.5 px-3 text-rose-300">Negative / Trend</td>
                      <td className="py-2.5 px-3">Breaking below Put Wall</td>
                      <td className="py-2.5 px-3">Only if 25Δ skew is negative (−0.40%−). Enter on clean close/retest.</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-bold text-slate-400">NO TRADE</td>
                      <td className="py-2.5 px-3">Mid (31–69%)</td>
                      <td className="py-2.5 px-3">Near 0</td>
                      <td className="py-2.5 px-3">Middle of range / News</td>
                      <td className="py-2.5 px-3">Stay patient until price reaches a marked level or news clears.</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="p-3 rounded-xl bg-[#041124] border border-cyan-500/20 flex items-start gap-2 text-[11px] text-slate-400">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  <strong className="text-slate-200">Option Selection Check (Card 5):</strong> If trading GC options directly instead of spot XAU/USD, pick calls with <strong>Delta &gt; +0.50</strong> for buys or puts with <strong>Delta &lt; −0.50</strong> for sells, and verify <strong>Theta is negative</strong> (sanity check).
                </span>
              </div>
            </div>
          )}

          {tab === 'watchouts' && (
            <div className="space-y-2.5">
              {[
                {
                  badge: 'Match',
                  title: 'Keep the Contract & Expiry Matched',
                  body: 'Never subtract a GCG27 discrepancy from front-month or GCJ27 strikes. Pick weekly options for intraday / 1–3 day trades or monthly for swing trades, and stick to that same contract on Barchart.',
                },
                {
                  badge: 'Rollover',
                  title: 'Plan for Contract Rollover (Late Jan 2027 for GCG27)',
                  body: 'As a futures contract approaches First Notice Day, its discrepancy narrows quickly and volume migrates to the next liquid month (e.g., GCJ27 Apr 2027). Watch the Roll badge at the top of the calculator and use the one-click Switch button when the rollover alert appears.',
                },
                {
                  badge: 'Daily',
                  title: 'Recalculate Every Day — Never Reuse Yesterday’s Number',
                  body: 'Discrepancy moves with interest rates, carry, and time to expiry. If the badge flags STALE or the $5+ drift warning appears, click Recalculate Now and verify your contract month before plotting levels.',
                },
                {
                  badge: 'Broker',
                  title: 'Set Your Personal Broker Offset Once',
                  body: 'Check your MT5 / TradingView XAUUSD price against OANDA:XAUUSD. If your broker sits consistently e.g. +$0.80 or −$0.50 away, enter it in Broker Offset (±$) inside the calculator so every Spot POI and Reversal Zone aligns automatically to your chart.',
                },
                {
                  badge: 'Risk',
                  title: 'Respect Breakouts & US Data Releases',
                  body: 'Do not blindly fade levels during a Breakout verdict or inside CPI, NFP, or Fed windows. Fast news shifts both implied volatility and the discrepancy within seconds—wait for the release to settle, then recalculate.',
                },
                {
                  badge: 'Zones',
                  title: 'Treat Every Level as a Zone, Not a Single Tick',
                  body: 'Use the ±$ Reaction Zone buffer and wait for chart confirmation (rejection wick, sweep-and-reclaim, or M5/M15 BOS) before entering. Click Save Today each session so your Outcome Scorecard measures real win rate instead of guessing.',
                },
              ].map((item) => (
                <div key={item.title} className="p-3.5 rounded-xl bg-[#041124] border border-amber-500/25 flex gap-3">
                  <span className="px-2 py-0.5 h-fit rounded bg-amber-500/15 border border-amber-400/35 text-amber-300 font-mono font-bold text-[10px] shrink-0 uppercase">
                    {item.badge}
                  </span>
                  <div>
                    <div className="font-bold text-white text-xs">{item.title}</div>
                    <p className="text-[11px] text-slate-400 mt-0.5">{item.body}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'glossary' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {[
                ['Basis (GC − XAU/USD)', 'Futures trade above spot gold by the cost of carry. Always subtract basis from every GC strike before plotting it on your spot XAU/USD chart.'],
                ['Gamma × OI (Top 3)', 'Strikes combining high Gamma sensitivity with heavy Open Interest. These act as magnets, walls, or launchpads.'],
                ['Net Dealer GEX ($M/1%)', 'Call GEX minus Put GEX scaled to 100 oz GC contracts. Positive = calmer pinning/reversals; Negative = faster directional moves (dealer sign is an estimate).'],
                ['Zero-Gamma Flip', 'Price where cumulative Net GEX crosses zero. Above it tends to calm swings; below it tends to amplify volatility.'],
                ['Call Wall / Put Wall', 'Single strike with the largest Call Gamma×OI (overhead ceiling) and largest Put Gamma×OI (downside floor).'],
                ['Max Pain', 'Strike where combined Call and Put holders lose the most at expiry—often acts as a slow drift magnet on quiet expiry weeks.'],
                ['1D Expected Move (±$)', 'Market-implied 1-standard-deviation daily swing from GVZ/ATM IV (or ATM straddle on Barchart pastes). Moves past EM+/EM− are stretched.'],
                ['25Δ IV Skew (RR25)', 'Interpolated Call (+0.25Δ) IV minus Put (−0.25Δ) IV. Positive favors upside demand; negative signals downside fear.'],
                ['GVZ 1Y Percentile', 'Where CBOE’s gold volatility index sits vs its past 252 trading days. ≤30% = cheap (breakouts); ≥70% = expensive (reversals).'],
                ['Black-76 Model', 'Standard institutional pricing formula for futures options (like COMEX GC) where carry is already priced into the futures price.'],
                ['Vega Rule (Test)', 'Tracked separately in your Outcome Scorecard to verify objectively whether high/low ATM Vega predicts bigger or smaller next-day moves.'],
                ['Key Caveat', 'Barchart tables are generally end-of-day. Treat levels as next-session maps, and always recheck after CPI, NFP, or FOMC releases.'],
              ].map(([term, def]) => (
                <div key={term} className="p-3 rounded-xl bg-[#041124] border border-cyan-500/20">
                  <div className="font-mono font-bold text-cyan-300 text-[11px]">{term}</div>
                  <p className="text-[11px] text-slate-400 mt-0.5">{def}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-cyan-500/15 bg-[#040a16] flex items-center justify-between text-[11px]">
          <span className="text-slate-500">
            Educational reference only — combine with risk management and verify via the Outcome Scorecard.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#020a18] font-bold cursor-pointer"
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  );
};
