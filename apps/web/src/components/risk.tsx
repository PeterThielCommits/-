'use client';

/**
 * Risk visuals. Status is never encoded by colour alone: every badge carries an icon,
 * a text label and the numeric probability (accessibility requirement).
 */

import type { RiskPrediction } from '@/core/risk';
import { Badge, cn } from './ui';
import { FactorBars } from './charts';
import { formatDateRu, formatTime } from '@/lib/time';

const RISK_META = {
  high: { label: 'Высокий риск', icon: '▲', tone: 'danger' as const, ring: 'ring-rose-200', bg: 'bg-rose-50', text: 'text-rose-800' },
  medium: { label: 'Средний риск', icon: '◆', tone: 'warning' as const, ring: 'ring-amber-200', bg: 'bg-amber-50', text: 'text-amber-900' },
  low: { label: 'Низкий риск', icon: '●', tone: 'success' as const, ring: 'ring-emerald-200', bg: 'bg-emerald-50', text: 'text-emerald-800' },
} as const;

export function RiskBadge({
  level,
  probability,
  unavailable,
  compact,
}: {
  level?: string | null;
  probability?: number | null;
  unavailable?: boolean;
  compact?: boolean;
}) {
  if (unavailable || !level) {
    return (
      <Badge tone="neutral" className="whitespace-nowrap">
        Прогноз недоступен
      </Badge>
    );
  }
  const meta = RISK_META[(level as keyof typeof RISK_META) ?? 'low'] ?? RISK_META.low;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset',
        meta.bg,
        meta.text,
        meta.ring,
      )}
      title={`Вероятность неявки ${probability !== null && probability !== undefined ? (probability * 100).toFixed(0) + '%' : '—'}`}
    >
      <span aria-hidden>{meta.icon}</span>
      {compact ? meta.label.replace(' риск', '') : meta.label}
      {probability !== null && probability !== undefined ? (
        <span className="tabular opacity-80">{(probability * 100).toFixed(0)}%</span>
      ) : null}
    </span>
  );
}

export function RiskGauge({ probability, threshold }: { probability: number; threshold: number }) {
  const percent = Math.max(0, Math.min(100, probability * 100));
  const thresholdPercent = Math.max(0, Math.min(100, threshold * 100));
  return (
    <div>
      <div className="flex items-end justify-between">
        <p className="text-3xl font-semibold tabular text-ink">{(probability * 100).toFixed(1)}%</p>
        <p className="text-[10px] text-ink-faint">порог модели · {(threshold * 100).toFixed(0)}%</p>
      </div>
      <div className="relative mt-2 h-2 w-full overflow-hidden rounded-full bg-gradient-to-r from-emerald-200 via-amber-200 to-rose-300">
        <div className="absolute inset-y-0 left-0 bg-ink/10" style={{ width: `${percent}%` }} />
        <div
          className="absolute inset-y-0 w-0.5 bg-ink"
          style={{ left: `${thresholdPercent}%` }}
          title={`Порог ${(threshold * 100).toFixed(0)}%`}
        />
        <div
          className="absolute -top-0.5 h-3 w-0.5 rounded bg-ink"
          style={{ left: `calc(${percent}% - 1px)` }}
          aria-hidden
        />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-ink-faint">
        <span>0%</span>
        <span>вероятность неявки</span>
        <span>100%</span>
      </div>
    </div>
  );
}

export function RiskPanel({
  risk,
  mlEnabled,
  compact,
}: {
  risk: RiskPrediction | null;
  mlEnabled: boolean;
  compact?: boolean;
}) {
  if (!mlEnabled || !risk) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
        <p className="text-xs font-semibold text-amber-900">Прогноз недоступен</p>
        <p className="mt-1 text-[11px] leading-relaxed text-amber-800">
          ML-модуль отключён или модель не загружена. Система не подставляет случайные значения — используйте
          исторические факты записи.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-line bg-slate-50/60 p-3">
        <div className="flex items-center justify-between">
          <RiskBadge level={risk.level} probability={risk.probability} />
          <span className="text-[10px] text-ink-faint">
            база {Math.round(risk.base_rate * 100)}% · модель {risk.model_version}
          </span>
        </div>
        <RiskGauge probability={risk.probability} threshold={risk.threshold} />
      </div>

      <div>
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
          Объясняющие факторы (топ-{risk.factors.length})
        </p>
        <FactorBars
          factors={risk.factors.map((factor) => ({
            label: factor.label,
            detail: factor.detail,
            contribution: factor.contribution,
            direction: factor.direction,
          }))}
        />
        <p className="mt-1.5 text-[10px] leading-relaxed text-ink-faint">
          Вклад рассчитан точно: для линейной модели это коэффициент × значение признака. Знак «+» повышает риск.
        </p>
      </div>

      {risk.action_simulation ? (
        <div className="rounded-lg border border-brand-100 bg-brand-50/60 p-2.5">
          <p className="text-[11px] font-semibold text-brand-900">Что если: {risk.action_simulation.label}</p>
          <p className="mt-0.5 text-[11px] text-brand-800">
            Риск снизится с {(risk.probability * 100).toFixed(0)}% до{' '}
            {(risk.action_simulation.probability * 100).toFixed(0)}% (
            {risk.action_simulation.delta_pp > 0 ? '+' : ''}
            {risk.action_simulation.delta_pp.toFixed(1)} п.п.)
          </p>
          <p className="mt-1 text-[10px] leading-relaxed text-brand-800/80">{risk.action_simulation.description}</p>
        </div>
      ) : null}

      {!compact ? (
        <>
          <div>
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
              Технические признаки (для проверки)
            </p>
            <div className="max-h-44 overflow-y-auto thin-scroll rounded-md border border-line">
              <table className="w-full text-[10px]">
                <thead className="bg-slate-50 text-ink-faint">
                  <tr>
                    <th className="px-2 py-1 text-left font-medium">Признак</th>
                    <th className="px-2 py-1 text-right font-medium">Значение</th>
                    <th className="px-2 py-1 text-right font-medium">Вклад</th>
                  </tr>
                </thead>
                <tbody>
                  {risk.contributions.slice(0, 12).map((item) => (
                    <tr key={item.name} className="border-t border-line-soft">
                      <td className="px-2 py-1 font-mono text-ink-soft">{item.name}</td>
                      <td className="px-2 py-1 text-right tabular text-ink-muted">{item.value.toFixed(2)}</td>
                      <td
                        className={cn(
                          'px-2 py-1 text-right tabular font-medium',
                          item.contribution > 0 ? 'text-rose-600' : 'text-emerald-600',
                        )}
                      >
                        {item.contribution > 0 ? '+' : ''}
                        {item.contribution.toFixed(3)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <p className="rounded-md bg-slate-50 p-2 text-[10px] leading-relaxed text-ink-muted">
            <span className="font-medium text-ink">Дисклеймер:</span> {risk.disclaimer}
          </p>
          <p className="text-[10px] text-ink-faint">
            Модель обучена: {formatDateRu(risk.trained_at)} · расчёт: {formatDateRu(risk.computed_at)}{' '}
            {formatTime(risk.computed_at)} · версия {risk.model_version}
          </p>
        </>
      ) : null}
    </div>
  );
}
