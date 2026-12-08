'use client';

/**
 * Design-system primitives. Compact, accessible and shared across all screens so that
 * loading / empty / error states and status semantics stay consistent.
 */

import clsx from 'clsx';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useEffect } from 'react';

export const cn = (...values: Array<string | false | null | undefined>) => clsx(values);

/* ----------------------------------------------------------------------- layout --- */

export function Card({
  children,
  className,
  as: Tag = 'div',
}: {
  children: ReactNode;
  className?: string;
  as?: 'div' | 'section' | 'article';
}) {
  return <Tag className={cn('card', className)}>{children}</Tag>;
}

export function SectionCard({
  title,
  subtitle,
  action,
  children,
  className,
  contentClassName,
  id,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  id?: string;
}) {
  return (
    <Card className={className} as="section">
      <div id={id} className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft px-4 py-3 sm:px-5">
        <div className="min-w-0">
          <h2 className="section-title">{title}</h2>
          {subtitle ? <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">{subtitle}</p> : null}
        </div>
        {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
      </div>
      <div className={cn('card-pad', contentClassName)}>{children}</div>
    </Card>
  );
}

/* ------------------------------------------------------------------------ atoms --- */

type BadgeTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info';

const badgeTones: Record<BadgeTone, string> = {
  neutral: 'bg-slate-100 text-ink-soft ring-slate-200',
  brand: 'bg-brand-50 text-brand-800 ring-brand-200',
  success: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  warning: 'bg-amber-50 text-amber-900 ring-amber-200',
  danger: 'bg-rose-50 text-rose-800 ring-rose-200',
  info: 'bg-blue-50 text-blue-800 ring-blue-200',
};

export function Badge({
  children,
  tone = 'neutral',
  className,
  dot,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
  dot?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset',
        badgeTones[tone],
        className,
      )}
    >
      {dot ? <span className={cn('h-1.5 w-1.5 rounded-full', dot)} aria-hidden /> : null}
      {children}
    </span>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 disabled:bg-brand-300',
  secondary: 'border border-line bg-surface text-ink-soft hover:bg-slate-50',
  ghost: 'text-ink-muted hover:bg-slate-100 hover:text-ink',
  danger: 'bg-rose-600 text-white hover:bg-rose-700 disabled:bg-rose-300',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-emerald-300',
};

export function Button({
  children,
  variant = 'secondary',
  size = 'md',
  loading,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  loading?: boolean;
}) {
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-70',
        size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-2 text-sm',
        buttonVariants[variant],
        className,
      )}
    >
      {loading ? <Spinner className="h-3.5 w-3.5" /> : null}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cn('h-4 w-4 animate-spin', className)} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
      <path className="opacity-90" d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('skeleton', className)} aria-hidden />;
}

export function SkeletonCard({ rows = 3 }: { rows?: number }) {
  return (
    <div className="card card-pad space-y-3" aria-busy="true" aria-label="Загрузка данных">
      <Skeleton className="h-4 w-1/3" />
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} className={index === rows - 1 ? 'h-3 w-2/3' : 'h-3 w-full'} />
      ))}
    </div>
  );
}

export function ProgressBar({
  value,
  tone = 'brand',
  className,
  label,
}: {
  value: number | null;
  tone?: 'brand' | 'warning' | 'danger' | 'neutral';
  className?: string;
  label?: string;
}) {
  const percent = value === null ? 0 : Math.max(0, Math.min(100, Math.round(value * 100)));
  const colors = {
    brand: 'bg-brand-600',
    warning: 'bg-amber-500',
    danger: 'bg-rose-500',
    neutral: 'bg-slate-300',
  };
  return (
    <div className={cn('w-full', className)}>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-line-soft">
        <div
          className={cn('h-full rounded-full transition-all duration-500', colors[tone])}
          style={{ width: `${percent}%` }}
          role="progressbar"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={label}
        />
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------- feedback --- */

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line px-6 py-10 text-center">
      <div className="text-2xl" aria-hidden>
        {icon ?? '🗂️'}
      </div>
      <p className="text-sm font-medium text-ink">{title}</p>
      {description ? <p className="max-w-md text-xs leading-relaxed text-ink-muted">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  message,
  code,
  onRetry,
  compact,
}: {
  message: string;
  code?: string;
  onRetry?: () => void;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        'rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900',
        compact && 'p-3 text-xs',
      )}
      role="alert"
    >
      <div className="flex items-start gap-2">
        <span aria-hidden className="mt-0.5 text-base">
          ⚠️
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">Не удалось загрузить данные</p>
          <p className="mt-1 break-words text-xs leading-relaxed text-rose-800">{message}</p>
          {code ? <p className="mt-1 font-mono text-[10px] uppercase tracking-wide text-rose-500">{code}</p> : null}
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="mt-2 rounded-md border border-rose-300 bg-white px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-100"
            >
              Повторить запрос
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function InfoHint({ text }: { text: string }) {
  return (
    <span
      title={text}
      aria-label={text}
      className="inline-flex h-4 w-4 cursor-help items-center justify-center rounded-full border border-line bg-slate-50 text-[10px] font-semibold text-ink-muted"
    >
      ?
    </span>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  ariaLabel,
}: {
  options: Array<{ value: T; label: string; count?: number }>;
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  ariaLabel?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-line bg-slate-50 p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.value}
          role="tab"
          type="button"
          aria-selected={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            'rounded-md font-medium transition-colors',
            size === 'sm' ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs',
            value === option.value ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted hover:text-ink',
          )}
        >
          {option.label}
          {typeof option.count === 'number' ? (
            <span className={cn('ml-1', value === option.value ? 'text-ink-muted' : 'text-ink-faint')}>
              {option.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------------ drawer --- */

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = 'max-w-xl',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    if (open) document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Детали'}>
      <button
        type="button"
        aria-label="Закрыть"
        onClick={onClose}
        className="absolute inset-0 bg-ink/30 backdrop-blur-[1px]"
      />
      <div className={cn('relative flex h-full w-full flex-col bg-surface shadow-pop animate-fadeUp', width)}>
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-tight text-ink">{title}</h2>
            {subtitle ? <p className="mt-1 text-xs text-ink-muted">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-ink-muted hover:bg-slate-100 hover:text-ink"
            aria-label="Закрыть панель"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className="thin-scroll flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="border-t border-line bg-slate-50 px-5 py-3">{footer}</div> : null}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------- typography - */

export function Stat({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: 'default' | 'good' | 'warn' | 'bad';
}) {
  const tones = {
    default: 'text-ink',
    good: 'text-emerald-700',
    warn: 'text-amber-700',
    bad: 'text-rose-700',
  };
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-ink-faint">{label}</p>
      <p className={cn('mt-0.5 text-lg font-semibold tabular', tones[tone])}>{value}</p>
      {hint ? <p className="mt-0.5 text-[11px] text-ink-muted">{hint}</p> : null}
    </div>
  );
}

export function KeyValue({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line-soft py-1.5 last:border-0">
      <span className="text-xs text-ink-muted">{label}</span>
      <span className={cn('text-right text-xs font-medium text-ink', mono && 'break-all font-mono text-[11px]')}>
        {value}
      </span>
    </div>
  );
}

/* --------------------------------------------------------------- metric card --- */

/**
 * Lightweight metric tile for screens where a KPI is not a database ratio
 * (forecast accuracy, capacity, recommender effects). Every tile carries a plain-language
 * hint so a business user knows what the number means and where it came from.
 */
export function MetricCard({
  label,
  value,
  unit,
  hint,
  tone = 'neutral',
  icon,
  trend,
  bar,
  className,
}: {
  label: string;
  value: ReactNode;
  unit?: ReactNode;
  hint?: string;
  tone?: 'neutral' | 'brand' | 'good' | 'warn' | 'bad';
  icon?: ReactNode;
  trend?: { label: string; direction: 'up' | 'down' | 'flat' };
  bar?: { value: number; label?: string } | null;
  className?: string;
}) {
  const accents = {
    neutral: 'text-ink',
    brand: 'text-brand-700',
    good: 'text-emerald-700',
    warn: 'text-amber-700',
    bad: 'text-rose-700',
  };
  const toneByDirection: Record<'up' | 'down' | 'flat', 'success' | 'warning' | 'neutral'> = {
    up: 'success',
    down: 'warning',
    flat: 'neutral',
  };
  return (
    <Card className={cn('card-pad transition-shadow hover:shadow-pop', className)}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-ink-faint">
            {icon ? <span aria-hidden>{icon}</span> : null}
            {label}
            {hint ? <InfoHint text={hint} /> : null}
          </p>
          <p className={cn('mt-1 text-2xl font-semibold tracking-tight tabular', accents[tone])}>{value}</p>
          {unit ? <p className="mt-0.5 text-[11px] text-ink-muted">{unit}</p> : null}
        </div>
        {trend ? (
          <Badge tone={toneByDirection[trend.direction]} className="shrink-0">
            {trend.direction === 'up' ? '▲' : trend.direction === 'down' ? '▼' : '='} {trend.label}
          </Badge>
        ) : null}
      </div>
      {bar ? <ProgressBar value={bar.value} className="mt-2" label={bar.label ?? label} /> : null}
      {hint ? <p className="mt-2 line-clamp-3 text-[10px] leading-snug text-ink-faint">{hint}</p> : null}
    </Card>
  );
}

/* ------------------------------------------------------------------ bar list --- */

export function BarList({
  items,
  unit,
  tone = 'brand',
  emptyLabel = 'Нет данных за выбранный период',
}: {
  items: Array<{ label: string; value: number; detail?: string; hint?: string }>;
  unit?: string;
  tone?: 'brand' | 'warning' | 'danger';
  emptyLabel?: string;
}) {
  if (items.length === 0) {
    return <p className="py-3 text-center text-[11px] text-ink-faint">{emptyLabel}</p>;
  }
  const max = Math.max(...items.map((item) => item.value), 1);
  return (
    <ul className="space-y-2">
      {items.map((item) => (
        <li key={item.label} title={item.hint}>
          <div className="flex items-baseline justify-between gap-2 text-[11px]">
            <span className="truncate font-medium text-ink-soft">{item.label}</span>
            <span className="shrink-0 tabular text-ink-muted">
              {item.value.toLocaleString('ru-RU')}
              {unit ? <span className="ml-1 text-[10px] text-ink-faint">{unit}</span> : null}
            </span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-line-soft">
            <div
              className={cn(
                'h-full rounded-full',
                tone === 'danger' ? 'bg-rose-400' : tone === 'warning' ? 'bg-amber-400' : 'bg-brand-500',
              )}
              style={{ width: `${Math.max(2, Math.round((item.value / max) * 100))}%` }}
            />
          </div>
          {item.detail ? <p className="mt-0.5 text-[10px] text-ink-faint">{item.detail}</p> : null}
        </li>
      ))}
    </ul>
  );
}

/* ---------------------------------------------------------------- print button --- */

/** Browser print / "Save as PDF". Uses print CSS so the report stays vector and selectable. */
export function PrintButton({ label = 'Печать / PDF' }: { label?: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        if (typeof window !== 'undefined') window.print();
      }}
      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-soft hover:bg-slate-50 no-print"
    >
      <span aria-hidden>🖨</span>
      {label}
    </button>
  );
}
