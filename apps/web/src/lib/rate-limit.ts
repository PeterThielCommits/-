/**
 * Ограничитель частоты на скользящем окне (sliding window).
 *
 * Зачем свой, а не библиотека: правило нужно крошечное, детерминированное и тестируемое,
 * без внешнего Redis в демо-контуре. Состояние живёт в памяти процесса — это осознанный
 * компромисс: для одного инстанса (демо, пилот) этого достаточно, а при горизонтальном
 * масштабировании лимитер заменяется на общий (Redis/Upstash) без изменения интерфейса.
 *
 * Ключевое свойство: память не растёт бесконечно. При переполнении таблицы ключей
 * выбрасывается самый старый ключ — «горячие» клиенты сохраняют своё окно.
 */

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Сколько миллисекунд ждать до освобождения места (0, если запрос разрешён). */
  retryAfterMs: number;
  resetAtMs: number;
}

export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    readonly maxKeys = 5000,
  ) {
    if (limit < 1) throw new Error('limit must be >= 1');
    if (windowMs < 1) throw new Error('windowMs must be >= 1');
  }

  /** Регистрирует попытку и сообщает, разрешена ли она. */
  consume(key: string, now: number = Date.now()): RateLimitDecision {
    const windowStart = now - this.windowMs;
    const previous = this.hits.get(key) ?? [];
    // Окно скользящее: храним только отметки внутри текущего интервала.
    const fresh = previous.filter((stamp) => stamp > windowStart);

    if (fresh.length >= this.limit) {
      const oldest = fresh[0] ?? now;
      const retryAfterMs = Math.max(1, oldest + this.windowMs - now);
      this.hits.set(key, fresh);
      return {
        allowed: false,
        limit: this.limit,
        remaining: 0,
        retryAfterMs,
        resetAtMs: oldest + this.windowMs,
      };
    }

    fresh.push(now);
    this.touch(key, fresh);
    return {
      allowed: true,
      limit: this.limit,
      remaining: this.limit - fresh.length,
      retryAfterMs: 0,
      resetAtMs: fresh[0] + this.windowMs,
    };
  }

  /** Только читает состояние, не расходуя попытку (для диагностики и заголовков). */
  peek(key: string, now: number = Date.now()): RateLimitDecision {
    const windowStart = now - this.windowMs;
    const fresh = (this.hits.get(key) ?? []).filter((stamp) => stamp > windowStart);
    if (fresh.length === 0) {
      return { allowed: true, limit: this.limit, remaining: this.limit, retryAfterMs: 0, resetAtMs: now + this.windowMs };
    }
    const allowed = fresh.length < this.limit;
    return {
      allowed,
      limit: this.limit,
      remaining: Math.max(0, this.limit - fresh.length),
      retryAfterMs: allowed ? 0 : Math.max(1, fresh[0] + this.windowMs - now),
      resetAtMs: fresh[0] + this.windowMs,
    };
  }

  reset(key?: string) {
    if (key === undefined) this.hits.clear();
    else this.hits.delete(key);
  }

  get size() {
    return this.hits.size;
  }

  private touch(key: string, timestamps: number[]) {
    // Переустановка ключа двигает его в конец Map-порядка — так «старые» ключи
    // оказываются первыми и первыми же вытесняются.
    this.hits.delete(key);
    this.hits.set(key, timestamps);
    while (this.hits.size > this.maxKeys) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey === undefined) break;
      this.hits.delete(oldestKey);
    }
  }
}

/** Лимит на запросы, меняющие состояние: 30 в минуту на клиента и маршрут. */
export const WRITE_LIMIT = 30;
export const WRITE_WINDOW_MS = 60_000;
