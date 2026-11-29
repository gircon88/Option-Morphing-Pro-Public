import React, { useEffect, useMemo, useState } from 'react';
import Select from '../ui/Select';
import NumberInput from '../NumberInput';
import { OptionType, PricingModel } from '../../types';
import { calculateOption, findImpliedVolatility, optionPrice } from '../../services/pricingModels';
import { calculateAdvancedGreeks } from '../../domain/advancedGreeks';
import { daysToExpiration } from '../../domain/dates';
import { contractIv, expectedMove, mid, probAbove, yearsFor } from '../../domain/volAnalytics';
import ToolShell from './ToolShell';
import { useMarketWorkspace } from './useMarketWorkspace';
import { Chip, Field, INPUT, LABEL, Panel, Stat, fmt, signed, useRememberedExpiration } from './toolUi';
import { usePersistentState } from '../usePersistentState';
import { L } from '../../i18n';

type Source = 'board' | 'manual';
const SPOT_STEPS = [-10, -7.5, -5, -2.5, 0, 2.5, 5, 7.5, 10];
const TIME_STEPS = [0, 0.25, 0.5, 0.75, 1];

const ADV_LABELS: Record<string, string> = {
  vanna: L('Vanna · Δ per vol pt', 'Vanna · Δ на 1 п. IV'), vomma: L('Vomma · vega per vol pt', 'Vomma · vega на 1 п. IV'), charm: L('Charm · Δ per day', 'Charm · Δ в день'), speed: L('Speed · Γ per $1', 'Speed · Γ на $1'),
  zomma: L('Zomma · Γ per vol pt', 'Zomma · Γ на 1 п. IV'), color: L('Color · Γ per day', 'Color · Γ в день'), dvegaDtime: L('Veta · vega per day', 'Veta · vega в день'), ultima: 'Ultima',
};

const AdvancedCalculator: React.FC = () => {
  const workspace = useMarketWorkspace();
  useRememberedExpiration('calculator', workspace);
  // Every input survives switching tabs and restarts.
  const [c, setC] = usePersistentState('calculator', {
    source: 'board' as Source, type: OptionType.CALL as OptionType.CALL | OptionType.PUT, model: PricingModel.BLACK_SCHOLES,
    spot: 100, strike: 100, dte: 30, rate: 4.5, dividend: 0, iv: 25, bid: 0, ask: 0, showAdvanced: false,
  });
  const field = <K extends keyof typeof c>(key: K) => (value: (typeof c)[K]) => setC(prev => ({ ...prev, [key]: value }));
  const { source, type, model, spot, strike, dte, rate, dividend, iv, bid, ask, showAdvanced } = c;
  const setSource = field('source'); const setType = field('type'); const setModel = field('model');
  const setSpot = field('spot'); const setStrike = field('strike'); const setDte = field('dte');
  const setRate = field('rate'); const setDividend = field('dividend'); const setIv = field('iv');
  const setBid = field('bid'); const setAsk = field('ask');
  const setShowAdvanced = (f: (v: boolean) => boolean) => setC(prev => ({ ...prev, showAdvanced: f(prev.showAdvanced) }));

  // From the board: the workspace's spot, the picked expiration's days and the contract's quote and IV.
  const strikes = useMemo(() => {
    const list = workspace.chain ? (type === OptionType.CALL ? workspace.chain.calls : workspace.chain.puts) : [];
    return list.map(c => c.strike).sort((a, b) => a - b);
  }, [workspace.chain, type]);
  const liveSpot = workspace.quote?.spot ?? null;
  useEffect(() => {
    if (source !== 'board' || liveSpot === null || !strikes.length) return;
    setSpot(liveSpot);
    setDte(daysToExpiration(workspace.expiration));
    if (!strikes.includes(strike)) setStrike(strikes.reduce((b, k) => (Math.abs(k - liveSpot) < Math.abs(b - liveSpot) ? k : b), strikes[0]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, liveSpot, strikes, workspace.expiration]);
  useEffect(() => {
    if (source !== 'board' || !workspace.chain) return;
    const contract = (type === OptionType.CALL ? workspace.chain.calls : workspace.chain.puts).find(c => c.strike === strike);
    if (!contract) return;
    setBid(contract.bid || 0);
    setAsk(contract.ask || 0);
    const contractVol = contractIv(contract, type, spot, yearsFor(daysToExpiration(workspace.expiration)), rate / 100, dividend / 100);
    if (contractVol) setIv(Math.round(contractVol * 100) / 100);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, workspace.chain, type, strike]);

  const T = yearsFor(dte);
  const r = rate / 100;
  const q = dividend / 100;
  const result = useMemo(() => {
    const base = calculateOption(model, type, spot, strike, T, r, iv / 100, q);
    const advanced = calculateAdvancedGreeks(model, type, spot, strike, T, r, iv / 100, q);
    const solve = (price: number) => (price > 0 ? findImpliedVolatility(model, type, spot, strike, T, r, price, q) : null);
    const m = bid > 0 && ask > 0 ? (bid + ask) / 2 : 0;
    return { ...base, advanced, ivBid: solve(bid), ivMid: solve(m), ivAsk: solve(ask), mid: m };
  }, [model, type, spot, strike, T, r, iv, q, bid, ask]);

  const pAbove = probAbove(spot, strike, T, r, iv, q);
  const pItm = type === OptionType.CALL ? pAbove : 1 - pAbove;
  const otm = type === OptionType.CALL ? spot < strike : spot > strike;
  const pTouch = otm ? Math.min(1, 2 * pItm) : 1;
  const paid = result.mid > 0 ? result.mid : result.price;
  const breakEven = type === OptionType.CALL ? strike + paid : strike - paid;
  const pBreakEven = breakEven > 0 ? (type === OptionType.CALL ? probAbove(spot, breakEven, T, r, iv, q) : 1 - probAbove(spot, breakEven, T, r, iv, q)) : 0;
  const move = expectedMove(spot, iv, dte);
  const edge = result.mid > 0 ? result.price - result.mid : null;
  const spreadPct = result.mid > 0 ? ((ask - bid) / result.mid) * 100 : null;

  const grid = useMemo(() => SPOT_STEPS.map(step => {
    const s = spot * (1 + step / 100);
    return { step, s, values: TIME_STEPS.map(f => {
      const left = dte * (1 - f);
      return left <= 0 ? Math.max(0, type === OptionType.CALL ? s - strike : strike - s) : optionPrice(model, type, s, strike, yearsFor(left), r, iv / 100, q);
    }) };
  }), [spot, dte, type, strike, model, r, iv, q]);
  const ivRow = [-10, -5, 0, 5, 10].map(shift => ({ shift, value: optionPrice(model, type, spot, strike, T, r, Math.max(0.01, iv + shift) / 100, q) }));

  const numberField = (label: string, value: number, set: (v: number) => void, opts: { decimals?: number; min?: number; disabled?: boolean } = {}) => (
    <Field label={label}><NumberInput value={value} decimals={opts.decimals ?? 2} min={opts.min} onValueChange={set} disabled={opts.disabled} className={`${INPUT} disabled:opacity-60`} /></Field>
  );
  const fromBoard = source === 'board';

  return (
    <ToolShell title={L('Option Calculator', 'Опционный калькулятор')} subtitle={L('Price, implied vol, probabilities and what-if table', 'Цена, подразумеваемая волатильность, вероятности и таблица «что если»')} symbol={workspace.symbol} onSymbolCommit={workspace.setSymbol} onRefresh={workspace.refresh} loading={workspace.loading}>
      <div className="grid gap-3 xl:grid-cols-[300px_1fr]">
        <Panel title={L('Contract', 'Контракт')} right={<div className="flex gap-1"><Chip on={fromBoard} onClick={() => setSource('board')}>{L('Board', 'Доска')}</Chip><Chip on={!fromBoard} onClick={() => setSource('manual')}>{L('Manual', 'Вручную')}</Chip></div>}>
          <div className="mb-2 grid grid-cols-2 gap-1">
            {([OptionType.CALL, OptionType.PUT] as const).map(value => (
              <button key={value} onClick={() => setType(value)} className={`rounded-md py-1 text-[10px] font-black ${type === value ? (value === OptionType.CALL ? 'bg-emerald-500 text-slate-950' : 'bg-rose-500 text-slate-950') : 'bg-slate-950 text-slate-500'}`}>{value}</button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {fromBoard ? (
              <>
                <Field label={L('Expiration', 'Экспирация')} className="col-span-2"><Select value={workspace.expiration} onChange={v => void workspace.changeExpiration(v)} options={workspace.expirations.map(e => ({ value: e, label: e, hint: `${daysToExpiration(e)}d` }))} placeholder="—" hintPlacement="right" /></Field>
                <Field label={L('Strike', 'Страйк')}><Select value={String(strike)} onChange={v => setStrike(Number(v))} options={strikes.map(k => ({ value: String(k), label: String(k) }))} placeholder="—" size="compact" /></Field>
                {numberField(L('Spot', 'Цена'), spot, setSpot, { disabled: true })}
              </>
            ) : (
              <>
                {numberField(L('Spot', 'Цена'), spot, setSpot, { min: 0.01 })}
                {numberField(L('Strike', 'Страйк'), strike, setStrike, { min: 0.01 })}
                {numberField('DTE', dte, v => setDte(Math.max(0, Math.round(v))), { decimals: 0, min: 0 })}
              </>
            )}
            {numberField('IV %', iv, setIv, { min: 0.1 })}
            {numberField('Bid', bid, setBid, { min: 0 })}
            {numberField('Ask', ask, setAsk, { min: 0 })}
            {numberField(L('Rate %', 'Ставка %'), rate, setRate, { min: 0 })}
            {numberField(L('Dividend %', 'Дивиденд %'), dividend, setDividend, { min: 0 })}
            <Field label={L('Model', 'Модель')} className="col-span-2"><Select value={model} onChange={setModel} options={Object.values(PricingModel).map(value => ({ value, label: value }))} /></Field>
          </div>
          {fromBoard && <div className="mt-2 text-[9px] text-slate-600">{dte} DTE · {L('IV, bid and ask from the board; edit IV for a what-if.', 'IV, bid и ask с доски; измените IV для сценария «что если».')}</div>}
        </Panel>

        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <Stat label={L('Theoretical', 'Теоретическая')} value={fmt(result.price, 2)} tone="green" note={`× 100 = ${fmt(result.price * 100, 0)}`} />
            <Stat label={L('Market mid', 'Рыночный mid')} value={fmt(result.mid || null, 2)} note={spreadPct !== null ? L(`spread ${fmt(spreadPct, 1, '%')}`, `спред ${fmt(spreadPct, 1, '%')}`) : L('no bid/ask', 'нет bid/ask')} tone={spreadPct !== null && spreadPct > 10 ? 'red' : 'default'} />
            <Stat label="Theo − mid" value={signed(edge, 2)} tone={edge === null ? 'muted' : edge > 0 ? 'green' : 'red'} note={edge === null ? undefined : edge > 0 ? L('cheap vs model', 'дешевле модели') : L('rich vs model', 'дороже модели')} />
            <Stat label="IV bid / mid / ask" value={`${fmt(result.ivBid, 1)} / ${fmt(result.ivMid, 1)} / ${fmt(result.ivAsk, 1)}`} note={L('implied from the quotes, %', 'из котировок, %')} />
            <Stat label="Delta" value={fmt(result.greeks.delta, 3)} note={L(`× 100 = ${fmt(result.greeks.delta * 100, 1)} sh`, `× 100 = ${fmt(result.greeks.delta * 100, 1)} акц.`)} />
            <Stat label="Gamma" value={fmt(result.greeks.gamma, 4)} />
            <Stat label={L('Theta / day', 'Theta / день')} value={fmt(result.greeks.theta, 3)} tone="red" note={`× 100 = ${fmt(result.greeks.theta * 100, 1)}`} />
            <Stat label={L('Vega / vol pt', 'Vega / 1 п. IV')} value={fmt(result.greeks.vega, 3)} note={`× 100 = ${fmt(result.greeks.vega * 100, 1)}`} />
            <Stat label="Rho / 1%" value={fmt(result.greeks.rho, 3)} />
          </div>

          <div className="flex flex-wrap gap-2">
            <Stat label={L('P(ITM) at exp', 'P(ITM) на эксп.')} value={fmt(pItm * 100, 1, '%')} title={L('Risk-neutral, lognormal at this IV', 'Риск-нейтральная, логнормальная при этой IV')} />
            <Stat label={L('P(touch)', 'P(касания)')} value={fmt(pTouch * 100, 1, '%')} title={L('≈ 2 × P(ITM) for an out-of-the-money strike: chance the price reaches the strike before expiration', '≈ 2 × P(ITM) для страйка вне денег: вероятность, что цена дойдёт до страйка до экспирации')} />
            <Stat label={L('Break-even (long)', 'Безубыток (покупка)')} value={fmt(breakEven, 2)} note={L(`at ${fmt(paid, 2)} paid · P ${fmt(pBreakEven * 100, 1, '%')}`, `при оплате ${fmt(paid, 2)} · P ${fmt(pBreakEven * 100, 1, '%')}`)} />
            <Stat label={L('Expected move', 'Ожидаемый ход')} value={`±${fmt(move, 2)}`} note={`${fmt(spot - move, 2)} – ${fmt(spot + move, 2)} · 1σ`} />
          </div>

          <Panel title={L('What-if: option price by spot and time (long 1)', 'Что если: цена опциона по цене актива и времени (покупка 1)')} right={<span className="text-[8px] text-slate-600">{L('green / red: above / below today’s theoretical', 'зелёный / красный: выше / ниже сегодняшней теоретической')}</span>}>
            <div className="overflow-x-auto">
              <table className="w-full text-right font-mono text-[11px] tabular-nums">
                <thead className={LABEL}><tr><th className="px-2 py-1 text-left">{L('Spot', 'Цена')}</th>{TIME_STEPS.map(f => <th key={f} className="px-2">{f === 0 ? L('Today', 'Сегодня') : f === 1 ? L('Expiry', 'Экспирация') : `${Math.round(dte * (1 - f))} DTE`}</th>)}</tr></thead>
                <tbody>
                  {grid.map(row => (
                    <tr key={row.step} className={`border-b border-slate-800/40 ${row.step === 0 ? 'bg-amber-500/10' : ''}`}>
                      <td className="px-2 py-0.5 text-left text-slate-300">{fmt(row.s, 2)} <span className="text-slate-600">{signed(row.step, 1, '%')}</span></td>
                      {row.values.map((v, i) => (
                        <td key={i} className={`px-2 ${v > result.price + 0.005 ? 'text-emerald-400' : v < result.price - 0.005 ? 'text-rose-400' : 'text-slate-300'}`}>{fmt(v, 2)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[11px]">
              <span className={LABEL}>{L('IV shift', 'Сдвиг IV')}</span>
              {ivRow.map(cell => <span key={cell.shift} className={cell.shift === 0 ? 'text-amber-400' : 'text-slate-300'}>{signed(cell.shift, 0)}: {fmt(cell.value, 2)}</span>)}
            </div>
          </Panel>

          <Panel title={L('Higher-order greeks', 'Греки высших порядков')} right={<Chip on={showAdvanced} onClick={() => setShowAdvanced(s => !s)}>{showAdvanced ? L('Hide', 'Скрыть') : L('Show', 'Показать')}</Chip>}>
            {showAdvanced ? (
              <div className="flex flex-wrap gap-2">
                {Object.entries(ADV_LABELS).map(([key, label]) => (
                  <Stat key={key} label={label} value={fmt((result.advanced as unknown as Record<string, number>)[key], 5)} />
                ))}
              </div>
            ) : <div className="text-[9px] text-slate-600">Vanna, vomma, charm, speed, zomma, color, veta, ultima.</div>}
          </Panel>
        </div>
      </div>
    </ToolShell>
  );
};

export default AdvancedCalculator;
