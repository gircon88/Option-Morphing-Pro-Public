import React, { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import {
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  ReferenceArea,
  Customized
} from 'recharts';
import { RefreshCcw, Plus, Minus } from 'lucide-react';
import { AnalysisPoint, ChartCurve } from '../types';
import { calculateProbability } from '../services/blackScholes';
import { zoomLimits, zoomWindow } from '../domain/chartZoom';
import { formatWholePrice, layoutZoneLabels, placeVerticalLabels, polylineSpans, type LabelRequest } from '../domain/chartLabels';
import { L } from '../i18n';

interface RiskChartProps {
  data: AnalysisPoint[];
  /** Current market price, or null when no current price is known. A null spot
   *  never falls back to a previous price: the marker and the zone
   *  probabilities are simply not drawn. */
  currentSpot: number | null;
  priceSlices: number[];
  onSliceChange: (idx: number, newVal: number) => void;
  iv: number;
  dte: number;
  rate: number;
  zoomDomain: [number, number];
  onZoomDomainChange: (domain: [number, number]) => void;
  onResetZoom: () => void;
  /**
   * The price window the chart would show with NO zoom applied — the scenario's
   * own width. With no current price the zoom's scale is measured against this
   * stable window instead of against whatever slice the user has zoomed into,
   * so repeated clicks step by a constant fraction instead of compounding.
   *
   * The chart never falls back to its own `zoomDomain` for this: that window is
   * the one a click is resizing, so measuring a click against it lets a run of
   * zoom-outs widen the window without limit and a run of zoom-ins walk the floor
   * toward zero, each step passing the bound it just moved. A caller with nothing
   * stable to hand (none, or a window that names no width) gets `domain/chartZoom`'s
   * unit scale instead: a fixed ruler no click can stretch.
   */
  unzoomedDomain?: [number, number] | null;
  /** ±kσ probability range shaded around the current price (0 = off). */
  probRange?: 0 | 1 | 2 | 3;
  /** Curves to draw; P/L and each greek get their own vertical axis. Default: P/L. */
  curves?: ChartCurve[];
  /** Expiration labels of the position, nearest first: "Exp P&L" and the dashed later curves. */
  expLabels?: string[];
  /**
   * Portfolios to compare, in the order of each point's `portfolios`. When set,
   * every portfolio gets its own Exp (solid) and Now (dashed) P/L curve and its
   * own greek curves, in its colour, instead of the curves of the whole position.
   */
  portfolioCurves?: Array<{
    id: number;
    color: string;
    /** This portfolio's own curve choice (default: `curves`); `curves` must hold all of them. */
    curves?: ChartCurve[];
    /** The expiration its Exp curve is drawn at. */
    expLabel?: string;
    /** The portfolio the header controls act on: drawn thicker. */
    active?: boolean;
  }>;
}

/** Dash pattern per greek, so a portfolio's greek curves (all in its colour) stay apart. */
const GREEK_DASH: Record<Exclude<ChartCurve, 'pnl'>, string> = { delta: '6 3', gamma: '2 3', theta: '9 3 2 3', vega: '1 3' };
const GREEK_SHORT: Record<Exclude<ChartCurve, 'pnl'>, string> = { delta: 'Δ', gamma: 'Γ', theta: 'Θ', vega: 'V' };

const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="bg-slate-900 border border-slate-700 p-3 rounded shadow-xl text-[12px] ring-1 ring-emerald-500/20 z-50">
        <p className="font-black text-slate-200 mb-1 border-b border-slate-800 pb-1">{L('Price', 'Цена')}: {label.toFixed(2)}</p>
        <div className="space-y-1 mt-2">
            {payload.map((entry: any, index: number) => (
              <div key={index} className="flex justify-between gap-4">
                <span className="text-slate-500 text-[12px] uppercase font-bold">{entry.name}</span>
                <span className={`font-mono font-bold`} style={{ color: entry.color }}>
                    {/* Limit to 2 decimal places for all values in tooltip */}
                    {typeof entry.value === 'number' 
                        ? entry.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/,/g, ' ') 
                        : entry.value}
                </span>
              </div>
            ))}
        </div>
      </div>
    );
  }
  return null;
};

/**
 * Vertical price labels (rotated 90°, reading bottom to top).
 *
 * Drawn in one recharts <Customized> layer so they can see the chart's real X
 * and Y scales: that is what lets a label know whether a P&L curve passes
 * through the space it would take. Placement itself is `domain/chartLabels`:
 * top of the plot by default, bottom when a curve crosses the top slot.
 *
 * Same font as the rest of the interface (Tailwind `font-sans`), no badge or
 * frame, whole price units only.
 */
const LABEL_FONT_FAMILY = "Calibri, 'Segoe UI', Inter, sans-serif";
const LABEL_FONT_SIZE = 14;
const LABEL_THICKNESS = LABEL_FONT_SIZE + 2;
/** Extra space between digits, so rotated numbers never run together. */
const LABEL_LETTER_SPACING = 1;
const ZONE_FONT_SIZE = 14;
/** Digit spacing of the rotated zone probabilities (horizontal ones keep none). */
const ZONE_VERTICAL_LETTER_SPACING = 1;
const PLOT_TOP_MARGIN = 30;

let measureContext: CanvasRenderingContext2D | null | undefined;
const measureLabel = (text: string, weight: number, fontSize = LABEL_FONT_SIZE, letterSpacing = LABEL_LETTER_SPACING): number => {
  if (measureContext === undefined) {
    try { measureContext = document.createElement('canvas').getContext('2d'); }
    catch { measureContext = null; }
  }
  const spacing = letterSpacing * text.length;
  if (measureContext) {
    measureContext.font = `${weight} ${fontSize}px ${LABEL_FONT_FAMILY}`;
    return Math.ceil(measureContext.measureText(text).width + spacing);
  }
  return Math.ceil(text.length * fontSize * 0.56 + spacing);
};

interface PriceLabelSpec {
  id: string;
  price: number;
  color: string;
  weight: number;
  side: 'left' | 'right';
}

/** Later-expiration P&L curves (dashed), nearest of them first. */
const EXTRA_EXP_COLORS = ['#f472b6', '#c084fc', '#60a5fa', '#94a3b8'];

/** Compact tick for a greek axis: 1234 → 1.2k, 0.0123 → 0.012. */
const formatGreekTick = (value: number) => {
  const abs = Math.abs(value);
  if (abs >= 1000) return `${(value / 1000).toFixed(1)}k`;
  if (abs >= 10) return value.toFixed(0);
  if (abs >= 1) return value.toFixed(1);
  return value.toFixed(3);
};

/** Greek curves: colour, label, axis id. */
export const GREEK_CURVES: Record<Exclude<ChartCurve, 'pnl'>, { color: string; label: string }> = {
  delta: { color: '#38bdf8', label: 'Delta' },
  gamma: { color: '#a78bfa', label: 'Gamma' },
  theta: { color: '#fb923c', label: 'Theta' },
  vega: { color: '#2dd4bf', label: 'Vega' }
};

/** Curves a label must stay clear of, each read on its own axis. */
const curveAccessors = (data: AnalysisPoint[], curves: ChartCurve[], perPortfolio?: Array<ChartCurve[] | undefined>): Array<{ axis: string; read: (point: AnalysisPoint) => number | null | undefined }> => {
  const accessors: Array<{ axis: string; read: (point: AnalysisPoint) => number | null | undefined }> = [];
  const groups = data[0]?.portfolios?.length || 0;
  if (groups) {
    // Portfolio comparison: the per-portfolio curves are the ones on screen.
    for (let i = 0; i < groups; i++) {
      const own = perPortfolio?.[i] ?? curves;
      if (own.includes('pnl')) accessors.push({ axis: 'pnl', read: point => point.portfolios?.[i]?.exp }, { axis: 'pnl', read: point => point.portfolios?.[i]?.now });
      for (const curve of own) if (curve !== 'pnl') accessors.push({ axis: curve, read: point => point.portfolios?.[i]?.[curve] });
    }
    if (curves.includes('pnl') && data[0]?.profitWhatIf !== undefined) accessors.push({ axis: 'pnl', read: point => point.profitWhatIf });
    return accessors;
  }
  if (curves.includes('pnl')) {
    accessors.push({ axis: 'pnl', read: point => point.profitAtExp }, { axis: 'pnl', read: point => point.profitNow });
    if (data[0]?.profitWhatIf !== undefined) accessors.push({ axis: 'pnl', read: point => point.profitWhatIf });
    const extra = data[0]?.extraExpProfits?.length || 0;
    for (let i = 0; i < extra; i++) accessors.push({ axis: 'pnl', read: point => point.extraExpProfits?.[i] });
  }
  for (const curve of curves) {
    if (curve !== 'pnl') accessors.push({ axis: curve, read: point => point[curve] });
  }
  return accessors;
};

const VerticalPriceLabels: React.FC<any> = ({ xAxisMap, yAxisMap, offset, labels, points, curves, portfolioCurves }) => {
  const xAxis: any = xAxisMap ? Object.values(xAxisMap)[0] : null;
  const yAxis: any = yAxisMap?.pnl ?? (yAxisMap ? Object.values(yAxisMap)[0] : null);
  const xScale = xAxis?.scale;
  const yScale = yAxis?.scale;
  if (!xScale || !yScale || !offset) return null;
  const specs: PriceLabelSpec[] = labels || [];
  const data: AnalysisPoint[] = points || [];

  const plot = {
    left: offset.left,
    top: offset.top,
    right: offset.left + offset.width,
    bottom: offset.top + offset.height
  };

  const xs = data.map(point => Number(xScale(point.price)));
  const series = curveAccessors(data, curves || ['pnl'], portfolioCurves).map(({ axis, read }) => {
    const scale = yAxisMap?.[axis]?.scale ?? yScale;
    return data.map(point => {
      const value = read(point);
      return value == null || !Number.isFinite(value) ? null : Number(scale(value));
    });
  });

  const texts = new Map(specs.map(spec => [spec.id, formatWholePrice(spec.price)]));
  const requests: LabelRequest[] = specs.map(spec => ({
    id: spec.id,
    x: Number(xScale(spec.price)),
    length: measureLabel(texts.get(spec.id) || '', spec.weight) + 2,
    side: spec.side
  }));
  const placements = placeVerticalLabels(requests, {
    plot,
    thickness: LABEL_THICKNESS,
    curveSpans: (x0, x1) => polylineSpans(xs, series, x0, x1)
  });
  const byId = new Map(specs.map(spec => [spec.id, spec]));

  return (
    <g pointerEvents="none">
      {placements.map(place => {
        const spec = byId.get(place.id)!;
        const cx = (place.x0 + place.x1) / 2;
        return (
          <text
            key={place.id}
            transform={`translate(${cx}, ${place.y1}) rotate(-90)`}
            x={0}
            y={0}
            textAnchor="start"
            dominantBaseline="central"
            fill={spec.color}
            fontSize={LABEL_FONT_SIZE}
            fontWeight={spec.weight}
            letterSpacing={LABEL_LETTER_SPACING}
            style={{ fontFamily: LABEL_FONT_FAMILY, fontVariantNumeric: 'tabular-nums' }}
          >
            {texts.get(place.id)}
          </text>
        );
      })}
    </g>
  );
};

interface ZoneSpec { id: string; labelX: number; prob: number; }

const formatZoneProbability = (prob: number) => `${(prob * 100).toFixed(2)}%`;

/** Height the rotated probabilities need above the plot. */
const verticalZoneMargin = (zones: ZoneSpec[]) =>
  Math.max(PLOT_TOP_MARGIN, ...zones.map(zone => measureLabel(formatZoneProbability(zone.prob), 700, ZONE_FONT_SIZE, ZONE_VERTICAL_LETTER_SPACING) + 14));

/**
 * Probabilities of finishing in each zone, printed above the plot. Each one
 * stays horizontal while it clears its neighbours; only the crowded ones are
 * rotated, and those that would still touch even rotated are hidden. Whether
 * any label is rotated is reported up so the chart can make room on top.
 */
const ZoneProbabilityLabels: React.FC<any> = ({ xAxisMap, offset, zones, onModeChange }) => {
  const xAxis: any = xAxisMap ? Object.values(xAxisMap)[0] : null;
  const xScale = xAxis?.scale;
  const items: ZoneSpec[] = zones || [];
  const layout = useMemo(() => {
    if (!xScale || !offset) return null;
    const requests = items.map(zone => ({
      id: zone.id,
      x: Number(xScale(zone.labelX)),
      width: measureLabel(formatZoneProbability(zone.prob), 700, ZONE_FONT_SIZE, 0)
    }));
    return {
      requests: new Map(requests.map(request => [request.id, request])),
      ...layoutZoneLabels(requests, { thickness: ZONE_FONT_SIZE + 2, plotLeft: offset.left, plotRight: offset.left + offset.width })
    };
  }, [xScale, offset, items]);

  const mode = layout?.anyVertical ? 'vertical' : 'horizontal';
  useEffect(() => { onModeChange?.(mode); }, [mode, onModeChange]);
  if (!layout) return null;

  const baseline = offset.top - 8;
  return (
    <g pointerEvents="none">
      {items.filter(zone => layout.visible.has(zone.id)).map(zone => {
        const x = layout.requests.get(zone.id)!.x;
        const text = formatZoneProbability(zone.prob);
        const common = {
          fill: '#64748b',
          fontSize: ZONE_FONT_SIZE,
          fontWeight: 700,
          style: { fontFamily: LABEL_FONT_FAMILY, fontVariantNumeric: 'tabular-nums' as const }
        };
        return layout.orientation.get(zone.id) === 'horizontal' ? (
          <text key={zone.id} x={x} y={baseline} textAnchor="middle" {...common}>{text}</text>
        ) : (
          <text key={zone.id} transform={`translate(${x}, ${baseline}) rotate(-90)`} x={0} y={0} textAnchor="start" dominantBaseline="central" letterSpacing={ZONE_VERTICAL_LETTER_SPACING} {...common}>{text}</text>
        );
      })}
    </g>
  );
};

const RiskChart: React.FC<RiskChartProps> = ({ 
  data, 
  currentSpot, 
  priceSlices, 
  onSliceChange, 
  iv, 
  dte, 
  rate,
  zoomDomain, 
  onZoomDomainChange, 
  onResetZoom,
  unzoomedDomain,
  probRange = 0,
  curves = ['pnl'],
  expLabels = [],
  portfolioCurves
}) => {
  const compare = Boolean(portfolioCurves && portfolioCurves.length > 1 && data[0]?.portfolios);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [zoneMode, setZoneMode] = useState<'horizontal' | 'vertical'>('horizontal');
  const showPnl = curves.includes('pnl');
  const greekCurves = curves.filter((curve): curve is Exclude<ChartCurve, 'pnl'> => curve !== 'pnl');
  /**
   * ±kσ range of the price at the scenario horizon (the Days-to-Expiration
   * slider): S·e^(±k·σ·√t), σ = scenario IV. Lognormal, no drift — the usual
   * "expected move" band. Off without a current price.
   */
  const probBand = useMemo<[number, number] | null>(() => {
    if (!probRange || currentSpot === null || !(iv > 0)) return null;
    const move = probRange * (iv / 100) * Math.sqrt(Math.max(dte, 0) / 365);
    if (!(move > 0)) return null;
    return [currentSpot * Math.exp(-move), currentSpot * Math.exp(move)];
  }, [probRange, currentSpot, iv, dte]);
  const [isPanning, setIsPanning] = useState(false);
  const lastClientX = useRef<number>(0);
  const containerRef = useRef<HTMLDivElement>(null);

  /**
   * The scale a zoom is measured against. With a current price it is that price,
   * which no click moves. With none it is the width of the scenario as shown
   * UNZOOMED (`unzoomedDomain`), which no click moves either — and with neither,
   * the fixed unit scale `zoomLimits` falls back to, which moves even less.
   *
   * What it must never be is `zoomDomain`, the window on screen: that made the
   * limits follow the user instead of holding them, because zooming out widened
   * the window, a wider window raised the ceiling the next click is measured
   * against, and no run of clicks out was ever refused — the matching click in let
   * the floor sink toward zero the same way, every step passing its own check on
   * the way.
   */
  const limits = useMemo(
    () => zoomLimits(unzoomedDomain, currentSpot),
    [unzoomedDomain, currentSpot]
  );

  // Zoom: -1 zooms in, +1 zooms out. The width the step proposes is CLAMPED into
  // `limits` rather than refused by them, so a window that ended up outside them
  // (a scenario that changed size around it) is pulled back on the next click
  // instead of sitting out there unrecoverable except by a reset.
  const handleZoom = useCallback((direction: 1 | -1, factor: number = 0.1) => {
    const next = zoomWindow(zoomDomain, direction, factor, limits);
    if (!next) return;
    onZoomDomainChange(next);
  }, [zoomDomain, limits, onZoomDomainChange]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheelNative = (e: WheelEvent) => {
      e.preventDefault();
      const direction = e.deltaY > 0 ? 1 : -1;
      handleZoom(direction as 1 | -1, 0.15);
    };
    el.addEventListener('wheel', onWheelNative, { passive: false });
    return () => el.removeEventListener('wheel', onWheelNative);
  }, [handleZoom]);

  // --- PANNING LOGIC ---
  const handleContainerMouseDown = (e: React.MouseEvent) => {
    if (hoverIdx !== null) return; // Allow slice dragging instead
    setIsPanning(true);
    lastClientX.current = e.clientX;
    document.body.style.cursor = 'grabbing';
  };

  const handleContainerMouseMove = (e: React.MouseEvent) => {
    if (isPanning && containerRef.current) {
        const deltaX = e.clientX - lastClientX.current;
        lastClientX.current = e.clientX;
        const width = containerRef.current.getBoundingClientRect().width;
        if (width > 0) {
            const domainWidth = zoomDomain[1] - zoomDomain[0];
            const shift = -(deltaX / width) * domainWidth;
            onZoomDomainChange([zoomDomain[0] + shift, zoomDomain[1] + shift]);
        }
    }
  };

  const handleContainerMouseUp = () => {
    setIsPanning(false);
    setDragIdx(null);
    document.body.style.cursor = 'default';
  };

  // --- RECHARTS HANDLERS ---
  const handleChartMouseMove = useCallback((e: any) => {
    // Slice Dragging
    if (dragIdx !== null && e.activeLabel) {
      onSliceChange(dragIdx, parseFloat(e.activeLabel));
    }
    // Hover Detection (only if not panning)
    if (!isPanning && e.activeLabel) {
      const val = parseFloat(e.activeLabel);
      const threshold = (zoomDomain[1] - zoomDomain[0]) * 0.015;
      const nearest = priceSlices.findIndex(slice => Math.abs(slice - val) < threshold);
      setHoverIdx(nearest !== -1 ? nearest : null);
    }
  }, [dragIdx, isPanning, priceSlices, onSliceChange, zoomDomain]);

  const handleChartMouseDown = useCallback(() => {
    if (hoverIdx !== null) setDragIdx(hoverIdx);
  }, [hoverIdx]);

  /**
   * Generates integer ticks for XAxis
   */
  const xAxisTicks = useMemo(() => {
    const [min, max] = zoomDomain;
    // Tick density follows the price scale; without a current price the window stands in.
    const scaleRef = currentSpot ?? Math.max((max - min) / 2, 1);
    let step = 10;
    if (scaleRef < 50) step = 1;
    else if (scaleRef < 100) step = 5;
    else if (scaleRef < 1000) step = 10;
    else step = 100;

    const range = max - min;
    const maxLabels = 15;
    if (range / step > maxLabels) {
        const factor = Math.ceil((range / step) / maxLabels);
        step = step * factor;
    }

    const ticks = [];
    let current = Math.ceil(min / step) * step;
    while (current <= max) {
      ticks.push(current);
      current += step;
    }
    return ticks;
  }, [zoomDomain, currentSpot]);

  const zones = useMemo(() => {
    // Zone probabilities are "chance the underlying finishes between markers",
    // which needs a current price. No current price, no probabilities: showing
    // them off a previous price would be a made-up number.
    if (currentSpot === null) return [];
    const t = Math.max(1, dte) / 365; 
    const markers = Array.from(new Set([...priceSlices, currentSpot])).sort((a, b) => a - b);
    const result = [];

    const firstMarker = markers[0];
    const probFirst = calculateProbability(firstMarker, currentSpot, iv, t, rate);
    result.push({
      labelX: Math.max(zoomDomain[0], (zoomDomain[0] + firstMarker) / 2),
      prob: probFirst,
      id: `tail-left`
    });

    for (let i = 0; i < markers.length - 1; i++) {
      const start = markers[i];
      const end = markers[i + 1];
      const pStart = calculateProbability(start, currentSpot, iv, t, rate);
      const pEnd = calculateProbability(end, currentSpot, iv, t, rate);
      result.push({
        labelX: (start + end) / 2,
        prob: Math.max(0, pEnd - pStart),
        id: `mid-${i}`
      });
    }

    const lastMarker = markers[markers.length - 1];
    const probLast = 1.0 - calculateProbability(lastMarker, currentSpot, iv, t, rate);
    result.push({
      labelX: Math.min(zoomDomain[1], (lastMarker + zoomDomain[1]) / 2),
      prob: probLast,
      id: `tail-right`
    });

    return result;
  }, [priceSlices, currentSpot, iv, dte, rate, zoomDomain]);

  const topMargin = zoneMode === 'vertical' ? verticalZoneMargin(zones) : PLOT_TOP_MARGIN;

  /** Spot first, so the current price gets the best slot; then the slices. */
  const priceLabels = useMemo<PriceLabelSpec[]>(() => {
    const specs: PriceLabelSpec[] = [];
    if (currentSpot !== null) {
      specs.push({ id: 'spot', price: currentSpot, color: '#fbbf24', weight: 800, side: 'right' });
    }
    priceSlices.forEach((slice, idx) => {
      specs.push({
        id: `slice-${idx}`,
        price: slice,
        color: dragIdx === idx ? '#fbbf24' : hoverIdx === idx ? '#e2e8f0' : '#94a3b8',
        weight: 700,
        side: 'left'
      });
    });
    return specs;
  }, [currentSpot, priceSlices, dragIdx, hoverIdx]);

  return (
    <div 
      ref={containerRef}
      onMouseDown={handleContainerMouseDown}
      onMouseMove={handleContainerMouseMove}
      onMouseUp={handleContainerMouseUp}
      onMouseLeave={handleContainerMouseUp}
      className={`w-full h-[450px] bg-slate-950/50 rounded-xl p-4 relative border border-slate-800/50 select-none group touch-none ${isPanning ? 'cursor-grabbing' : 'cursor-default'}`}
    >
      <div className="absolute top-4 right-4 z-20 flex items-center gap-1">
        <div className="flex bg-slate-950 border border-slate-800 rounded shadow-2xl overflow-hidden ring-1 ring-slate-800">
          <button 
            onClick={() => handleZoom(-1, 0.25)} 
            className="p-1.5 hover:bg-slate-800 text-slate-100 hover:text-amber-400 transition-all border-r border-slate-800" 
            title={L('Zoom In', 'Приблизить')}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button 
            onClick={() => handleZoom(1, 0.25)} 
            className="p-1.5 hover:bg-slate-800 text-slate-100 hover:text-amber-400 transition-all border-r border-slate-800" 
            title={L('Zoom Out', 'Отдалить')}
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button 
            onClick={onResetZoom} 
            className="p-1.5 hover:bg-slate-800 transition-all flex items-center gap-1.5 px-3 text-slate-100 hover:text-amber-400"
          >
            <RefreshCcw className="w-3.5 h-3.5" />
            <span className="text-[9px] font-black uppercase tracking-tighter">{L('Reset', 'Сброс')}</span>
          </button>
        </div>
      </div>

      {currentSpot === null && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-slate-950/90 px-3 py-1.5 shadow-2xl">
          <span className="text-[9px] font-black uppercase tracking-widest text-amber-500">{L('No current price', 'Нет текущей цены')}</span>
          <span className="text-[9px] font-bold uppercase tracking-widest text-slate-500">{L('Press Refresh to fetch one', 'Нажмите обновление')}</span>
        </div>
      )}

      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={data}
          margin={{ top: topMargin, right: 30, left: 10, bottom: 0 }}
          onMouseMove={handleChartMouseMove}
          onMouseDown={handleChartMouseDown}
        >
          <defs>
            <linearGradient id="colorProfitExp" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#10b981" stopOpacity={0.2} />
              <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
            </linearGradient>
            <linearGradient id="colorProfitNow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#ec4899" stopOpacity={0.2} />
              <stop offset="95%" stopColor="#ec4899" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="1 4" stroke="#1e293b" vertical={true} />
          <XAxis 
            dataKey="price" 
            stroke="#475569" 
            fontSize={14} 
            type="number" 
            domain={zoomDomain} 
            ticks={xAxisTicks}
            tickFormatter={(val) => Math.round(val).toString()}
            axisLine={false} 
            tickLine={false} 
            allowDataOverflow={true} 
            hide={false}
          />
          <YAxis yAxisId="pnl" hide={!showPnl} stroke="#475569" fontSize={14} axisLine={false} tickLine={false} domain={['auto', 'auto']} tickFormatter={(v) => (v/1000).toFixed(1) + 'k'} />
          {greekCurves.map(curve => (
            <YAxis
              key={`axis-${curve}`}
              yAxisId={curve}
              orientation="right"
              width={52}
              stroke={GREEK_CURVES[curve].color}
              fontSize={12}
              axisLine={{ stroke: GREEK_CURVES[curve].color, strokeOpacity: 0.4 }}
              tickLine={false}
              domain={['auto', 'auto']}
              tickFormatter={formatGreekTick}
            />
          ))}
          
          <Tooltip content={<CustomTooltip />} isAnimationActive={false} />
          {showPnl && <ReferenceLine yAxisId="pnl" y={0} stroke="#334155" strokeWidth={1} />}

          {probBand && (
            <ReferenceArea
              yAxisId="pnl"
              x1={probBand[0]}
              x2={probBand[1]}
              ifOverflow="hidden"
              fill="#f59e0b"
              fillOpacity={0.12}
              stroke="none"
            />
          )}
          
          <Customized component={<ZoneProbabilityLabels zones={zones} onModeChange={setZoneMode} />} />

          {showPnl && !compare && (
          <Area yAxisId="pnl" type="monotone" dataKey="profitAtExp" stroke="#10b981" fill="url(#colorProfitExp)" strokeWidth={2} name={expLabels[0] ? L(`Exp P&L ${expLabels[0]}`, `P&L эксп. ${expLabels[0]}`) : L('Exp P&L', 'P&L эксп.')} isAnimationActive={false} connectNulls />
          )}
          {showPnl && !compare && (
          <Area yAxisId="pnl" type="monotone" dataKey="profitNow" stroke="#ec4899" fill="url(#colorProfitNow)" strokeWidth={2} name={L('Now P&L', 'P&L сейчас')} isAnimationActive={false} connectNulls />
          )}

          {/* One flat list of lines: recharts does not look inside fragments, so
              lines wrapped in one are never drawn. */}
          {compare && portfolioCurves!.flatMap((pf, i) => {
            const width = pf.active ? 2.5 : 1.5;
            const own = pf.curves ?? curves;
            const lines: React.ReactElement[] = [];
            if (own.includes('pnl')) {
              lines.push(
                <Line key={`pf-${pf.id}-exp`} yAxisId="pnl" type="monotone" dataKey={(d: any) => d.portfolios?.[i]?.exp ?? null} stroke={pf.color} strokeWidth={width} name={`P${pf.id} ${L('Exp', 'эксп.')}${pf.expLabel ? ` ${pf.expLabel}` : ''}`} dot={false} isAnimationActive={false} connectNulls />,
                <Line key={`pf-${pf.id}-now`} yAxisId="pnl" type="monotone" dataKey={(d: any) => d.portfolios?.[i]?.now ?? null} stroke={pf.color} strokeWidth={width - 0.5} strokeDasharray="5 4" strokeOpacity={0.85} name={L(`P${pf.id} Now`, `P${pf.id} сейчас`)} dot={false} isAnimationActive={false} connectNulls />,
              );
            }
            for (const curve of greekCurves) {
              if (!own.includes(curve)) continue;
              lines.push(
                <Line
                  key={`pf-${pf.id}-${curve}`}
                  yAxisId={curve}
                  type="monotone"
                  dataKey={(d: any) => d.portfolios?.[i]?.[curve] ?? null}
                  stroke={pf.color}
                  strokeWidth={width - 0.5}
                  strokeDasharray={GREEK_DASH[curve]}
                  name={`P${pf.id} ${GREEK_SHORT[curve]}`}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls
                />,
              );
            }
            return lines;
          })}

          {!compare && greekCurves.map(curve => (
            <Line
              key={`curve-${curve}`}
              yAxisId={curve}
              type="monotone"
              dataKey={curve}
              stroke={GREEK_CURVES[curve].color}
              strokeWidth={1.75}
              name={GREEK_CURVES[curve].label}
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
          ))}

          {showPnl && data[0]?.profitWhatIf !== undefined && (
            <Line yAxisId="pnl" type="monotone" dataKey="profitWhatIf" stroke="#3b82f6" strokeWidth={2} strokeDasharray="5 5" name={L('What-if P&L', 'P&L «что если»')} dot={false} isAnimationActive={false} connectNulls />
          )}

          {showPnl && !compare && data[0]?.extraExpProfits?.map((_, i) => (
            <Line 
              key={i} 
              yAxisId="pnl" 
              type="monotone" 
              dataKey={(d: any) => d.extraExpProfits ? d.extraExpProfits[i] : null} 
              stroke={EXTRA_EXP_COLORS[i % EXTRA_EXP_COLORS.length]}
              strokeWidth={1.5}
              strokeDasharray="5 4"
              name={expLabels[i + 1] ? L(`Exp P&L ${expLabels[i + 1]}`, `P&L эксп. ${expLabels[i + 1]}`) : L(`Exp +${i + 2}`, `Эксп. +${i + 2}`)}
              dot={false} 
              isAnimationActive={false} 
              connectNulls
            />
          ))}

          {currentSpot !== null && (
            <ReferenceLine
              x={currentSpot}
              stroke="#f59e0b"
              strokeDasharray="3 3"
              strokeWidth={1.5}
              yAxisId="pnl"
            />
          )}

          {priceSlices.map((slice, idx) => (
            <ReferenceLine 
              key={idx} 
              x={slice} 
              stroke={dragIdx === idx ? "#fbbf24" : hoverIdx === idx ? "#94a3b8" : "#475569"} 
              strokeDasharray="2 2" 
              strokeWidth={dragIdx === idx || hoverIdx === idx ? 2 : 1.5} 
              style={{ cursor: 'ew-resize' }} 
              yAxisId="pnl"
            />
          ))}

          <Customized component={<VerticalPriceLabels labels={priceLabels} points={data} curves={curves} portfolioCurves={compare ? portfolioCurves!.map(pf => pf.curves) : undefined} />} />

        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
};

export default RiskChart;
