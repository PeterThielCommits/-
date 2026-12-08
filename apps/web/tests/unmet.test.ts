import { describe, expect, it } from 'vitest';
import { assessFeasibility, dedupeKey } from '../src/core/unmet';

const slot = (id: string, over: Record<string, unknown> = {}) => ({
  slot_id: id,
  branch_id: 'BR-1',
  doctor_id: 'DOC-1',
  specialty: 'therapy',
  start_at: '2026-12-09T05:00:00.000Z', // 10:00 clinic time → morning
  duration_minutes: 30,
  ...over,
});
const request = {
  specialty: 'therapy',
  branch_id: 'BR-1' as string | null,
  preferred_period: 'any' as 'morning' | 'afternoon' | 'any',
  preferred_from: '2026-12-09',
  preferred_to: '2026-12-10',
  required_duration_minutes: 30,
};

describe('unmet demand feasibility', () => {
  it('a matching free slot is a process gap, not a capacity gap', () => {
    const result = assessFeasibility(request, [slot('S1')]);
    expect(result.verdict).toBe('process_gap');
    expect(result.exact).toBe(1);
  });

  it('no compatible slot anywhere is a confirmed capacity gap', () => {
    expect(assessFeasibility(request, []).verdict).toBe('capacity_gap');
  });

  it('too-short slots do not count', () => {
    expect(assessFeasibility(request, [slot('S1', { duration_minutes: 20 })]).verdict).toBe('capacity_gap');
  });

  it('other specialty never counts', () => {
    expect(assessFeasibility(request, [slot('S1', { specialty: 'cardiology' })]).verdict).toBe('capacity_gap');
  });

  it('slot outside the requested window is only an alternative', () => {
    const result = assessFeasibility(request, [slot('S1', { start_at: '2026-12-13T05:00:00.000Z' })]);
    expect(result.verdict).toBe('alternative_exists');
    expect(result.exact).toBe(0);
    expect(result.alternative).toBe(1);
  });

  it('other branch is only an alternative; "any branch" accepts it', () => {
    const other = slot('S1', { branch_id: 'BR-2' });
    expect(assessFeasibility(request, [other]).verdict).toBe('alternative_exists');
    expect(assessFeasibility({ ...request, branch_id: null }, [other]).verdict).toBe('process_gap');
  });

  it('respects time of day', () => {
    const morning = slot('S1'); // 10:00
    expect(assessFeasibility({ ...request, preferred_period: 'afternoon' }, [morning]).verdict).toBe('alternative_exists');
    expect(assessFeasibility({ ...request, preferred_period: 'morning' }, [morning]).verdict).toBe('process_gap');
  });

  it('the last day of the period is inclusive', () => {
    const lastDay = slot('S1', { start_at: '2026-12-10T05:00:00.000Z' });
    expect(assessFeasibility(request, [lastDay]).verdict).toBe('process_gap');
  });

  it('dedupe key distinguishes branch and treats null as "any"', () => {
    const base = { patient_ref: 'PAT-00001', specialty: 'therapy' };
    expect(dedupeKey({ ...base, branch_id: null })).toBe('PAT-00001|therapy|any');
    expect(dedupeKey({ ...base, branch_id: 'BR-1' })).not.toBe(dedupeKey({ ...base, branch_id: 'BR-2' }));
  });
});
