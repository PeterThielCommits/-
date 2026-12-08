/**
 * Robust statistics for anomaly detection — pure functions, no I/O, unit-tested.
 *
 * Why robust: clinic series have outliers (holidays, a doctor's sick day). Mean/σ are
 * dragged by the very outliers we want to detect; median/MAD are not.
 *
 *   robust z = 0.6745 · (x − median) / MAD          (Iglewicz & Hoaglin, |z| ≥ 3.5 = outlier)
 *
 * Edge cases are explicit instead of producing Infinity/NaN:
 *   • n < minSample            → `insufficient_data`, no verdict;
 *   • MAD = 0                  → fall back to mean absolute deviation (×1.2533 ≈ σ for normal);
 *   • MAD = 0 and MeanAD = 0   → constant baseline: deviation is reported without a z-score.
 */

export const ROBUST_Z_THRESHOLD = 3.5;
const MAD_TO_Z = 0.6745;
const MEAN_AD_TO_SIGMA = 1.2533;

export function median(values: number[]): number | null {
  const clean = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 1 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

export function mad(values: number[]): number | null {
  const med = median(values);
  if (med === null) return null;
  return median(values.filter((value) => Number.isFinite(value)).map((value) => Math.abs(value - med)));
}

export function meanAbsoluteDeviation(values: number[], center: number): number | null {
  const clean = values.filter((value) => Number.isFinite(value));
  if (clean.length === 0) return null;
  return clean.reduce((sum, value) => sum + Math.abs(value - center), 0) / clean.length;
}

export type RobustMethod = 'mad' | 'mean_ad' | 'constant_baseline' | 'insufficient_data';

export interface RobustScore {
  z: number | null;
  method: RobustMethod;
  median: number | null;
  mad: number | null;
  n: number;
  is_anomaly: boolean;
  direction: 'up' | 'down' | 'none';
}

export function robustZ(value: number, baseline: number[], minSample = 14, threshold = ROBUST_Z_THRESHOLD): RobustScore {
  const clean = baseline.filter((item) => Number.isFinite(item));
  const n = clean.length;
  if (!Number.isFinite(value) || n < minSample) {
    return { z: null, method: 'insufficient_data', median: median(clean), mad: mad(clean), n, is_anomaly: false, direction: 'none' };
  }
  const med = median(clean) as number;
  const spread = mad(clean) as number;
  const direction: RobustScore['direction'] = value > med ? 'up' : value < med ? 'down' : 'none';

  if (spread > 0) {
    const z = (MAD_TO_Z * (value - med)) / spread;
    return { z, method: 'mad', median: med, mad: spread, n, is_anomaly: Math.abs(z) >= threshold, direction };
  }
  const meanAd = meanAbsoluteDeviation(clean, med) ?? 0;
  if (meanAd > 0) {
    const z = (value - med) / (MEAN_AD_TO_SIGMA * meanAd);
    return { z, method: 'mean_ad', median: med, mad: 0, n, is_anomaly: Math.abs(z) >= threshold, direction };
  }
  // Perfectly constant history: any change is notable, but a z-score would be infinite.
  return { z: null, method: 'constant_baseline', median: med, mad: 0, n, is_anomaly: value !== med, direction };
}

/** Trailing rolling mean; positions with fewer than `window` points get null. */
export function rollingMean(values: number[], window: number): Array<number | null> {
  return values.map((_, index) => {
    if (index + 1 < window) return null;
    const slice = values.slice(index + 1 - window, index + 1);
    return slice.reduce((sum, value) => sum + value, 0) / window;
  });
}

/** Relative change with an explicit null for a zero/absent base (never ±Infinity). */
export function relativeChange(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null;
  return (current - previous) / previous;
}
