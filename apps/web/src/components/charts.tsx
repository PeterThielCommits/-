'use client';

/**
 * Chart primitives (Recharts). Each chart answers: what happens, where is the problem,
 * what should be done — axes are always labelled, periods and data sources are explicit.
 */

import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatDateRu, formatTime } from '@/lib/time';
import { cn } from './ui';

const AXIS = { fontSize: 10, fill: '#64748b' } as const;
const GRID = '#eef2f7';

function TooltipBox({ label, rows }: { label: string; rows: Array<{ name: string; value: string; color: string }> }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-2.5 py-2 text-[11px] shadow-pop">
      <p className="mb-1 font-medium text-ink">{label}</p>
      {rows.map((row) => (
        <p key={row.name} className="flex items-center gap-1.5 text-ink-muted">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: row.color }} aria-hidden />
          {row.name}: <span className="font-medium text-ink">{row.value}</span>
        </p>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ operations trend --- */

export function LoadTrendChart({
  data,
  height = 240,
}: {
  data: Array<{ date: string; booked: number; attended: number; no_show: number; available_minutes: number }>;
  height?: number;
}) {
  return (
    <div style={{ height }} role="img" aria-label="Динамика записей, посещений и неявок по дням">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(value: string) => value.slice(8) + '.' + value.slice(5, 7)}
            tick={AXIS}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            interval="preserveStartEnd"
          />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={44} />
          <Tooltip
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0].payload as { attended: number; no_show: number; booked: number; available_minutes: number };
              return (
                <TooltipBox
                  label={formatDateRu(String(label))}
                  rows={[
                    { name: 'Записи', value: String(point.booked), color: '#0d9488' },
                    { name: 'Пришли', value: String(point.attended), color: '#10b981' },
                    { name: 'Неявки', value: String(point.no_show), color: '#e11d48' },
                    { name: 'Доступно минут', value: String(point.available_minutes), color: '#94a3b8' },
                  ]}
                />
              );
            }}
          />
          <Legend
            verticalAlign="top"
            height={24}
            iconType="circle"
            iconSize={7}
            formatter={(value) => <span className="text-[10px] text-ink-muted">{value}</span>}
          />
          <Bar dataKey="booked" name="Записи" fill="#99f6e4" radius={[3, 3, 0, 0]} maxBarSize={26} />
          <Line type="monotone" dataKey="attended" name="Пришли" stroke="#0d9488" strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="no_show" name="Неявки" stroke="#e11d48" strokeWidth={2} dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------- forecast --- */

export interface ForecastPointChart {
  date: string;
  actual?: number | null;
  forecast?: number | null;
  baseline?: number | null;
  lower?: number | null;
  upper?: number | null;
}

export function ForecastChart({ data, height = 300 }: { data: ForecastPointChart[]; height?: number }) {
  return (
    <div style={{ height }} role="img" aria-label="Факт и прогноз спроса на 7 дней">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 10, bottom: 0, left: -18 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(value: string) => value.slice(8) + '.' + value.slice(5, 7)}
            tick={AXIS}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            interval="preserveStartEnd"
          />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={44} />
          <Tooltip
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0].payload as ForecastPointChart;
              const rows = [];
              if (point.actual !== null && point.actual !== undefined)
                rows.push({ name: 'Факт', value: String(point.actual), color: '#0f172a' });
              if (point.forecast !== null && point.forecast !== undefined) {
                rows.push({ name: 'Прогноз модели', value: String(point.forecast), color: '#0d9488' });
                if (point.lower !== null && point.upper !== null && point.lower !== undefined && point.upper !== undefined) {
                  rows.push({ name: 'Интервал 80%', value: `${point.lower}–${point.upper}`, color: '#a7f3d8' });
                }
              }
              if (point.baseline !== null && point.baseline !== undefined)
                rows.push({ name: 'Baseline', value: String(point.baseline), color: '#f59e0b' });
              return <TooltipBox label={formatDateRu(String(label))} rows={rows} />;
            }}
          />
          <Legend
            verticalAlign="top"
            height={24}
            iconType="circle"
            iconSize={7}
            formatter={(value) => <span className="text-[10px] text-ink-muted">{value}</span>}
          />
          <Area
            type="monotone"
            dataKey="upper"
            name="Верхняя граница прогноза"
            stroke="none"
            fill="#a7f3d8"
            fillOpacity={0.4}
            connectNulls
            legendType="none"
          />
          <Area
            type="monotone"
            dataKey="lower"
            name="Нижняя граница прогноза"
            stroke="none"
            fill="#ffffff"
            fillOpacity={1}
            connectNulls
            legendType="none"
          />
          <Line
            type="monotone"
            dataKey="actual"
            name="Факт"
            stroke="#0f172a"
            strokeWidth={2}
            dot={{ r: 2 }}
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="forecast"
            name="Прогноз модели"
            stroke="#0d9488"
            strokeWidth={2.5}
            strokeDasharray="4 3"
            dot={{ r: 2.5 }}
            connectNulls
          />
          <Line
            type="monotone"
            dataKey="baseline"
            name="Baseline (7-дневное среднее)"
            stroke="#f59e0b"
            strokeWidth={1.6}
            strokeDasharray="2 3"
            dot={false}
            connectNulls
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function AccuracyChart({
  data,
  height = 220,
}: {
  data: Array<{ date: string; actual: number; predicted: number; methodLabel: string }>;
  height?: number;
}) {
  return (
    <div style={{ height }} role="img" aria-label="Сравнение прогноза и факта на отложенном отрезке">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 10, bottom: 0, left: -18 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(value: string) => value.slice(8) + '.' + value.slice(5, 7)}
            tick={AXIS}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            interval="preserveStartEnd"
          />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={40} />
          <Tooltip
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0].payload as { actual: number; predicted: number; methodLabel: string };
              return (
                <TooltipBox
                  label={formatDateRu(String(label))}
                  rows={[
                    { name: 'Факт', value: String(point.actual), color: '#0f172a' },
                    { name: point.methodLabel, value: String(point.predicted), color: '#0d9488' },
                    { name: 'Отклонение', value: String(point.predicted - point.actual), color: '#e11d48' },
                  ]}
                />
              );
            }}
          />
          <Legend
            verticalAlign="top"
            height={22}
            iconType="circle"
            iconSize={7}
            formatter={(value) => <span className="text-[10px] text-ink-muted">{value}</span>}
          />
          <Line type="monotone" dataKey="actual" name="Факт" stroke="#0f172a" strokeWidth={2} dot={{ r: 2 }} />
          <Line type="monotone" dataKey="predicted" name="Прогноз (backtest)" stroke="#0d9488" strokeWidth={2} strokeDasharray="4 3" dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------- branches ---- */

export function SpecialtyBars({
  data,
  height = 260,
}: {
  data: Array<{ label: string; utilization: number | null; noShowRate: number | null }>;
  height?: number;
}) {
  const chartData = data.map((item) => ({
    label: item.label,
    utilization: item.utilization === null ? 0 : Math.round(item.utilization * 100),
    noShow: item.noShowRate === null ? 0 : Math.round(item.noShowRate * 100),
  }));
  return (
    <div style={{ height }} role="img" aria-label="Сравнение специальностей по загрузке и неявкам">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 24, bottom: 0, left: 8 }}>
          <CartesianGrid stroke={GRID} horizontal={false} />
          <XAxis type="number" tick={AXIS} unit="%" axisLine={false} tickLine={false} />
          <YAxis type="category" dataKey="label" tick={AXIS} width={104} axisLine={false} tickLine={false} />
          <Tooltip
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0].payload as { utilization: number; noShow: number };
              return (
                <TooltipBox
                  label={String(label)}
                  rows={[
                    { name: 'Загрузка', value: `${point.utilization}%`, color: '#0d9488' },
                    { name: 'Неявки', value: `${point.noShow}%`, color: '#e11d48' },
                  ]}
                />
              );
            }}
          />
          <Legend
            verticalAlign="top"
            height={22}
            iconType="circle"
            iconSize={7}
            formatter={(value) => <span className="text-[10px] text-ink-muted">{value}</span>}
          />
          <Bar dataKey="utilization" name="Загрузка врачей" fill="#0d9488" radius={[0, 3, 3, 0]} maxBarSize={14} />
          <Bar dataKey="noShow" name="Доля неявок" fill="#fb7185" radius={[0, 3, 3, 0]} maxBarSize={14} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ---------------------------------------------------------------- calibration ----- */

export function CalibrationChart({
  bins,
  height = 220,
}: {
  bins: Array<{ bin_lower: number; bin_upper: number; pred_mean: number | null; observed_rate: number | null; count: number }>;
  height?: number;
}) {
  const data = bins
    .filter((bin) => bin.pred_mean !== null && bin.observed_rate !== null)
    .map((bin) => ({
      predicted: Math.round((bin.pred_mean ?? 0) * 100),
      observed: Math.round((bin.observed_rate ?? 0) * 100),
      count: bin.count,
    }));

  return (
    <div style={{ height }} role="img" aria-label="Калибровочная кривая модели">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: -20 }}>
          <CartesianGrid stroke={GRID} />
          <XAxis dataKey="predicted" tick={AXIS} unit="%" axisLine={false} tickLine={false} />
          <YAxis tick={AXIS} unit="%" axisLine={false} tickLine={false} width={44} />
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0].payload as { predicted: number; observed: number; count: number };
              return (
                <TooltipBox
                  label={`Бин ${point.predicted}%`}
                  rows={[
                    { name: 'Предсказано', value: `${point.predicted}%`, color: '#0d9488' },
                    { name: 'Фактически', value: `${point.observed}%`, color: '#0f172a' },
                    { name: 'Записей', value: String(point.count), color: '#94a3b8' },
                  ]}
                />
              );
            }}
          />
          <ReferenceLine
            segment={[
              { x: 0, y: 0 },
              { x: 100, y: 100 },
            ]}
            stroke="#cbd5e1"
            strokeDasharray="3 3"
          />
          <Line type="monotone" dataKey="observed" name="Факт" stroke="#0f172a" strokeWidth={2} dot={{ r: 3 }} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function PrCurve({
  points,
  height = 220,
}: {
  points: Array<{ recall: number; precision: number }>;
  height?: number;
}) {
  const data = points.map((point) => ({
    recall: Math.round(point.recall * 100),
    precision: Math.round(point.precision * 100),
  }));
  return (
    <div style={{ height }} role="img" aria-label="Precision-recall кривая">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: -20 }}>
          <CartesianGrid stroke={GRID} />
          <XAxis dataKey="recall" tick={AXIS} unit="%" axisLine={false} tickLine={false} label={{ value: 'Recall', position: 'insideBottomRight', offset: -2, fontSize: 9, fill: '#94a3b8' }} />
          <YAxis tick={AXIS} unit="%" axisLine={false} tickLine={false} width={44} />
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0].payload as { recall: number; precision: number };
              return (
                <TooltipBox
                  label={`Recall ${point.recall}%`}
                  rows={[{ name: 'Precision', value: `${point.precision}%`, color: '#0d9488' }]}
                />
              );
            }}
          />
          <Line type="monotone" dataKey="precision" stroke="#0d9488" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ mini bars ----- */

export function FactorBars({
  factors,
}: {
  factors: Array<{ label: string; detail: string; contribution: number; direction: string }>;
}) {
  const max = Math.max(...factors.map((factor) => Math.abs(factor.contribution)), 0.01);
  return (
    <ul className="space-y-2">
      {factors.map((factor) => {
        const width = Math.min(100, (Math.abs(factor.contribution) / max) * 100);
        const positive = factor.direction === 'increase';
        return (
          <li key={factor.label + factor.detail}>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-xs font-medium text-ink">{factor.label}</p>
              <span className={cn('text-[11px] font-semibold tabular', positive ? 'text-rose-600' : 'text-emerald-600')}>
                {positive ? '+' : '−'}
                {Math.abs(factor.contribution).toFixed(2)}
              </span>
            </div>
            <p className="mb-1 text-[11px] leading-snug text-ink-muted">{factor.detail}</p>
            <div className="h-1.5 w-full rounded-full bg-line-soft">
              <div
                className={cn('h-full rounded-full', positive ? 'bg-rose-400' : 'bg-emerald-400')}
                style={{ width: `${width}%` }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function formatSlotRange(start: string, end: string): string {
  return `${formatDateRu(start)} · ${formatTime(start)}–${formatTime(end)}`;
}

/* ------------------------------------------------------------------ scenarios ---- */

/** Сравнение «базовый поток vs сценарий» по дням — основа экрана симулятора. */
export function ScenarioChart({
  data,
  height = 260,
}: {
  data: Array<{ date: string; baseline: number; scenario: number; freeMinutes: number }>;
  height?: number;
}) {
  return (
    <div style={{ height }} role="img" aria-label="Ожидаемые визиты по дням: базовый сценарий и планируемый">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -22 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="date"
            tick={AXIS}
            tickFormatter={(value: string) => `${value.slice(8)}.${value.slice(5, 7)}`}
            axisLine={false}
            tickLine={false}
          />
          <YAxis tick={AXIS} axisLine={false} tickLine={false} width={44} />
          <Tooltip
            cursor={{ fill: 'rgba(13,148,136,0.06)' }}
            content={({ active, payload, label }) => {
              if (!active || !payload?.length) return null;
              const point = payload[0].payload as { baseline: number; scenario: number; freeMinutes: number };
              return (
                <TooltipBox
                  label={formatDateRu(String(label))}
                  rows={[
                    { name: 'Базовый поток', value: String(point.baseline), color: '#94a3b8' },
                    { name: 'Сценарий', value: String(point.scenario), color: '#0d9488' },
                    { name: 'Свободно, мин', value: String(point.freeMinutes), color: '#f59e0b' },
                  ]}
                />
              );
            }}
          />
          <Legend
            verticalAlign="top"
            height={22}
            iconType="circle"
            iconSize={7}
            formatter={(value) => <span className="text-[10px] text-ink-muted">{value}</span>}
          />
          <Bar dataKey="baseline" name="Базовый поток" fill="#cbd5e1" radius={[3, 3, 0, 0]} maxBarSize={22} />
          <Bar dataKey="scenario" name="С ожидаемым эффектом" fill="#0d9488" radius={[3, 3, 0, 0]} maxBarSize={22} />
          <Line type="monotone" dataKey="freeMinutes" name="Свободные минуты" stroke="#f59e0b" strokeWidth={1.6} dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
