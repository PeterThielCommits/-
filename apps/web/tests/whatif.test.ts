import { describe, expect, it } from 'vitest';
import { DEFAULT_WHATIF, runWhatIf, validateWhatIf, type WhatIfBaseline } from '../src/core/whatif';

const baseline: WhatIfBaseline = {
  doctor_minutes: 10_000,
  room_minutes: 12_000,
  appointments: 300,
  booked_minutes: 9_000, // 30 min average
  no_show_rate: 0.2,
  cancellation_rate: 0.1,
  waitlist_entries: 40,
  waitlist_minutes: 1_200, // 40 visits
};
const run = (over: Partial<typeof DEFAULT_WHATIF> = {}, b: WhatIfBaseline = baseline) => runWhatIf(b, { ...DEFAULT_WHATIF, ...over });

describe('what-if capacity model', () => {
  it('BEFORE equals the current baseline and AFTER with default levers changes nothing', () => {
    const r = run();
    expect(r.after.completed_visits).toBeCloseTo(r.before.completed_visits, 9);
    expect(r.delta.revenue).toBeCloseTo(0, 6);
    // 300 scheduled × 0.9 not cancelled × 0.8 attended
    expect(r.before.completed_visits).toBeCloseTo(216, 6);
  });

  it('never overbooks: demand beyond capacity becomes an explicit deficit', () => {
    const r = run({ appointments_pct: 50 }); // 450 visits = 13 500 min > 10 000 capacity
    expect(r.after.scheduled_minutes).toBeLessThanOrEqual(r.after.capacity_minutes + 1e-9);
    expect(r.after.deficit_minutes).toBeCloseTo(3_500, 6);
    expect(r.warnings.some((w) => /овербукинг/i.test(w))).toBe(true);
  });

  it('capacity is the minimum of doctors and rooms: extra doctor time is useless when rooms bind', () => {
    const roomsBind = { ...baseline, room_minutes: 9_500, appointments: 330, booked_minutes: 9_900 };
    const r = run({ work_time_pct: 30 }, roomsBind);
    expect(r.after.capacity_minutes).toBe(9_500);
    expect(r.after.bottleneck).toBe('rooms');
    expect(r.warnings.some((w) => /кабинет/i.test(w))).toBe(true);
  });

  it('lower no-show share raises completed visits monotonically', () => {
    const a = run({ no_show_pct: 20 }).after.completed_visits;
    const b = run({ no_show_pct: 10 }).after.completed_visits;
    const c = run({ no_show_pct: 0 }).after.completed_visits;
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
  });

  it('recovery is bounded by waitlist supply', () => {
    const tiny = { ...baseline, waitlist_minutes: 60 }; // 2 visits only
    const r = run({ recovery_pct: 100 }, tiny);
    expect(r.after.recovered_visits).toBeCloseTo(2, 6);
    expect(r.warnings.some((w) => /ограничено/i.test(w))).toBe(true);
  });

  it('recovery adds completed visits and revenue when the waitlist can supply them', () => {
    const r = run({ recovery_pct: 100, price_per_visit: 10_000 });
    expect(r.after.recovered_visits).toBeGreaterThan(0);
    expect(r.delta.completed_visits).toBeGreaterThan(0);
    expect(r.delta.revenue).toBeCloseTo(r.delta.completed_visits * 10_000, 4);
  });

  it('handles an empty horizon without NaN or Infinity', () => {
    const empty: WhatIfBaseline = { ...baseline, appointments: 0, booked_minutes: 0 };
    const r = run({ appointments_pct: 30, recovery_pct: 50 }, empty);
    for (const value of Object.values(r.after)) {
      if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
    }
    expect(r.warnings.some((w) => /нет записей/i.test(w))).toBe(true);
  });

  it('handles zero capacity: utilisation is null, not Infinity', () => {
    const r = run({}, { ...baseline, doctor_minutes: 0 });
    expect(r.after.planned_utilization).toBeNull();
    expect(r.after.actual_utilization).toBeNull();
  });

  it('missing history is disclosed, not hidden', () => {
    const r = run({}, { ...baseline, no_show_rate: null, cancellation_rate: null });
    expect(r.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(run({ recovery_pct: 40, no_show_pct: 12 }))).toBe(JSON.stringify(run({ recovery_pct: 40, no_show_pct: 12 })));
  });

  it('validation rejects out-of-range and non-numeric levers instead of clamping', () => {
    expect(validateWhatIf({ recovery_pct: 150 }).errors.length).toBe(1);
    expect(validateWhatIf({ no_show_pct: -1 }).errors.length).toBe(1);
    expect(validateWhatIf({ work_time_pct: 'a' as unknown as number }).errors.length).toBe(1);
    expect(validateWhatIf({ no_show_pct: null }).errors).toEqual([]);
    expect(validateWhatIf({}).input).toEqual(DEFAULT_WHATIF);
  });
});
