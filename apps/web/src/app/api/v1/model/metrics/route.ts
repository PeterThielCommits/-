import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { getDemandArtifact, noshowModelCard } from '@/core/model';
import { getDataQuality } from '@/core/quality';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/model/metrics — model passport: versions, data cutoff, offline metrics,
 * calibration, slices, leakage guard, demand backtest and live data-quality status.
 */
export const GET = route(async () => {
  const ctx = await getClinicContext();
  const noshow = noshowModelCard();
  const demand = getDemandArtifact();
  const quality = await getDataQuality(ctx);

  return ok({
    ml_enabled: ctx.mlEnabled,
    dataset: {
      version: ctx.datasetVersion,
      seed: ctx.seed,
      anchor_date: ctx.anchorDate,
      history_start: ctx.historyStart,
      counts: ctx.counts,
    },
    noshow: noshow
      ? {
          model_name: noshow.model_name,
          model_version: noshow.model_version,
          trained_at: noshow.trained_at,
          threshold: noshow.threshold,
          risk_categories: noshow.risk_categories,
          metrics: noshow.metrics,
          comparison: noshow.comparison,
          calibration: noshow.calibration,
          pr_curve: noshow.pr_curve,
          slices: noshow.slices,
          features: noshow.features.slice(0, 30),
          dataset: noshow.dataset,
          split: noshow.split,
          leakage_guard: noshow.leakage_guard,
          parity: noshow.parity,
          threshold_selection: noshow.threshold_selection,
          notes: noshow.notes,
          target: noshow.target,
          reproduce: noshow.reproduce,
        }
      : null,
    demand: demand
      ? {
          model_version: demand.model_version,
          trained_at: demand.trained_at,
          method_selected: demand.method_selected,
          method_selected_label: demand.method_selected_label,
          horizon_days: demand.horizon_days,
          data_cutoff: demand.data_cutoff,
          beats_baseline: demand.beats_baseline,
          comparison: demand.comparison,
          backtest: demand.backtest,
          limitations: demand.limitations ?? [],
        }
      : null,
    quality,
  });
});
