import React, { useId, useMemo } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatNumber } from '../../domain/numberFormat';
import type { PreviewCurves } from '../../domain/strategyCatalog';
import { L } from '../../i18n';

/** Expiration P/L (green, like the Risk Profile's Exp P&L) and today's P/L (pink, dashed). */
export const PayoffPreview: React.FC<{
  curves: PreviewCurves;
  spot: number;
  strikes: number[];
  expirationLabel: string;
  height?: number;
}> = ({ curves, spot, strikes, expirationLabel, height = 210 }) => {
  const data = useMemo(
    () => curves.prices.map((price, i) => ({ price, expiry: curves.expiry[i], today: curves.today[i] })),
    [curves],
  );
  const gradient = useId().replace(/:/g, '');
  const max = Math.max(...curves.expiry, 0);
  const min = Math.min(...curves.expiry, 0);
  const split = max - min > 0 ? max / (max - min) : 0.5;
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset={0} stopColor="#10b981" stopOpacity={0.28} />
              <stop offset={split} stopColor="#10b981" stopOpacity={0.04} />
              <stop offset={split} stopColor="#f43f5e" stopOpacity={0.04} />
              <stop offset={1} stopColor="#f43f5e" stopOpacity={0.28} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="1 4" stroke="#1e293b" />
          <XAxis
            dataKey="price"
            type="number"
            domain={['dataMin', 'dataMax']}
            stroke="#475569"
            fontSize={11}
            tickLine={false}
            tickFormatter={v => formatNumber(v, v >= 1000 ? 0 : 1, { group: false })}
          />
          <YAxis stroke="#475569" fontSize={11} tickLine={false} axisLine={false} width={52} tickFormatter={v => formatNumber(v, 0)} />
          <Tooltip
            contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', borderRadius: 8, fontSize: 12 }}
            labelFormatter={v => L(`Price ${formatNumber(Number(v), 2)}`, `Цена ${formatNumber(Number(v), 2)}`)}
            formatter={(value: number, name: string) => [formatNumber(value, 0), name === 'expiry' ? `P/L ${expirationLabel}` : L('P/L now', 'P/L сейчас')]}
          />
          <ReferenceLine y={0} stroke="#334155" />
          {strikes.map(k => <ReferenceLine key={k} x={k} stroke="#334155" strokeDasharray="2 3" />)}
          <ReferenceLine x={spot} stroke="#f59e0b" strokeDasharray="3 3" label={{ value: formatNumber(spot, 2), position: 'top', fill: '#f59e0b', fontSize: 11 }} />
          <Area type="linear" dataKey="expiry" stroke="#10b981" strokeWidth={2} fill={`url(#${gradient})`} isAnimationActive={false} />
          <Line type="monotone" dataKey="today" stroke="#ec4899" strokeWidth={1.5} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
};

/** The list's icon: the expiration P/L shape, green above zero and red below. */
export const MiniPayoff: React.FC<{ values: number[]; width?: number; height?: number }> = ({ values, width = 54, height = 22 }) => {
  const id = useId().replace(/:/g, '');
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const y = (v: number) => 2 + ((max - v) / span) * (height - 4);
  const x = (i: number) => (i / Math.max(1, values.length - 1)) * width;
  const zero = y(0);
  const line = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `M0,${zero} L${line.replace(/ /g, ' L')} L${width},${zero} Z`;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="shrink-0">
      <clipPath id={`${id}u`}><rect x={0} y={0} width={width} height={zero} /></clipPath>
      <clipPath id={`${id}d`}><rect x={0} y={zero} width={width} height={height - zero} /></clipPath>
      <path d={area} fill="#10b981" fillOpacity={0.25} clipPath={`url(#${id}u)`} />
      <path d={area} fill="#f43f5e" fillOpacity={0.25} clipPath={`url(#${id}d)`} />
      <line x1={0} x2={width} y1={zero} y2={zero} stroke="#334155" strokeWidth={1} />
      <polyline points={line} fill="none" stroke="#10b981" strokeWidth={1.4} clipPath={`url(#${id}u)`} />
      <polyline points={line} fill="none" stroke="#f43f5e" strokeWidth={1.4} clipPath={`url(#${id}d)`} />
    </svg>
  );
};
