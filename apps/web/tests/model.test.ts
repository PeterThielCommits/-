/**
 * Model contract tests: risk output, graceful degradation, forecast horizon and baselines.
 * These run without a database — they only exercise the artifacts and the pure inference code.
 */

import { describe, expect, it } from 'vitest';
import { predictRisk, riskLevelOf, simulateAction, type RiskInput } from '@/core/risk';
import { artifactDiagnostics, getDemandArtifact, getNoshowArtifact } from '@/core/model';

const baseInput: RiskInput = {
  lead_time_days: 10,
  previous_no_shows: 1,
  previous_cancellations: 0,
  previous_visits: 2,
  historical_attendance_rate: 0.66,
  is_new_patient: false,
  reminder_sent: false,
  confirmation_status: 'unconfirmed',
  appointment_type: 'first_visit',
  booking_channel: 'web',
  specialty: 'therapy',
  branch_id: 'BR-ALM-01',
  scheduled_start_at: '2026-12-09T06:00:00+00:00',
};

describe('no-show risk', () => {
  it('deploys a model artifact with metadata', () => {
    const artifact = getNoshowArtifact();
    expect(artifact).not.toBeNull();
    expect(artifact!.model_version).toMatch(/^noshow-/);
    expect(artifact!.threshold).toBeGreaterThan(0);
    expect(artifact!.threshold).toBeLessThan(1);
    expect(artifact!.parity?.status).toBe('pass');
    expect(artifact!.leakage_guard?.status).toBe('pass');
  });

  it('returns a probability inside [0, 1] for adversarial inputs', () => {
    const cases: RiskInput[] = [
      baseInput,
      { ...baseInput, previous_no_shows: 30, lead_time_days: 90, confirmation_status: 'unconfirmed', reminder_sent: false },
      { ...baseInput, previous_no_shows: 0, previous_visits: 40, lead_time_days: 0, confirmation_status: 'confirmed', reminder_sent: true },
      { ...baseInput, historical_attendance_rate: null, is_new_patient: true },
      { ...baseInput, booking_channel: 'reception', appointment_type: 'follow_up', specialty: 'pediatrics' },
    ];
    for (const input of cases) {
      const prediction = predictRisk(input);
      expect(prediction).not.toBeNull();
      expect(prediction!.probability).toBeGreaterThanOrEqual(0);
      expect(prediction!.probability).toBeLessThanOrEqual(1);
      expect(Number.isFinite(prediction!.probability)).toBe(true);
    }
  });

  it('explains the prediction with at least two human-readable factors', () => {
    const prediction = predictRisk(baseInput)!;
    expect(prediction.factors.length).toBeGreaterThanOrEqual(2);
    for (const factor of prediction.factors) {
      expect(factor.label.length).toBeGreaterThan(3);
      expect(['increase', 'decrease']).toContain(factor.direction);
      expect(Number.isFinite(factor.contribution)).toBe(true);
    }
    expect(prediction.disclaimer).toContain('не может служить основанием');
  });

  it('maps probabilities to categories using the artifact thresholds', () => {
    const artifact = getNoshowArtifact()!;
    expect(riskLevelOf(0, artifact)).toBe('low');
    expect(riskLevelOf(artifact.risk_categories.medium - 0.01, artifact)).toBe('low');
    expect(riskLevelOf(artifact.risk_categories.medium + 0.01, artifact)).toBe('medium');
    expect(riskLevelOf(artifact.risk_categories.high + 0.01, artifact)).toBe('high');
  });

  it('raises the risk when the strongest negative signals are removed', () => {
    const confirmed = predictRisk({ ...baseInput, confirmation_status: 'confirmed', reminder_sent: true })!;
    const unconfirmed = predictRisk({ ...baseInput, confirmation_status: 'unconfirmed', reminder_sent: false })!;
    expect(unconfirmed.probability).toBeGreaterThan(confirmed.probability);
  });

  it('simulates the "call and confirm" action with a realistic reduction', () => {
    const input = { ...baseInput, confirmation_status: 'unconfirmed', reminder_sent: false };
    const baseline = predictRisk(input)!.probability;
    const simulation = simulateAction(input);
    expect(simulation).not.toBeNull();
    expect(simulation!.probability).toBeLessThan(baseline);
    expect(simulation!.delta_pp).toBeLessThan(0);
    expect(simulation!.description.length).toBeGreaterThan(20);
  });

  it('reports artifact availability for graceful degradation', () => {
    const diagnostics = artifactDiagnostics();
    expect(diagnostics.noshow_loaded).toBe(true);
    expect(diagnostics.demand_loaded).toBe(true);
    // Callers gate on this flag (and on ctx.mlEnabled) and render "Прогноз недоступен"
    // instead of inventing a number — verified end-to-end by the acceptance suite.
    expect(diagnostics.noshow_error).toBeNull();
  });
});

describe('demand forecast artifact', () => {
  const artifact = getDemandArtifact();

  it('exists and beats the seasonal-naive baseline', () => {
    expect(artifact).not.toBeNull();
    expect(artifact!.beats_baseline).toBe(true);
    const selected = artifact!.comparison.find((row) => row.method === artifact!.method_selected)!;
    const baseline = artifact!.comparison.find((row) => row.role === 'baseline')!;
    expect(selected.wape).toBeLessThan(baseline.wape);
  });

  it('covers exactly 7 calendar days per series, starting after the cutoff', () => {
    for (const series of artifact!.series) {
      expect(series.forecast).toHaveLength(7);
      const dates = series.forecast.map((point) => point.date);
      expect(new Set(dates).size).toBe(7);
      expect(dates[0] > artifact!.data_cutoff).toBe(true);
      for (const point of series.forecast) {
        expect(point.yhat).toBeGreaterThanOrEqual(0);
        expect(point.lower).toBeLessThanOrEqual(point.yhat + 1e-9);
        expect(point.upper).toBeGreaterThanOrEqual(point.yhat - 1e-9);
      }
    }
  });

  it('predicts zero demand on Sundays (network-wide closure)', () => {
    const { dates, yhat_totals } = artifact!.network;
    let sundays = 0;
    dates.forEach((date, index) => {
      const [year, month, day] = date.split('-').map(Number);
      if (new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 0) {
        sundays += 1;
        expect(yhat_totals[index]).toBe(0);
      }
    });
    expect(sundays).toBeGreaterThan(0);
  });

  it('reports backtest metrics with the number of evaluated points', () => {
    for (const row of artifact!.comparison) {
      expect(row.wape).toBeGreaterThan(0);
      expect(row.mae).toBeGreaterThan(0);
      expect(row.n).toBeGreaterThan(0);
    }
  });
});
