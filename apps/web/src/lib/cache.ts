/**
 * TTL-кеш для тяжёлых read-запросов.
 *
 * Правила (из требований к платформе):
 *  • TTL никогда не превышает 3 секунд — данные в клинике считаются «живыми»;
 *  • кеш живёт в памяти процесса и сбрасывается при любой мутации (решение, обзвон, сид,
 *    переключение ML), поэтому пользователь не видит устаревшее состояние после своего действия;
 *  • ключ включает фильтры, поэтому разные срезы не смешиваются.
 *
 * Что кешируется: только дорогие агрегаты (проверки целостности ~1 с). KPI и списки читаются
 * напрямую, чтобы демонстрация «действие → сразу видно результат» работала без задержек.
 */

export const MAX_TTL_MS = 3_000;

interface Entry<T> {
  value: T;
  expires: number;
  hits: number;
}

const store = new Map<string, Entry<unknown>>();

export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = store.get(key) as Entry<T> | undefined;
  if (hit && hit.expires > now) {
    hit.hits += 1;
    return hit.value;
  }
  const value = await load();
  store.set(key, { value, expires: now + Math.min(ttlMs, MAX_TTL_MS), hits: 0 });
  return value;
}

/** Сброс кеша: без аргумента — весь, со строкой — по префиксу ключа. */
export function invalidateCache(prefix?: string): number {
  if (!prefix) {
    const size = store.size;
    store.clear();
    return size;
  }
  let removed = 0;
  for (const key of [...store.keys()]) {
    if (key.startsWith(prefix)) {
      store.delete(key);
      removed += 1;
    }
  }
  return removed;
}

export function cacheStats(): { entries: number; keys: string[] } {
  const now = Date.now();
  for (const [key, entry] of [...store.entries()]) {
    if (entry.expires <= now) store.delete(key);
  }
  return { entries: store.size, keys: [...store.keys()] };
}
