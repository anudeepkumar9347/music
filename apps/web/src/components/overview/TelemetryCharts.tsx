import React, { useMemo, useState } from 'react';
import { MetricPoint } from '../../types/nas';

export interface SeriesConfig {
  key: keyof MetricPoint;
  label: string;
  color: string;
  unit: string;
  fillOpacity?: number;
}

interface TimeSeriesChartProps {
  data: MetricPoint[];
  series: SeriesConfig[];
  yMax?: number;
  height?: number;
  unit: string;
  thresholdValue?: number;
  thresholdLabel?: string;
}

export function TimeSeriesChart({
  data,
  series,
  yMax,
  height = 168,
  unit,
  thresholdValue,
  thresholdLabel,
}: TimeSeriesChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 560;
  const padLeft = 40;
  const padRight = 12;
  const padTop = 12;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const computedMax = useMemo(() => {
    if (yMax !== undefined) return yMax;
    let maxVal = thresholdValue ?? 0;
    data.forEach((pt) => {
      series.forEach((s) => {
        const v = pt[s.key];
        if (typeof v === 'number' && v > maxVal) maxVal = v;
      });
    });
    if (maxVal === 0) return 10;
    return Math.ceil(maxVal * 1.18);
  }, [data, series, yMax, thresholdValue]);

  const xFor = (i: number) =>
    data.length <= 1 ? padLeft : padLeft + (i / (data.length - 1)) * plotW;

  const yFor = (val: number) => padTop + plotH - (Math.max(0, Math.min(computedMax, val)) / computedMax) * plotH;

  const yTicks = [0, 0.5, 1].map((ratio) => ({
    value: Number((computedMax * ratio).toFixed(computedMax < 10 ? 1 : 0)),
    y: padTop + plotH - ratio * plotH,
  }));

  const xLabelIndices = [0, Math.floor(data.length / 3), Math.floor((data.length * 2) / 3), data.length - 1].filter(
    (v, i, arr) => v >= 0 && v < data.length && arr.indexOf(v) === i
  );

  const hoveredPoint = hoverIdx !== null && data[hoverIdx] ? data[hoverIdx] : null;

  return (
    <div className="relative w-full select-none">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          {series.map((s) => {
            const point = hoveredPoint ?? data[data.length - 1];
            const rawVal = point ? point[s.key] : null;
            const displayVal = typeof rawVal === 'number' ? `${rawVal}${s.unit}` : '—';
            return (
              <div key={String(s.key)} className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-xs shrink-0" style={{ backgroundColor: s.color }} />
                <span className="text-[#52525B] dark:text-[#A1A1AA]">{s.label}</span>
                <span className="font-mono-tabular font-medium text-[#09090B] dark:text-[#F4F4F5]">{displayVal}</span>
              </div>
            );
          })}
        </div>
        <span className="font-mono-tabular text-[11px] text-[#71717A]">
          {hoveredPoint ? hoveredPoint.label : data[data.length - 1]?.label ?? ''}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        style={{ height }}
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / rect.width) * width;
          const clamped = Math.max(padLeft, Math.min(width - padRight, relX));
          const ratio = (clamped - padLeft) / plotW;
          const idx = Math.round(ratio * (data.length - 1));
          setHoverIdx(Math.max(0, Math.min(data.length - 1, idx)));
        }}
      >
        {yTicks.map((tick) => (
          <g key={tick.value}>
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={tick.y}
              y2={tick.y}
              className="stroke-[#E4E4E7] dark:stroke-[#1E1E24]"
              strokeWidth={1}
              strokeDasharray={tick.value === 0 ? undefined : '3 3'}
            />
            <text
              x={padLeft - 6}
              y={tick.y + 3.5}
              textAnchor="end"
              className="fill-[#71717A] font-mono-tabular text-[10px]"
            >
              {tick.value}
              {unit}
            </text>
          </g>
        ))}

        {/* Custom Alert Threshold Line */}
        {thresholdValue !== undefined && thresholdValue <= computedMax && (
          <g>
            <line
              x1={padLeft}
              x2={width - padRight}
              y1={yFor(thresholdValue)}
              y2={yFor(thresholdValue)}
              stroke="#DC2626"
              strokeOpacity={0.75}
              strokeWidth={1}
              strokeDasharray="4 3"
            />
            {thresholdLabel && (
              <text
                x={width - padRight}
                y={yFor(thresholdValue) - 4}
                textAnchor="end"
                className="fill-[#DC2626] dark:fill-[#F87171] font-mono-tabular text-[9px]"
              >
                {thresholdLabel}
              </text>
            )}
          </g>
        )}

        {series.map((s) => {
          const validCoords = data
            .map((pt, i) => {
              const v = pt[s.key];
              return typeof v === 'number' ? { x: xFor(i), y: yFor(v), val: v } : null;
            })
            .filter((item): item is { x: number; y: number; val: number } => item !== null);

          if (validCoords.length === 0) return null;

          const linePath = validCoords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
          const areaPath = `${linePath} L ${validCoords[validCoords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${validCoords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

          return (
            <g key={String(s.key)}>
              {s.fillOpacity ? <path d={areaPath} fill={s.color} fillOpacity={s.fillOpacity} /> : null}
              <path
                d={linePath}
                fill="none"
                stroke={s.color}
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          );
        })}

        {hoverIdx !== null && data[hoverIdx] && (
          <g>
            <line
              x1={xFor(hoverIdx)}
              x2={xFor(hoverIdx)}
              y1={padTop}
              y2={padTop + plotH}
              className="stroke-[#71717A] dark:stroke-[#A1A1AA]"
              strokeOpacity={0.6}
              strokeWidth={1}
              strokeDasharray="2 2"
            />
            {series.map((s) => {
              const val = data[hoverIdx][s.key];
              if (typeof val !== 'number') return null;
              return (
                <circle
                  key={String(s.key)}
                  cx={xFor(hoverIdx)}
                  cy={yFor(val)}
                  r={3.5}
                  fill={s.color}
                  className="stroke-white dark:stroke-[#0D0D10]"
                  strokeWidth={1.5}
                />
              );
            })}
          </g>
        )}

        {xLabelIndices.map((idx) => (
          <text
            key={idx}
            x={xFor(idx)}
            y={height - 6}
            textAnchor={idx === 0 ? 'start' : idx === data.length - 1 ? 'end' : 'middle'}
            className="fill-[#71717A] font-mono-tabular text-[10px]"
          >
            {data[idx].label}
          </text>
        ))}
      </svg>
    </div>
  );
}

interface DistributionChartProps {
  items: Array<{ id: 'drive' | 'music' | 'movies'; label: string; count: number; color: string }>;
  onSelect: (id: 'drive' | 'music' | 'movies') => void;
}

export function LibraryDistributionChart({ items, onSelect }: DistributionChartProps) {
  const total = items.reduce((sum, i) => sum + i.count, 0);
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  let offsetAcc = 0;

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="relative flex h-28 w-28 shrink-0 items-center justify-center self-center sm:self-auto">
        <svg viewBox="0 0 112 112" className="h-28 w-28 -rotate-90">
          <circle
            cx="56"
            cy="56"
            r={radius}
            fill="none"
            className="stroke-[#E4E4E7] dark:stroke-[#1E1E24]"
            strokeWidth="12"
          />
          {items.map((item) => {
            const frac = total > 0 ? item.count / total : 0;
            const dash = frac * circumference;
            const dashOffset = -offsetAcc;
            offsetAcc += dash;
            return (
              <circle
                key={item.id}
                cx="56"
                cy="56"
                r={radius}
                fill="none"
                stroke={item.color}
                strokeWidth="12"
                strokeDasharray={`${dash} ${circumference}`}
                strokeDashoffset={dashOffset}
                className="transition-all duration-300"
              />
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-mono-tabular text-lg font-semibold text-[#09090B] dark:text-[#F4F4F5]">{total}</span>
          <span className="text-[11px] text-[#71717A]">Indexed</span>
        </div>
      </div>

      <div className="flex-1 space-y-2.5">
        {items.map((item) => {
          const pct = total > 0 ? Math.round((item.count / total) * 100) : 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              className="group flex w-full flex-col gap-1 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[#F3F3F5] dark:hover:bg-[#141418]"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 font-medium text-[#09090B] dark:text-[#F4F4F5]">
                  <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: item.color }} />
                  {item.label}
                </span>
                <span className="font-mono-tabular text-[#52525B] dark:text-[#A1A1AA]">
                  {item.count} <span className="text-[#71717A]">({pct}%)</span>
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E4E4E7] dark:bg-[#1E1E24]">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${pct}%`, backgroundColor: item.color }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
