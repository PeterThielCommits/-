import { describe, expect, it } from 'vitest';
import { SlidingWindowLimiter } from '../src/lib/rate-limit';

/**
 * Лимитер — защитный механизм, поэтому его поведение должно быть очевидным:
 * ровно N запросов в окне, честный Retry-After, независимые клиенты и никакой утечки памяти.
 */

describe('SlidingWindowLimiter', () => {
  it('пропускает ровно N запросов в окне и блокирует N+1', () => {
    const limiter = new SlidingWindowLimiter(3, 1000);
    const t = 1_000_000;
    expect(limiter.consume('ip', t).allowed).toBe(true);
    expect(limiter.consume('ip', t + 10).allowed).toBe(true);
    const third = limiter.consume('ip', t + 20);
    expect(third.allowed).toBe(true);
    expect(third.remaining).toBe(0);

    const blocked = limiter.consume('ip', t + 30);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);
  });

  it('возвращает корректный Retry-After: окно скользит по времени', () => {
    const limiter = new SlidingWindowLimiter(1, 1000);
    const t = 5_000;
    limiter.consume('ip', t);
    const blocked = limiter.consume('ip', t + 400);
    expect(blocked.retryAfterMs).toBe(600);
    // После истечения окна запрос снова проходит.
    expect(limiter.consume('ip', t + 1000).allowed).toBe(true);
  });

  it('клиенты изолированы друг от друга', () => {
    const limiter = new SlidingWindowLimiter(1, 1000);
    expect(limiter.consume('a', 0).allowed).toBe(true);
    expect(limiter.consume('b', 0).allowed).toBe(true);
    expect(limiter.consume('a', 1).allowed).toBe(false);
    expect(limiter.consume('b', 1).allowed).toBe(false);
  });

  it('разные семейства маршрутов для одного клиента не мешают друг другу', () => {
    const limiter = new SlidingWindowLimiter(1, 1000);
    expect(limiter.consume('ip:simulate', 0).allowed).toBe(true);
    expect(limiter.consume('ip:outreach', 0).allowed).toBe(true);
  });

  it('peek не расходует попытку', () => {
    const limiter = new SlidingWindowLimiter(2, 1000);
    limiter.consume('ip', 0);
    expect(limiter.peek('ip', 1).remaining).toBe(1);
    expect(limiter.peek('ip', 1).remaining).toBe(1);
    expect(limiter.consume('ip', 2).allowed).toBe(true);
  });

  it('не растёт бесконечно: старые ключи вытесняются', () => {
    const limiter = new SlidingWindowLimiter(5, 1000, 3);
    for (let index = 0; index < 10; index += 1) limiter.consume(`ip-${index}`, index);
    expect(limiter.size).toBe(3);
    // Самый свежий ключ продолжает работать.
    expect(limiter.peek('ip-9', 10).remaining).toBe(4);
  });

  it('reset очищает состояние', () => {
    const limiter = new SlidingWindowLimiter(1, 1000);
    limiter.consume('ip', 0);
    expect(limiter.consume('ip', 1).allowed).toBe(false);
    limiter.reset();
    expect(limiter.consume('ip', 2).allowed).toBe(true);
    expect(limiter.size).toBe(1);
  });

  it('защищается от бессмысленной конфигурации', () => {
    expect(() => new SlidingWindowLimiter(0, 1000)).toThrow();
    expect(() => new SlidingWindowLimiter(1, 0)).toThrow();
  });
});
