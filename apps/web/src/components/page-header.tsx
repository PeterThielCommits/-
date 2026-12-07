'use client';

import type { ReactNode } from 'react';
import { useApp } from './providers';
import { Badge } from './ui';
import { formatDateRu, formatTime } from '@/lib/time';

export function PageHeader({
  title,
  description,
  actions,
  badge,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  badge?: ReactNode;
  children?: ReactNode;
}) {
  const { meta, mlEnabled } = useApp();
  const demoNow = meta?.platform.demo_now;

  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-ink sm:text-2xl">{title}</h1>
            {badge}
            <Badge tone={mlEnabled ? 'brand' : 'warning'} dot={mlEnabled ? 'bg-brand-500' : 'bg-amber-500'}>
              {mlEnabled ? 'ML активна' : 'ML отключена'}
            </Badge>
          </div>
          {description ? (
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-ink-muted sm:text-[13px]">{description}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {demoNow ? (
            <span className="hidden items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1 text-[11px] text-ink-muted sm:flex">
              <span className="h-1.5 w-1.5 rounded-full bg-brand-500" aria-hidden />
              Срез данных: {formatDateRu(demoNow)} {formatTime(demoNow)}
            </span>
          ) : null}
          {actions}
        </div>
      </div>
      {children ? <div className="mt-3">{children}</div> : null}
    </div>
  );
}
