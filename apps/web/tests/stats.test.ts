import { describe, expect, it } from 'vitest';
import { mad, median, relativeChange, robustZ, rollingMean } from '../src/core/stats';
import { levelOf } from '../src/core/intel';

describe('robust statistics', () => {
  it('median handles odd, even, empty and non-finite input', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(median([NaN, 5, Infinity])).toBe(5);
  });

  it('MAD of a known sample', () => {
    // deviations from median 3: [2,1,0,1,2] → median 1
    expect(mad([1, 2, 3, 4, 5])).toBe(1);
  });

  it('flags a clear outlier with the documented formula', () => {
    const baseline = [10, 11, 10, 12, 11, 10, 11, 12, 10, 11, 12, 11, 10, 11];
    const score = robustZ(25, baseline);
    expect(score.method).toBe('mad');
    expect(score.is_anomaly).toBe(true);
    expect(score.direction).toBe('up');
    // 0.6745 · (25 − 11) / MAD(=0.5)… verified independently against the formula
    const med = median(baseline) as number;
    const m = mad(baseline) as number;
    expect(score.z).toBeCloseTo((0.6745 * (25 - med)) / m, 10);
  });

  it('does not flag a value inside the normal range', () => {
    const baseline = [10, 11, 10, 12, 11, 10, 11, 12, 10, 11, 12, 11, 10, 11];
    expect(robustZ(11, baseline).is_anomaly).toBe(false);
  });

  it('refuses a verdict on a small sample instead of guessing', () => {
    const score = robustZ(100, [1, 2, 3], 14);
    expect(score.method).toBe('insufficient_data');
    expect(score.z).toBeNull();
    expect(score.is_anomaly).toBe(false);
  });

  it('MAD = 0 falls back to mean absolute deviation, never Infinity/NaN', () => {
    const baseline = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]; // MAD = 0, meanAD > 0
    const score = robustZ(5, baseline);
    expect(score.method).toBe('mean_ad');
    expect(Number.isFinite(score.z as number)).toBe(true);
    expect(score.is_anomaly).toBe(true);
  });

  it('constant baseline reports the deviation without a z-score', () => {
    const baseline = Array(14).fill(7);
    const changed = robustZ(9, baseline);
    expect(changed.method).toBe('constant_baseline');
    expect(changed.z).toBeNull();
    expect(changed.is_anomaly).toBe(true);
    expect(robustZ(7, baseline).is_anomaly).toBe(false);
  });

  it('non-finite value is treated as no data', () => {
    expect(robustZ(NaN, Array(14).fill(1)).method).toBe('insufficient_data');
  });

  it('rolling mean is null until the window fills', () => {
    expect(rollingMean([1, 2, 3, 4], 3)).toEqual([null, null, 2, 3]);
  });

  it('relative change is null for a zero or missing base', () => {
    expect(relativeChange(5, 0)).toBeNull();
    expect(relativeChange(Number.NaN, 4)).toBeNull();
    expect(relativeChange(6, 4)).toBeCloseTo(0.5);
  });
});

describe('heatmap load levels', () => {
  it('uses the documented thresholds', () => {
    expect(levelOf(0, 0)).toBe('closed');
    expect(levelOf(10, 0)).toBe('deficit'); // load with no capacity is a deficit, not "closed"
    expect(levelOf(30, 60)).toBe('underload');
    expect(levelOf(33, 60)).toBe('normal');
    expect(levelOf(51, 60)).toBe('high');
    expect(levelOf(60, 60)).toBe('deficit');
    expect(levelOf(70, 60)).toBe('deficit');
  });
});
