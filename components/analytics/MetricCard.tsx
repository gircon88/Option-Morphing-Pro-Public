import React from 'react';

const MetricCard: React.FC<{ label: string; value: string | number; tone?: 'amber' | 'green' | 'red' | 'blue' }> = ({ label, value, tone = 'amber' }) => {
  const colors = { amber: 'text-amber-500', green: 'text-emerald-500', red: 'text-rose-500', blue: 'text-sky-500' };
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="text-[8px] font-black uppercase tracking-widest text-slate-600">{label}</div>
      <div className={`mt-2 font-mono text-xl font-black ${colors[tone]}`}>{value}</div>
    </div>
  );
};

export default MetricCard;
