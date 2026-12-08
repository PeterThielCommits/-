'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from './providers';
import { Badge, Button, cn } from './ui';
import { CommandPalette } from './command-palette';
import { DemoTour } from './demo-tour';
import { formatDateRu, formatTime } from '@/lib/time';
import { ROLE_LABELS } from '@/core/config';

interface NavItem {
  href: string;
  key: string;
  label: string;
  icon: ReactNode;
  group: string;
}

const icon = (path: ReactNode) => (
  <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {path}
  </svg>
);

const NAV: NavItem[] = [
  {
    href: '/',
    key: 'nav.overview',
    label: 'Обзор',
    group: 'operations',
    icon: icon(
      <>
        <path d="M3 12l9-8 9 8" />
        <path d="M5 10v10h14V10" />
        <path d="M9 20v-6h6v6" />
      </>,
    ),
  },
  {
    href: '/appointments',
    key: 'nav.appointments',
    label: 'Записи и риски',
    group: 'operations',
    icon: icon(
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M8 3v4M16 3v4M3 10h18" />
        <path d="M8 15h3M8 18h6" />
      </>,
    ),
  },
  {
    href: '/forecast',
    key: 'nav.forecast',
    label: 'Прогноз на 7 дней',
    group: 'operations',
    icon: icon(
      <>
        <path d="M3 17l5-6 4 3 5-7 4 4" />
        <path d="M3 21h18" />
      </>,
    ),
  },
  {
    href: '/capacity',
    key: 'nav.capacity',
    label: 'Мощность и слоты',
    group: 'operations',
    icon: icon(
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </>,
    ),
  },
  {
    href: '/simulator',
    key: 'nav.simulator',
    label: 'Сценарии недели',
    group: 'decisions',
    icon: icon(
      <>
        <path d="M4 19V5M4 19h16" />
        <path d="M8 15l3-4 3 2 4-6" />
        <circle cx="18" cy="7" r="1.6" />
      </>,
    ),
  },
  {
    href: '/plan',
    key: 'nav.plan',
    label: 'План смен',
    group: 'decisions',
    icon: icon(
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M3 10h18M8 3v4M16 3v4" />
        <path d="M8 15h3M13 15h3" />
      </>,
    ),
  },
  {
    href: '/intelligence',
    key: 'nav.intelligence',
    label: 'Аналитика мощности',
    group: 'operations',
    icon: icon(
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </>,
    ),
  },
  {
    href: '/demand',
    key: 'nav.demand',
    label: 'Неудовлетворённый спрос',
    group: 'decisions',
    icon: icon(
      <>
        <path d="M4 20V10M10 20V4M16 20v-8M22 20H2" />
      </>,
    ),
  },
  {
    href: '/patient',
    key: 'nav.patient',
    label: 'Подтверждения пациентов',
    group: 'decisions',
    icon: icon(
      <>
        <path d="M4 5h16v11H8l-4 4z" />
        <path d="M8 10h8M8 13h5" />
      </>,
    ),
  },
  {
    href: '/recommendations',
    key: 'nav.recommendations',
    label: 'Рекомендации',
    group: 'decisions',
    icon: icon(
      <>
        <path d="M9 11l3 3 8-8" />
        <path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9" />
      </>,
    ),
  },
  {
    href: '/outreach',
    key: 'nav.outreach',
    label: 'Обзвон пациентов',
    group: 'decisions',
    icon: icon(
      <>
        <path d="M4 5c0 8 7 15 15 15l2-3-4-2-2 2c-3-1-6-4-7-7l2-2-2-4-3 1z" />
      </>,
    ),
  },
  {
    href: '/audit',
    key: 'nav.audit',
    label: 'Журнал аудита',
    group: 'governance',
    icon: icon(
      <>
        <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" />
        <path d="M9 12l2 2 4-4" />
      </>,
    ),
  },
  {
    href: '/report',
    key: 'nav.report',
    label: 'Отчёт недели',
    group: 'governance',
    icon: icon(
      <>
        <path d="M6 3h9l4 4v14H6z" />
        <path d="M9 12h7M9 16h5M9 8h4" />
      </>,
    ),
  },
  {
    href: '/model',
    key: 'nav.model',
    label: 'Статус модели',
    group: 'governance',
    icon: icon(
      <>
        <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
      </>,
    ),
  },
  {
    href: '/docs',
    key: 'nav.docs',
    label: 'API-контракт',
    group: 'governance',
    icon: icon(
      <>
        <path d="M4 5h16v14H4z" />
        <path d="M8 9h8M8 13h5" />
      </>,
    ),
  },
];

const GROUP_LABELS: Record<string, string> = {
  operations: 'Операции',
  decisions: 'Решения',
  governance: 'Управление',
};

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { meta, filters, role, setRole, lang, setLang, toasts, dismissToast, mlEnabled } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // ⌘K / Ctrl+K — командная палитра; «/» — быстрый поиск, когда фокус не в поле ввода.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((value) => !value);
        return;
      }
      if (event.key === '/' && !typing && !paletteOpen) {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const demoNow = meta?.platform.demo_now;

  return (
    <div className="flex min-h-screen">
      <a href="#main" className="skip-link">
        Перейти к содержимому
      </a>
      {/* ---------------------------------------------------------------- sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-line bg-surface transition-transform lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-700 text-sm font-bold text-white">
            MF
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight text-ink">MEDFLOW</p>
            <p className="truncate text-[10px] uppercase tracking-wider text-ink-faint">Intelligence</p>
          </div>
          <button
            type="button"
            className="ml-auto rounded-md p-1 text-ink-muted hover:bg-slate-100 lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Закрыть меню"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <nav className="thin-scroll flex-1 overflow-y-auto px-2 py-3" aria-label="Основная навигация">
          {['operations', 'decisions', 'governance'].map((group) => (
            <div key={group} className="mb-3">
              <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                {GROUP_LABELS[group]}
              </p>
              <ul className="space-y-0.5">
                {NAV.filter((item) => item.group === group).map((item) => {
                  const active = pathname === item.href || (item.href !== '/' && pathname.startsWith(item.href));
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={cn(
                          'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors',
                          active
                            ? 'bg-brand-50 text-brand-800 ring-1 ring-inset ring-brand-100'
                            : 'text-ink-soft hover:bg-slate-50',
                        )}
                        aria-current={active ? 'page' : undefined}
                      >
                        <span className={active ? 'text-brand-700' : 'text-ink-faint'}>{item.icon}</span>
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="space-y-2 border-t border-line px-3 py-3">
          <div className="rounded-lg bg-slate-50 px-2.5 py-2">
            <p className="text-[10px] uppercase tracking-wider text-ink-faint">Демо-срез</p>
            <p className="mt-0.5 text-xs font-medium text-ink">
              {demoNow ? `${formatDateRu(demoNow)}, ${formatTime(demoNow)}` : '—'}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-ink-muted">
              {meta?.platform.dataset_version ?? 'загрузка…'}
            </p>
          </div>
          <div className="flex flex-wrap gap-1">
            <Badge tone="brand" dot="bg-brand-500">
              Синтетика
            </Badge>
            <Badge tone={mlEnabled ? 'success' : 'warning'} dot={mlEnabled ? 'bg-emerald-500' : 'bg-amber-500'}>
              ML {mlEnabled ? 'вкл' : 'выкл'}
            </Badge>
          </div>
          <p className="text-[10px] leading-relaxed text-ink-faint">
            Только синтетические данные. Нет ФИО, ИИН и телефонов.
          </p>
        </div>
      </aside>

      {mobileOpen ? (
        <button
          type="button"
          aria-label="Закрыть меню"
          className="fixed inset-0 z-30 bg-ink/20 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      ) : null}

      {/* ------------------------------------------------------------------ main */}
      <div className="flex min-h-screen w-full flex-col lg:pl-64">
        <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
          <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 sm:px-5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-1.5 text-ink-muted hover:bg-slate-100 lg:hidden"
              aria-label="Открыть меню"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path d="M4 6h16M4 12h16M4 18h16" strokeLinecap="round" />
              </svg>
            </button>

            <div className="hidden items-center gap-2 text-xs text-ink-muted sm:flex">
              <span className="font-medium text-ink">MedLine Kazakhstan</span>
              <span className="text-ink-faint">·</span>
              <span>сеть амбулаторных клиник</span>
            </div>

            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <span className="hidden items-center gap-1.5 rounded-lg border border-line bg-slate-50 px-2 py-1 text-[11px] text-ink-muted md:flex">
                <span className="h-1.5 w-1.5 rounded-full bg-brand-500" aria-hidden />
                Фильтр: {filters.branch ? meta?.branches.find((b) => b.branch_id === filters.branch)?.name ?? filters.branch : 'вся сеть'}
                {filters.specialty ? ` · ${meta?.specialties.find((s) => s.code === filters.specialty)?.name ?? filters.specialty}` : ''}
              </span>

              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1.5 text-[11px] font-medium text-ink-soft hover:bg-slate-50"
                aria-haspopup="dialog"
                title="Поиск по платформе (⌘K)"
              >
                <svg className="h-3.5 w-3.5 text-ink-faint" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
                </svg>
                <span className="hidden sm:inline">Поиск</span>
                <kbd className="hidden rounded border border-line bg-slate-50 px-1 text-[10px] text-ink-faint md:inline">⌘K</kbd>
              </button>

              <DemoTour />

              <label className="sr-only" htmlFor="role-select">
                Роль
              </label>
              <select
                id="role-select"
                value={role}
                onChange={(event) => setRole(event.target.value as typeof role)}
                className="rounded-lg border border-line bg-surface px-2 py-1.5 text-[11px] font-medium text-ink-soft hover:bg-slate-50"
                title="Демонстрационная ролевая модель (RBAC)"
              >
                {(meta?.roles ?? []).map((item) => (
                  <option key={item.code} value={item.code}>
                    {ROLE_LABELS[item.code]?.ru ?? item.label}
                  </option>
                ))}
              </select>

              <div className="flex items-center rounded-lg border border-line bg-surface p-0.5" role="group" aria-label="Язык интерфейса">
                {(['ru', 'kz'] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setLang(code)}
                    className={cn(
                      'rounded-md px-1.5 py-1 text-[11px] font-semibold uppercase transition-colors',
                      lang === code ? 'bg-brand-50 text-brand-800' : 'text-ink-faint hover:text-ink',
                    )}
                    aria-pressed={lang === code}
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </header>

        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1440px] flex-1 px-3 py-4 focus:outline-none sm:px-5 sm:py-6">
          {children}
        </main>

        <footer className="mx-auto w-full max-w-[1440px] px-3 pb-6 pt-2 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[10px] text-ink-faint">
            <p>
              MEDFLOW INTELLIGENCE {meta?.platform.version ?? '1.0.0'} · API {meta?.platform.api_version ?? 'v1'} ·
              Демо-данные полностью синтетические
            </p>
            <p>
              Система поддержки операционных решений. Не медицинское изделие. Решение всегда принимает сотрудник.
            </p>
          </div>
        </footer>
      </div>

      {/* ---------------------------------------------------------------- toasts */}
      <div
        className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(92vw,380px)] flex-col gap-2"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={cn(
              'pointer-events-auto animate-fadeUp rounded-lg border p-3 shadow-pop',
              toast.tone === 'success' && 'border-emerald-200 bg-emerald-50 text-emerald-900',
              toast.tone === 'error' && 'border-rose-200 bg-rose-50 text-rose-900',
              toast.tone === 'info' && 'border-blue-200 bg-blue-50 text-blue-900',
            )}
            role="status"
          >
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold">{toast.title}</p>
                {toast.description ? (
                  <p className="mt-0.5 text-[11px] leading-relaxed opacity-90">{toast.description}</p>
                ) : null}
              </div>
              <Button variant="ghost" size="sm" onClick={() => dismissToast(toast.id)} aria-label="Скрыть">
                ×
              </Button>
            </div>
          </div>
        ))}
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
