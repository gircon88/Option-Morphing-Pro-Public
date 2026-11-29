import React, { useMemo } from 'react';
import OptionChain from '../OptionChain';
import { OptionLeg, OptionType, PricingModel } from '../../types';
import ToolShell from './ToolShell';
import { loadPortfolio, savePortfolio } from './storage';
import { useMarketWorkspace } from './useMarketWorkspace';
import { L } from '../../i18n';

const StandaloneOptionBoard: React.FC = () => {
  const market = useMarketWorkspace();
  const pricingModel = loadPortfolio(market.symbol)?.pricingModel || PricingModel.BLACK_SCHOLES;
  const addLeg = (type: OptionType, strike: number, side: 'BUY' | 'SELL', expiration: string, price: number) => {
    // Stamp the leg with the committed chain's own, validated ticker, and only
    // while that board matches the current symbol/source/expiration. A chain
    // that a symbol or expiration change has left behind returns null, so no leg
    // is struck from a mismatched board — and never a stale ticker.
    const chainSymbol = market.legSymbolFor(expiration);
    if (!chainSymbol) return;
    const existing = loadPortfolio(chainSymbol);
    const leg: OptionLeg = {
      id: crypto.randomUUID(), symbol: chainSymbol, type, strike, expiration, side,
      quantity: 1, price, iv: market.quote?.iv || 25, isLocked: true, isActive: true
    };
    savePortfolio({
      symbol: chainSymbol,
      legs: [...(existing?.legs || []), leg],
      pricingModel: existing?.pricingModel || PricingModel.BLACK_SCHOLES,
      priceSlices: existing?.priceSlices || [],
      analysis: existing?.analysis
    });
  };
  const spot = market.quote?.spot || 0;
  const averageIv = useMemo(() => {
    const values = [...(market.chain?.calls || []), ...(market.chain?.puts || [])].map(item => item.iv).filter(value => value > 0);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : market.quote?.iv || 25;
  }, [market.chain, market.quote?.iv]);

  return (
    <ToolShell title={L('Option Board', 'Доска опционов')} subtitle={L(`${market.chain?.source || 'Market router'} · click bid/ask to add a leg`, `${market.chain?.source || 'Источник'} · нажмите bid/ask, чтобы добавить ногу`)} symbol={market.symbol} onSymbolCommit={market.setSymbol} onRefresh={market.refresh} loading={market.loading}>
      {market.error && <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-400">{market.error}</div>}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/30 p-4">
        <OptionChain
          spot={spot} iv={averageIv} rate={4} dividend={0} onAddLeg={addLeg}
          availableExpirations={market.expirations} selectedExpiration={market.expiration}
          onExpirationChange={value => void market.changeExpiration(value)} pricingModel={pricingModel}
          realChainData={market.chain} isLoading={market.loading} chainIsCurrent={market.chainIsCurrent}
        />
      </div>
    </ToolShell>
  );
};

export default StandaloneOptionBoard;
