'use client';

import { useApp } from './providers';
import { Badge, Button, cn } from './ui';
import { SavedViews } from './saved-views';

/**
 * Sticky, network-wide filter bar: branch → specialty → period.
 * Every widget on a page is driven by this single state.
 */
export function FiltersBar({
  showPeriod = true,
  extra,
  className,
}: {
  showPeriod?: boolean;
  extra?: React.ReactNode;
  className?: string;
}) {
  const { meta, filters, setFilters, resetFilters, setPeriodDays, metaLoading } = useApp();

  const days =
    filters.from && filters.to
      ? Math.round(
          (Date.parse(`${filters.to}T00:00:00Z`) - Date.parse(`${filters.from}T00:00:00Z`)) / 86_400_000,
        ) + 1
      : null;

  const presets: Array<{ label: string; value: number | 'all'; active: boolean }> = [
    { label: '7 дней', value: 7, active: days === 7 },
    { label: '14 дней', value: 14, active: days === 14 },
    { label: '30 дней', value: 30, active: days === 30 },
    { label: 'Весь период', value: 'all', active: days !== null && days > 30 },
  ];

  return (
    <div className={cn('card sticky top-[52px] z-10 mb-4 px-3 py-2.5', className)}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-[160px] flex-1 flex-col gap-1 sm:max-w-[240px]">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">Филиал</span>
          <select
            value={filters.branch}
            disabled={metaLoading}
            onChange={(event) => setFilters({ branch: event.target.value })}
            className="w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-xs text-ink hover:bg-slate-50"
          >
            <option value="">Вся сеть</option>
            {(meta?.branches ?? []).map((branch) => (
              <option key={branch.branch_id} value={branch.branch_id}>
                {branch.name} · {branch.city}
              </option>
            ))}
          </select>
        </label>

        <label className="flex min-w-[150px] flex-1 flex-col gap-1 sm:max-w-[210px]">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">Специальность</span>
          <select
            value={filters.specialty}
            disabled={metaLoading}
            onChange={(event) => setFilters({ specialty: event.target.value })}
            className="w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-xs text-ink hover:bg-slate-50"
          >
            <option value="">Все специальности</option>
            {(meta?.specialties ?? []).map((specialty) => (
              <option key={specialty.code} value={specialty.code}>
                {specialty.name}
              </option>
            ))}
          </select>
        </label>

        {showPeriod ? (
          <>
            <div className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">Период</span>
              <div className="flex flex-wrap items-center gap-1">
                {presets.map((preset) => (
                  <button
                    key={String(preset.value)}
                    type="button"
                    onClick={() => setPeriodDays(preset.value)}
                    className={cn(
                      'rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors',
                      preset.active
                        ? 'border-brand-200 bg-brand-50 text-brand-800'
                        : 'border-line bg-surface text-ink-muted hover:bg-slate-50',
                    )}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">С даты</span>
              <input
                type="date"
                value={filters.from}
                min={meta?.filters.min_date}
                max={filters.to}
                onChange={(event) => setFilters({ from: event.target.value })}
                className="rounded-lg border border-line bg-surface px-2 py-1.5 text-xs text-ink"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-ink-faint">По дату</span>
              <input
                type="date"
                value={filters.to}
                min={filters.from}
                max={meta?.filters.max_date}
                onChange={(event) => setFilters({ to: event.target.value })}
                className="rounded-lg border border-line bg-surface px-2 py-1.5 text-xs text-ink"
              />
            </label>
          </>
        ) : null}

        <div className="ml-auto flex items-center gap-2">
          {extra}
          <SavedViews />
          <Button variant="ghost" size="sm" onClick={resetFilters} title="Сбросить все фильтры">
            Сбросить
          </Button>
        </div>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-line-soft pt-1.5">
        <Badge tone="neutral">
          {filters.branch ? meta?.branches.find((b) => b.branch_id === filters.branch)?.name : 'Вся сеть'}
        </Badge>
        <Badge tone="neutral">
          {filters.specialty
            ? meta?.specialties.find((s) => s.code === filters.specialty)?.name
            : 'Все специальности'}
        </Badge>
        {showPeriod ? (
          <Badge tone="neutral">
            {filters.from} → {filters.to} {days ? `· ${days} дн.` : ''}
          </Badge>
        ) : null}
        <span className="ml-auto text-[10px] text-ink-faint">
          Фильтры применяются ко всем виджетам страницы
        </span>
      </div>
    </div>
  );
}
