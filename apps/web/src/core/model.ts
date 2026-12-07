/**
 * Model artifact loading & validation.
 *
 * Artifacts are produced by `services/ml` (python -m medflow_ml.train_all) and embedded into
 * the bundle at build time by `scripts/sync-schema.ts`. If an artifact is missing or
 * corrupted, EVERY model-dependent endpoint degrades gracefully instead of inventing numbers
 * (see AT-10 / Graceful Degradation).
 */

import { z } from 'zod';
import { DEMAND_ARTIFACT_JSON, NOSHOW_ARTIFACT_JSON } from '../data/artifacts.generated';

const featureSchema = z.object({
  name: z.string(),
  kind: z.enum(['numeric', 'onehot']),
  source: z.string(),
  value: z.string().nullable().optional(),
  group: z.string(),
  coef: z.number(),
  importance: z.number(),
  mean_train: z.number().optional(),
});

const derivedSpecSchema = z.record(
  z.string(),
  z.object({
    op: z.enum(['log1p_clip', 'min', 'impute', 'bool01', 'equals', 'raw', 'hour_bucket', 'weekday_iso']),
    field: z.string(),
    clip_max: z.number().optional(),
    cap: z.number().optional(),
    impute: z.number().optional(),
    value: z.string().optional(),
    tz_offset_minutes: z.number().optional(),
    early_max_hour: z.number().optional(),
    late_min_hour: z.number().optional(),
  }),
);

const metricSchema = z.object({
  n: z.number(),
  positives: z.number(),
  base_rate: z.number(),
  threshold: z.number(),
  pr_auc: z.number(),
  roc_auc: z.number(),
  precision: z.number(),
  recall: z.number(),
  f1: z.number(),
  specificity: z.number().optional(),
  brier: z.number(),
  log_loss: z.number().optional(),
  confusion: z.object({ tp: z.number(), fp: z.number(), tn: z.number(), fn: z.number() }),
  flagged_share: z.number().optional(),
  recall_at_10pct: z.number().optional(),
  lift_at_10pct: z.number().optional(),
});

export const noshowArtifactSchema = z.object({
  model_name: z.string(),
  model_version: z.string(),
  trained_at: z.string(),
  threshold: z.number(),
  risk_categories: z.object({ medium: z.number(), high: z.number() }),
  dataset: z.record(z.string(), z.unknown()),
  split: z.record(z.string(), z.unknown()),
  metrics: z.object({
    test: metricSchema,
    validation: metricSchema,
    baseline_prior_test: metricSchema,
    baseline_prior_validation: metricSchema,
    rule_based_test: metricSchema,
    rule_based_validation: metricSchema,
  }),
  comparison: z.array(
    z.object({
      model: z.string(),
      role: z.string(),
      validation: metricSchema,
      test: metricSchema,
    }),
  ),
  calibration: z.object({
    bins: z.array(
      z.object({
        bin_lower: z.number(),
        bin_upper: z.number(),
        count: z.number(),
        pred_mean: z.number().nullable(),
        observed_rate: z.number().nullable(),
      }),
    ),
    ece: z.number(),
  }),
  pr_curve: z.array(z.object({ recall: z.number(), precision: z.number() })),
  slices: z.object({
    branch: z.array(z.record(z.string(), z.unknown())),
    specialty: z.array(z.record(z.string(), z.unknown())),
  }),
  features: z.array(featureSchema),
  preprocessing: z.object({
    intercept: z.number(),
    spec: z.object({
      derived: derivedSpecSchema,
      numeric_features: z.array(z.string()),
      categorical_features: z.array(
        z.object({ source: z.string(), values: z.array(z.string()), reference: z.string() }),
      ),
    }),
  }),
  leakage_guard: z.record(z.string(), z.unknown()),
  parity: z.record(z.string(), z.unknown()).optional(),
  threshold_selection: z.record(z.string(), z.unknown()).optional(),
  notes: z.array(z.string()).optional(),
  target: z.record(z.string(), z.unknown()).optional(),
  reproduce: z.record(z.string(), z.unknown()).optional(),
});

export const demandArtifactSchema = z.object({
  model_version: z.string(),
  trained_at: z.string(),
  horizon_days: z.number(),
  anchor_date: z.string(),
  data_cutoff: z.string(),
  method_selected: z.string(),
  method_selected_label: z.string(),
  beats_baseline: z.boolean(),
  comparison: z.array(
    z.object({
      method: z.string(),
      label: z.string(),
      role: z.string(),
      wape: z.number(),
      mae: z.number(),
      n: z.number(),
    }),
  ),
  backtest: z.object({
    from: z.string(),
    to: z.string(),
    days: z.number(),
    series: z.number(),
    rows: z.number(),
    by_date: z.array(z.record(z.string(), z.union([z.string(), z.number()]))),
  }),
  series: z.array(
    z.object({
      branch_id: z.string(),
      specialty: z.string(),
      avg_daily_28d: z.number(),
      last_7d_mean: z.number(),
      residual_std: z.number(),
      weekday_means: z.record(z.string(), z.number()),
      forecast: z.array(
        z.object({
          date: z.string(),
          yhat: z.number(),
          baseline: z.number(),
          lower: z.number(),
          upper: z.number(),
        }),
      ),
    }),
  ),
  network: z.object({
    dates: z.array(z.string()),
    yhat_totals: z.array(z.number()),
    baseline_totals: z.array(z.number()),
  }),
  limitations: z.array(z.string()).optional(),
});

export type NoshowArtifact = z.infer<typeof noshowArtifactSchema>;
export type DemandArtifact = z.infer<typeof demandArtifactSchema>;
export type ModelMetrics = z.infer<typeof metricSchema>;

let noshowCache: NoshowArtifact | null | undefined;
let demandCache: DemandArtifact | null | undefined;
let noshowError: string | null = null;
let demandError: string | null = null;

export function getNoshowArtifact(): NoshowArtifact | null {
  if (noshowCache !== undefined) return noshowCache;
  try {
    const parsed = noshowArtifactSchema.parse(NOSHOW_ARTIFACT_JSON);
    noshowCache = parsed;
  } catch (error) {
    noshowError = error instanceof Error ? error.message : String(error);
    noshowCache = null;
  }
  return noshowCache;
}

export function getDemandArtifact(): DemandArtifact | null {
  if (demandCache !== undefined) return demandCache;
  try {
    demandCache = demandArtifactSchema.parse(DEMAND_ARTIFACT_JSON);
  } catch (error) {
    demandError = error instanceof Error ? error.message : String(error);
    demandCache = null;
  }
  return demandCache;
}

export function artifactDiagnostics() {
  return {
    noshow_loaded: Boolean(getNoshowArtifact()),
    demand_loaded: Boolean(getDemandArtifact()),
    noshow_error: noshowError,
    demand_error: demandError,
  };
}

/** Model metadata used by the UI (never hides the model version / training date). */
export function noshowModelCard() {
  const artifact = getNoshowArtifact();
  if (!artifact) return null;
  return {
    model_name: artifact.model_name,
    model_version: artifact.model_version,
    trained_at: artifact.trained_at,
    threshold: artifact.threshold,
    risk_categories: artifact.risk_categories,
    metrics: artifact.metrics,
    comparison: artifact.comparison,
    calibration: artifact.calibration,
    pr_curve: artifact.pr_curve,
    slices: artifact.slices,
    features: artifact.features,
    dataset: artifact.dataset,
    split: artifact.split,
    leakage_guard: artifact.leakage_guard,
    parity: artifact.parity ?? null,
    threshold_selection: artifact.threshold_selection ?? null,
    notes: artifact.notes ?? [],
    target: artifact.target ?? null,
    reproduce: artifact.reproduce ?? null,
    trained_at_label: artifact.trained_at,
  };
}
