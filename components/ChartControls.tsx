import React from 'react';
import { ChevronDown } from 'lucide-react';
import { ChartCurve, PricingModel } from '../types';
import { useDropdown } from './useDropdown';
import { GREEK_CURVES } from './RiskChart';
import Select from './ui/Select';
import Checkbox from './ui/Checkbox';
import { MENU_PANEL, TRIGGER, menuItem } from './ui/menu';
import { L } from '../i18n';

const LABEL = 'text-[9px] font-black text-slate-500 uppercase tracking-widest';

const Field: React.FC<{ label: string; minWidth: number; children: React.ReactNode }> = ({ label, minWidth, children }) => (
  <div className="flex flex-col gap-2" style={{ minWidth }}>
    <label className={LABEL}>{label}</label>
    {children}
  </div>
);

/** Prob range: shade ±1σ / 2σ / 3σ around the current price on the P/L chart. */
export const ProbRangeSelect: React.FC<{ value: 0 | 1 | 2 | 3; onChange: (value: 0 | 1 | 2 | 3) => void }> = ({ value, onChange }) => (
  <Field label={L('Prob range', 'Вероятность')} minWidth={110}>
    <Select
      value={String(value) as '0' | '1' | '2' | '3'}
      onChange={next => onChange(Number(next) as 0 | 1 | 2 | 3)}
      title={L('Shade the price range the scenario IV gives for the Days-to-Expiration horizon', 'Закрасить диапазон цены, который даёт сценарная IV к выбранному горизонту')}
      minMenuWidth={140}
      hintPlacement="right"
      options={[
        { value: '0', label: L('Off', 'Выкл') },
        // normal-case: the menus' uppercase styling would turn σ into Σ
        { value: '1', label: <span className="normal-case">1σ</span>, hint: '≈ 68.3%' },
        { value: '2', label: <span className="normal-case">2σ</span>, hint: '≈ 95.4%' },
        { value: '3', label: <span className="normal-case">3σ</span>, hint: '≈ 99.7%' }
      ]}
    />
  </Field>
);

const CURVES: Array<[ChartCurve, string, string]> = [
  ['pnl', 'P/L', '#10b981'],
  ...(Object.entries(GREEK_CURVES) as Array<[Exclude<ChartCurve, 'pnl'>, { color: string; label: string }]>)
    .map(([key, spec]) => [key, spec.label, spec.color] as [ChartCurve, string, string])
];

const CURVE_SYMBOLS: Partial<Record<ChartCurve, string>> = { pnl: 'P/L', delta: 'Δ', gamma: 'Γ', theta: 'Θ', vega: 'V' };

/** Curves on the chart: P/L and the position greeks, any combination, each on its own axis. */
export const CurveSelect: React.FC<{ value: ChartCurve[]; onChange: (value: ChartCurve[]) => void }> = ({ value, onChange }) => {
  const menu = useDropdown();
  const toggle = (curve: ChartCurve) => {
    const next = value.includes(curve) ? value.filter(c => c !== curve) : [...value, curve];
    // Keep at least one curve, in a stable order.
    if (next.length) onChange(CURVES.map(([key]) => key).filter(key => next.includes(key)));
  };
  // The field shows the curves short: P/L + Δ + Θ; the list keeps the full names.
  const summary = CURVES.filter(([key]) => value.includes(key)).map(([key, label]) => CURVE_SYMBOLS[key] ?? label).join(' + ');
  return (
    <Field label={L('Curves', 'Кривые')} minWidth={150}>
      <div className="relative" ref={menu.ref}>
        <button type="button" className={`${TRIGGER} ${menu.open ? 'border-amber-500/60' : ''}`} onClick={menu.toggle} title={L('Choose the curves to draw; each greek gets its own axis on the right', 'Выберите кривые на графике; у каждого грека своя ось справа')}>
          <span className="truncate">{summary}</span>
          <ChevronDown className={`h-3 w-3 shrink-0 text-slate-500 transition-transform ${menu.open ? 'rotate-180' : ''}`} />
        </button>
        {menu.open && (
          <div className={`${MENU_PANEL} absolute left-0 top-full z-[80] mt-1 w-full min-w-[150px]`}>
            {CURVES.map(([key, label, color]) => (
              <div key={key} onClick={() => toggle(key)} className={`${menuItem(false)} cursor-pointer !justify-start`}>
                <Checkbox checked={value.includes(key)} onChange={() => toggle(key)} className="!mx-0" />
                <span className="h-0.5 w-3 shrink-0 rounded" style={{ background: color }} />
                <span className="flex-1 text-left">{label}</span>
                <span className="font-mono text-slate-500 normal-case">{CURVE_SYMBOLS[key] !== label ? CURVE_SYMBOLS[key] : ''}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Field>
  );
};

/**
 * Expiration the chart is built for: the position's own dates, nearest first.
 * The Exp P&L curve, the Days-to-Expiration slider and the prob range follow it.
 */
export const ExpirationSelect: React.FC<{
  options: Array<{ label: string; dte: number }>;
  value: string;
  onChange: (label: string) => void;
}> = ({ options, value, onChange }) => (
  <Field label={L('Expiration', 'Экспирация')} minWidth={130}>
    <Select
      value={options.some(o => o.label === value) ? value : options[0]?.label ?? ''}
      onChange={onChange}
      disabled={options.length === 0}
      title={L('Build the P/L curves and the Days-to-Expiration slider for this expiration of the position', 'Строить кривые P/L и ползунок дней для этой экспирации позиции')}
      options={options.map(option => ({
        value: option.label,
        label: <>{option.label} <span className="font-mono text-slate-500">({Math.max(0, option.dte)})</span></>
      }))}
    />
  </Field>
);

const MODELS: Array<[PricingModel, string, string]> = [
  [PricingModel.BLACK_SCHOLES, 'Black-Scholes', L('European · index options (SPX, NDX)', 'Европейский · индексные опционы (SPX, NDX)')],
  [PricingModel.BINOMIAL, 'Binomial', L('American · most accurate · slower', 'Американский · самый точный · медленнее')],
  [PricingModel.BJERKSUND_STENSLAND, 'Bjerksund-St.', L('American · fast · slight lower bound', 'Американский · быстрый · чуть занижает')],
  [PricingModel.WHALEY, 'Whaley', L('American · fast', 'Американский · быстрый')]
];

/**
 * Pricing model of the workspace: the chart, the slices and the portfolio's
 * Theo and greeks. Saved with the ticker's portfolio. See OPTION-MATH.md.
 */
export const ModelSelect: React.FC<{ value: PricingModel; onChange: (model: PricingModel) => void }> = ({ value, onChange }) => (
  <Field label={L('Model', 'Модель')} minWidth={130}>
    <Select
      value={value}
      onChange={onChange}
      minMenuWidth={230}
      title={MODELS.find(([key]) => key === value)?.[2]}
      options={MODELS.map(([key, label, hint]) => ({ value: key, label, hint }))}
    />
  </Field>
);
