/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Standalone COMEX Gold (GC) Options, Basis Conversion, Gamma x OI, GVZ & Skew View
 */

import React from 'react';
import { GoldOptionsPanel } from '../trading/GoldOptionsPanel.tsx';
import {
  useTradingViewQuotes,
  lookupTradingViewQuote,
} from '../../utils/tradingViewSync.ts';
import { useNewsGuard } from '../../utils/newsGuard.ts';

export const GoldOptionsView: React.FC = () => {
  const liveTvQuotes = useTradingViewQuotes(1000, 'XAU/USD');
  const goldQuote = lookupTradingViewQuote(liveTvQuotes, 'XAU/USD');
  const liveSpotPrice = goldQuote?.price && goldQuote.price > 500 ? goldQuote.price : 0;
  const newsGuard = useNewsGuard('XAU/USD', 30);

  return (
    <div className="w-full space-y-4 pb-10">
      <GoldOptionsPanel
        liveSpotPrice={liveSpotPrice}
        isNewsHazard={newsGuard.isHazardWindow && newsGuard.severity === 'HIGH_PAUSE'}
        newsTitle={newsGuard.activeHazard?.title}
      />
    </div>
  );
};
