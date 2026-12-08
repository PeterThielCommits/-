'use client';

/**
 * Командная палитра (⌘K / Ctrl+K).
 *
 * Зачем: у координатора нет времени ходить по меню. Одно поле ищет экраны, действия, записи,
 * заявки листа ожидания, рекомендации, филиалы и специальности — и сразу открывает нужное.
 *
 * Доступность: диалог с `aria-modal`, поле ввода связано с `listbox` через
 * `aria-activedescendant`, навигация стрелками, Enter/Esc, фокус возвращается на элемент,
 * с которого палитру открыли.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet, apiPost } from '@/lib/client';
import type { SearchItem, SearchResponse } from '@/core/search';
import { Badge, Spinner, cn } from './ui';
import { useApp } from './providers';

const RECENT_KEY = 'medflow.recent.v1';

function readRecent(): SearchItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SearchItem[];
    return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
  } catch {
    return [];
  }
}

function pushRecent(item: SearchItem): void {
  if (typeof window === 'undefined') return;
  try {
    const current = readRecent().filter((entry) => entry.id !== item.id);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify([item, ...current].slice(0, 6)));
  } catch {
    /* приватный режим браузера — просто не сохраняем */
  }
}

const TYPE_ICONS: Record<string, string> = {
  action: '⚡',
  screen: '▤',
  appointment: '📅',
  waitlist: '⏳',
  recommendation: '✓',
  branch: '⌂',
  specialty: '✚',
};

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const { pushToast, canDo } = useApp();
  const [query, setQuery] = useState('');
  const [data, setData] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<SearchItem[]>([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const requestId = useRef(0);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    setRecent(readRecent());
    setActive(0);
    const timer = setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      clearTimeout(timer);
      returnFocusRef.current?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const current = ++requestId.current;
    setLoading(true);
    const timer = setTimeout(() => {
      apiGet<SearchResponse>('/search', { q: query })
        .then((result) => {
          if (current !== requestId.current) return;
          setData(result);
          setActive(0);
        })
        .catch(() => {
          if (current !== requestId.current) return;
          setData(null);
        })
        .finally(() => {
          if (current === requestId.current) setLoading(false);
        });
    }, query ? 140 : 0);
    return () => clearTimeout(timer);
  }, [open, query]);

  const groups = data?.groups ?? [];
  const flat: SearchItem[] = useMemo(() => groups.flatMap((group) => group.items), [groups]);

  const localActions: SearchItem[] = useMemo(() => {
    const actions: SearchItem[] = [];
    if (canDo('view.recommendations')) {
      actions.push({
        id: 'local:generate',
        type: 'action',
        title: 'Сформировать рекомендации',
        subtitle: 'Проверить слоты листа ожидания и получить предложения',
        href: '#generate',
        badge: 'Действие',
      });
    }
    if (recent.length) {
      actions.push({
        id: 'local:clear-recent',
        type: 'action',
        title: 'Очистить недавние',
        subtitle: 'Убрать историю переходов из палитры',
        href: '#clear-recent',
        badge: 'Палитра',
      });
    }
    return actions;
  }, [canDo, recent.length]);

  const allItems = useMemo(() => [...localActions, ...flat], [localActions, flat]);

  const runItem = useCallback(
    async (item: SearchItem) => {
      if (item.id === 'local:clear-recent') {
        window.localStorage.removeItem(RECENT_KEY);
        setRecent([]);
        return;
      }
      if (item.id === 'local:generate') {
        setBusy(true);
        try {
          const result = await apiPost<{ created: number }>('/recommendations/generate', { limit: 8 });
          pushToast({
            tone: 'success',
            title: 'Предложения готовы',
            description: `Сформировано ${result.created}. Ни одно изменение не применено без подтверждения.`,
          });
          onClose();
          router.push('/recommendations');
        } catch (error) {
          pushToast({
            tone: 'error',
            title: 'Не удалось сформировать рекомендации',
            description: error instanceof Error ? error.message : 'Неизвестная ошибка',
          });
        } finally {
          setBusy(false);
        }
        return;
      }

      pushRecent(item);
      onClose();
      if (item.href.startsWith('/api/')) {
        window.location.href = item.href;
        return;
      }
      router.push(item.href);
    },
    [onClose, pushToast, router],
  );

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === 'ArrowDown' || (event.key === 'Tab' && !event.shiftKey)) {
      event.preventDefault();
      setActive((index) => (allItems.length ? (index + 1) % allItems.length : 0));
      return;
    }
    if (event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey)) {
      event.preventDefault();
      setActive((index) => (allItems.length ? (index - 1 + allItems.length) % allItems.length : 0));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const item = allItems[active];
      if (item) void runItem(item);
    }
  };

  if (!open) return null;

  let cursor = localActions.length;
  const activeId = allItems[active] ? `${listId}-opt-${active}` : undefined;

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-ink/30 px-3 pt-[8vh] backdrop-blur-sm">
      <button
        type="button"
        aria-label="Закрыть поиск"
        className="absolute inset-0 cursor-default"
        onClick={onClose}
        tabIndex={-1}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Командная палитра: поиск по платформе"
        className="relative z-10 w-full max-w-2xl overflow-hidden rounded-xl border border-line bg-surface shadow-pop"
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <svg className="h-4 w-4 text-ink-faint" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Запись, пациент, заявка, экран или действие…"
            className="w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={activeId}
            autoComplete="off"
            spellCheck={false}
          />
          {loading ? <Spinner className="h-3.5 w-3.5" /> : null}
          <kbd className="hidden rounded border border-line bg-slate-50 px-1.5 py-0.5 text-[10px] text-ink-faint sm:block">
            Esc
          </kbd>
        </div>

        <div
          id={listId}
          role="listbox"
          aria-label="Результаты поиска"
          className="thin-scroll max-h-[58vh] overflow-y-auto p-1.5"
        >
          {localActions.length > 0 ? (
            <div className="mb-1">
              <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                {query ? 'Действия' : 'Действия'}
              </p>
              {localActions.map((item) => {
                const index = cursor++;
                return (
                  <button
                    key={item.id}
                    id={`${listId}-opt-${index}`}
                    role="option"
                    aria-selected={active === index}
                    type="button"
                    onMouseEnter={() => setActive(index)}
                    onClick={() => void runItem(item)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left',
                      active === index ? 'bg-brand-50' : 'hover:bg-slate-50',
                    )}
                  >
                    <span aria-hidden className="text-sm">
                      {busy && item.id === 'local:generate' ? '…' : TYPE_ICONS[item.type]}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-ink">{item.title}</span>
                      <span className="block truncate text-[10.5px] text-ink-muted">{item.subtitle}</span>
                    </span>
                    {item.badge ? <Badge tone="neutral">{item.badge}</Badge> : null}
                  </button>
                );
              })}
            </div>
          ) : null}

          {!query && recent.length > 0 ? (
            <div className="mb-1">
              <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">Недавние</p>
              {recent.map((item) => {
                const index = cursor++;
                return (
                  <button
                    key={`recent-${item.id}`}
                    id={`${listId}-opt-${index}`}
                    role="option"
                    aria-selected={active === index}
                    type="button"
                    onMouseEnter={() => setActive(index)}
                    onClick={() => void runItem(item)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left',
                      active === index ? 'bg-brand-50' : 'hover:bg-slate-50',
                    )}
                  >
                    <span aria-hidden className="text-sm">↺</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-ink">{item.title}</span>
                      <span className="block truncate text-[10.5px] text-ink-muted">{item.subtitle}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {groups.map((group) => (
            <div key={group.type} className="mb-1">
              <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                {group.label}
              </p>
              {group.items.map((item) => {
                const index = cursor++;
                return (
                  <button
                    key={item.id}
                    id={`${listId}-opt-${index}`}
                    role="option"
                    aria-selected={active === index}
                    type="button"
                    onMouseEnter={() => setActive(index)}
                    onClick={() => void runItem(item)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left',
                      active === index ? 'bg-brand-50' : 'hover:bg-slate-50',
                    )}
                  >
                    <span aria-hidden className="text-sm">{TYPE_ICONS[item.type] ?? '•'}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-ink">{item.title}</span>
                      <span className="block truncate text-[10.5px] text-ink-muted">{item.subtitle}</span>
                    </span>
                    {item.badge ? <Badge tone="neutral">{item.badge}</Badge> : null}
                  </button>
                );
              })}
            </div>
          ))}

          {!loading && query && groups.length === 0 ? (
            <div className="px-3 py-6 text-center">
              <p className="text-xs font-medium text-ink">Ничего не найдено по запросу «{query}»</p>
              <p className="mt-1 text-[11px] text-ink-muted">
                Попробуйте номер записи (APT-…), пациента (PAT-…), заявки (WL-…) или название экрана.
              </p>
              <div className="mt-2 flex flex-wrap justify-center gap-1">
                {(data?.suggestions ?? []).slice(0, 4).map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => setQuery(suggestion)}
                    className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[10.5px] text-ink-muted hover:bg-slate-50"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line bg-slate-50/60 px-3 py-1.5 text-[10px] text-ink-faint">
          <span className="flex items-center gap-2">
            <kbd className="rounded border border-line bg-surface px-1">↑</kbd>
            <kbd className="rounded border border-line bg-surface px-1">↓</kbd>
            навигация
            <kbd className="rounded border border-line bg-surface px-1">Enter</kbd>
            открыть
          </span>
          <span>
            {data ? `${data.total} результатов · ${data.took_ms} мс` : loading ? 'поиск…' : 'быстрый переход'}
          </span>
        </div>
      </div>
    </div>
  );
}
