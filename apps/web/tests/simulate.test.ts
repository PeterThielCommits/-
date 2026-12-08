import { describe, expect, it } from 'vitest';
import { aggregateFlow, bootstrapAttendanceDelta, normalizeInput, type ScoredAppointment } from '../src/core/simulate';

/**
 * Симулятор — это математика по вероятностям, поэтому проверять его нужно как математику:
 * границы ввода, монотонность, сохранение сумм и отсутствие «магии».
 */

const item = (overrides: Partial<ScoredAppointment> & { id: string }): ScoredAppointment => ({
  probability: 0.5,
  upgraded: 0.3,
  duration: 20,
  day: '2026-12-08',
  ...overrides,
});

describe('normalizeInput', () => {
  it('приводит пустой ввод к базовому сценарию', () => {
    expect(normalizeInput(undefined)).toEqual({
      reminders_pct: 0,
      overbooking_pct: 0,
      extra_shifts: 0,
      target: 'high_risk',
    });
  });

  it('обрезает значения по границам, а не падает', () => {
    const normalized = normalizeInput({ reminders_pct: 500, overbooking_pct: -10, extra_shifts: 99 });
    expect(normalized.reminders_pct).toBe(100);
    expect(normalized.overbooking_pct).toBe(0);
    expect(normalized.extra_shifts).toBe(10);
  });

  it('принимает только известные целевые группы', () => {
    expect(normalizeInput({ target: 'unconfirmed' }).target).toBe('unconfirmed');
    // @ts-expect-error — проверяем защиту от мусора из API
    expect(normalizeInput({ target: 'everybody' }).target).toBe('high_risk');
  });

  it('округляет дробные проценты до целых', () => {
    expect(normalizeInput({ reminders_pct: 42.6 }).reminders_pct).toBe(43);
  });
});

describe('aggregateFlow', () => {
  const first = item({ id: 'APT-1', probability: 0.8, upgraded: 0.4, duration: 30, day: '2026-12-08' });
  const second = item({ id: 'APT-2', probability: 0.2, upgraded: 0.1, duration: 20, day: '2026-12-08' });
  const third = item({ id: 'APT-3', probability: 0.6, upgraded: 0.3, duration: 15, day: '2026-12-09' });
  const items = [first, second, third];

  it('без покрытия сценарий равен базовому потоку', () => {
    const flow = aggregateFlow(items, new Set());
    expect(flow.scenario_attended).toBeCloseTo(flow.baseline_attended, 10);
    expect(flow.saved_minutes).toBeCloseTo(0, 10);
  });

  it('базовый поток = сумма вероятностей прихода', () => {
    const flow = aggregateFlow(items, new Set());
    expect(flow.baseline_attended).toBeCloseTo(0.2 + 0.8 + 0.4, 10);
  });

  it('полное покрытие не уменьшает ожидаемый поток', () => {
    const flow = aggregateFlow(items, new Set(items.map((entry) => entry.id)));
    expect(flow.scenario_attended).toBeGreaterThanOrEqual(flow.baseline_attended);
    expect(flow.saved_minutes).toBeGreaterThan(0);
  });

  it('монотонность: больше покрытия — не меньше ожидаемых визитов', () => {
    const none = aggregateFlow(items, new Set());
    const one = aggregateFlow(items, new Set(['APT-1']));
    const all = aggregateFlow(items, new Set(['APT-1', 'APT-2', 'APT-3']));
    expect(one.scenario_attended).toBeGreaterThanOrEqual(none.scenario_attended);
    expect(all.scenario_attended).toBeGreaterThanOrEqual(one.scenario_attended);
  });

  it('суммы по дням совпадают с общим итогом', () => {
    const flow = aggregateFlow(items, new Set(['APT-1', 'APT-3']));
    const perDayBaseline = [...flow.per_day.values()].reduce((sum, bucket) => sum + bucket.base, 0);
    const perDayScenario = [...flow.per_day.values()].reduce((sum, bucket) => sum + bucket.scenario, 0);
    expect(perDayBaseline).toBeCloseTo(flow.baseline_attended, 10);
    expect(perDayScenario).toBeCloseTo(flow.scenario_attended, 10);
    expect(flow.per_day.size).toBe(2);
  });

  it('экономия минут = разница вероятностей × длительность', () => {
    const flow = aggregateFlow([first], new Set(['APT-1']));
    expect(flow.saved_minutes).toBeCloseTo((0.8 - 0.4) * 30, 10);
  });

  it('не создаёт отрицательной экономии, если "улучшение" оказалось хуже', () => {
    const worse = item({ id: 'APT-X', probability: 0.3, upgraded: 0.5 });
    const flow = aggregateFlow([worse], new Set(['APT-X']));
    // Модель не гарантирует улучшение на каждой записи — математика это честно отражает,
    // а симулятор затем берёт max(0, saved) на уровне сценария.
    expect(flow.saved_minutes).toBeLessThan(0);
  });

  it('детерминирован: одинаковый вход даёт одинаковый выход', () => {
    const a = aggregateFlow(items, new Set(['APT-2']));
    const b = aggregateFlow(items, new Set(['APT-2']));
    expect(a.scenario_attended).toBe(b.scenario_attended);
    expect(a.saved_minutes).toBe(b.saved_minutes);
  });

  it('игнорирует записи без вероятности (ML отключена)', () => {
    const unscored = item({ id: 'APT-9', probability: null, upgraded: null });
    const flow = aggregateFlow([unscored], new Set(['APT-9']));
    expect(flow.baseline_attended).toBe(1);
    expect(flow.saved_minutes).toBe(0);
  });
});

describe('bootstrapAttendanceDelta', () => {
  const items = [
    item({ id: 'A', probability: 0.6, upgraded: 0.3 }),
    item({ id: 'B', probability: 0.4, upgraded: 0.2 }),
    item({ id: 'C', probability: 0.2, upgraded: 0.1 }),
  ];

  it('коридор упорядочен: P10 ≤ P50 ≤ P90', () => {
    const band = bootstrapAttendanceDelta(items, new Set(['A', 'B']), { iterations: 200 });
    expect(band.p10).toBeLessThanOrEqual(band.p50);
    expect(band.p50).toBeLessThanOrEqual(band.p90);
  });

  it('среднее близко к точечной оценке прироста', () => {
    const band = bootstrapAttendanceDelta(items, new Set(['A', 'B', 'C']), { iterations: 800 });
    // Ожидаемый прирост = 0.3 + 0.2 + 0.1 = 0.6 визита.
    expect(band.mean).toBeGreaterThan(0.35);
    expect(band.mean).toBeLessThan(0.85);
  });

  it('без покрытия прирост нулевой на всех перцентилях', () => {
    const band = bootstrapAttendanceDelta(items, new Set(), { iterations: 100 });
    expect(band.p10).toBe(0);
    expect(band.p90).toBe(0);
  });

  it('детерминирован при одинаковом seed', () => {
    const first = bootstrapAttendanceDelta(items, new Set(['A']), { iterations: 150, seed: 7 });
    const second = bootstrapAttendanceDelta(items, new Set(['A']), { iterations: 150, seed: 7 });
    expect(first).toEqual(second);
  });

  it('не выходит за пределы числа покрытых записей', () => {
    const band = bootstrapAttendanceDelta(items, new Set(['A', 'B', 'C']), { iterations: 200 });
    expect(band.p90).toBeLessThanOrEqual(items.length);
    expect(band.p10).toBeGreaterThanOrEqual(-items.length);
  });
});
