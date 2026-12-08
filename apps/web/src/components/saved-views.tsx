'use client';

/**
 * Рабочие представления (сохранённые фильтры).
 *
 * Координатор каждый день смотрит одни и те же срезы: «моя смена», «Алматы, терапия, 14 дней»,
 * «вся сеть за месяц». Вместо повторной настройки фильтров — одно нажатие. Представления
 * хранятся локально (это персональные настройки, не данные клиники) и не содержат ничего, кроме
 * `branch/specialty/from/to`.
 *
 * Ссылка на представление копируется в буфер — её можно отправить коллеге: фильтры уже живут
 * в URL, поэтому «поделиться» не требует сервера.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from './providers';
import { Button, cn } from './ui';

const STORAGE_KEY = 'medflow.views.v1';
const MAX_VIEWS = 12;

interface SavedView {
  id: string;
  name: string;
  branch: string;
  specialty: string;
  from: string;
  to: string;
  createdAt: number;
}

function readViews(): SavedView[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as SavedView[]) : [];
    return Array.isArray(parsed) ? parsed.filter((item) => item && item.id && item.name) : [];
  } catch {
    return [];
  }
}

function writeViews(views: SavedView[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(views.slice(0, MAX_VIEWS)));
  } catch {
    /* приватный режим — просто не сохраняем */
  }
}

export function SavedViews() {
  const { filters, setFilters, meta, pushToast } = useApp();
  const [open, setOpen] = useState(false);
  const [views, setViews] = useState<SavedView[]>([]);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setViews(readViews());
  }, []);

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEscape);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => nameRef.current?.focus(), 30);
      return () => clearTimeout(timer);
    }
  }, [open]);

  const activeViewId = useMemo(() => {
    const match = views.find(
      (view) =>
        view.branch === filters.branch &&
        view.specialty === filters.specialty &&
        view.from === filters.from &&
        view.to === filters.to,
    );
    return match?.id ?? null;
  }, [filters.branch, filters.from, filters.specialty, filters.to, views]);

  const persist = useCallback((next: SavedView[]) => {
    setViews(next);
    writeViews(next);
  }, []);

  const save = () => {
    const trimmed = name.trim().slice(0, 40);
    if (!trimmed) return;
    const view: SavedView = {
      id: `view-${Date.now().toString(36)}`,
      name: trimmed,
      branch: filters.branch,
      specialty: filters.specialty,
      from: filters.from,
      to: filters.to,
      createdAt: Date.now(),
    };
    persist([view, ...views.filter((item) => item.name.toLowerCase() !== trimmed.toLowerCase())]);
    setName('');
    pushToast({ tone: 'success', title: 'Представление сохранено', description: trimmed });
  };

  const apply = (view: SavedView) => {
    setFilters({ branch: view.branch, specialty: view.specialty, from: view.from, to: view.to });
    setOpen(false);
    pushToast({ tone: 'info', title: 'Фильтры применены', description: view.name });
  };

  const remove = (id: string) => {
    persist(views.filter((item) => item.id !== id));
    setRenaming(null);
  };

  const share = async (view: SavedView) => {
    const params = new URLSearchParams();
    if (view.branch) params.set('branch', view.branch);
    if (view.specialty) params.set('specialty', view.specialty);
    params.set('from', view.from);
    params.set('to', view.to);
    const url = `${window.location.origin}${window.location.pathname}?${params.toString()}`;
    try {
      await navigator.clipboard.writeText(url);
      pushToast({ tone: 'success', title: 'Ссылка скопирована', description: 'Фильтры переданы в URL' });
    } catch {
      pushToast({
        tone: 'info',
        title: 'Скопируйте адрес из строки браузера',
        description: 'Буфер обмена недоступен в этом браузере',
      });
    }
  };

  return (
    <div className="relative" ref={containerRef}>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Сохранённые срезы фильтров"
      >
        Представления
        {activeViewId ? (
          <span className="ml-1 inline-flex h-1.5 w-1.5 rounded-full bg-brand-500" aria-hidden />
        ) : null}
      </Button>

      {open ? (
        <div
          role="dialog"
          aria-label="Рабочие представления"
          className="absolute right-0 z-30 mt-1 w-[min(92vw,340px)] rounded-xl border border-line bg-surface p-2 shadow-pop"
        >
          <div className="flex gap-1">
            <label className="sr-only" htmlFor="view-name">
              Название представления
            </label>
            <input
              id="view-name"
              ref={nameRef}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') save();
              }}
              placeholder="Название, например «Моя смена»"
              maxLength={40}
              className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1.5 text-xs text-ink"
            />
            <Button variant="primary" size="sm" onClick={save} disabled={!name.trim()}>
              Сохранить
            </Button>
          </div>

          <p className="mt-2 px-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
            Мои представления
          </p>

          {views.length === 0 ? (
            <p className="px-1 py-2 text-[11px] leading-relaxed text-ink-muted">
              Пока пусто. Настройте фильтры и сохраните срез — он появится здесь на любом устройстве
              в этом браузере.
            </p>
          ) : (
            <ul className="mt-1 max-h-56 space-y-0.5 overflow-y-auto">
              {views.map((view) => {
                const branchLabel = view.branch
                  ? meta?.branches.find((item) => item.branch_id === view.branch)?.name ?? view.branch
                  : 'Вся сеть';
                const specialtyLabel = view.specialty
                  ? meta?.specialties.find((item) => item.code === view.specialty)?.name ?? view.specialty
                  : 'все специальности';
                const isActive = view.id === activeViewId;
                return (
                  <li key={view.id}>
                    <div
                      className={cn(
                        'flex items-center gap-1 rounded-lg px-1.5 py-1',
                        isActive ? 'bg-brand-50' : 'hover:bg-slate-50',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => apply(view)}
                        className="min-w-0 flex-1 text-left"
                        aria-current={isActive ? 'true' : undefined}
                      >
                        <span className="block truncate text-xs font-medium text-ink">{view.name}</span>
                        <span className="block truncate text-[10px] text-ink-muted">
                          {branchLabel} · {specialtyLabel} · {view.from} → {view.to}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void share(view)}
                        className="rounded p-1 text-[10px] text-ink-muted hover:bg-slate-100"
                        title="Скопировать ссылку на срез"
                        aria-label={`Скопировать ссылку на представление ${view.name}`}
                      >
                        ⧉
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenaming(renaming === view.id ? null : view.id)}
                        className="rounded p-1 text-[10px] text-ink-muted hover:bg-slate-100"
                        title="Удалить представление"
                        aria-label={`Удалить представление ${view.name}`}
                        aria-expanded={renaming === view.id}
                      >
                        ×
                      </button>
                    </div>
                    {renaming === view.id ? (
                      <div className="mt-1 flex items-center gap-1 rounded-lg bg-rose-50 px-2 py-1.5">
                        <span className="flex-1 text-[10.5px] text-rose-900">Удалить «{view.name}»?</span>
                        <Button variant="danger" size="sm" onClick={() => remove(view.id)}>
                          Удалить
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setRenaming(null)}>
                          Отмена
                        </Button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          <p className="mt-2 border-t border-line-soft px-1 pt-1.5 text-[10px] leading-relaxed text-ink-faint">
            Представления хранятся в браузере и содержат только параметры фильтров.
          </p>
        </div>
      ) : null}
    </div>
  );
}
