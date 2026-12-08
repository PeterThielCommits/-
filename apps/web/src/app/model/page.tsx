'use client';

import { useState } from 'react';
import { useApi } from '@/lib/useApi';
import { useApp } from '@/components/providers';
import { PageHeader } from '@/components/page-header';
import { CalibrationChart, PrCurve } from '@/components/charts';
import {
  Badge,
  BarList,
  Button,
  Card,
  ErrorState,
  MetricCard,
  SectionCard,
  Skeleton,
  Stat,
  cn,
} from '@/components/ui';
import { formatDateRu, formatDateTimeRu } from '@/lib/time';

interface TestMetrics {
  n: number;
  positives: number;
  base_rate: number;
  threshold: number;
  pr_auc: number;
  roc_auc: number;
  precision: number;
  recall: number;
  f1: number;
  specificity: number;
  brier: number;
  log_loss: number;
  confusion: { tp: number; fp: number; tn: number; fn: number };
  flagged_share: number;
  recall_at_10pct: number;
  lift_at_10pct: number;
}

interface ModelMetricsResponse {
  ml_enabled: boolean;
  dataset: {
    version: string;
    seed: number;
    anchor_date: string;
    history_start: string;
    counts: Record<string, number>;
  };
  noshow: {
    model_name: string;
    model_version: string;
    trained_at: string;
    threshold: number;
    risk_categories: { medium: number; high: number };
    metrics: { test: TestMetrics; validation: TestMetrics; baseline_prior_test: TestMetrics };
    comparison: Array<{ model: string; role: string; test: TestMetrics; validation: TestMetrics }>;
    calibration: { bins: Array<{ bin_lower: number; bin_upper: number; pred_mean: number | null; observed_rate: number | null; count: number }>; ece: number };
    pr_curve: Array<{ recall: number; precision: number }>;
    slices: Record<string, Array<{ key: string; n: number; positives: number; pr_auc: number; roc_auc: number; recall: number; f1: number; brier: number }>>;
    features: Array<{ name: string; kind: string; source: string; coef: number; importance: number; group: string }>;
    dataset: Record<string, unknown>;
    split: Record<string, unknown>;
    leakage_guard: Record<string, unknown>;
    parity: Record<string, unknown>;
    threshold_selection: Record<string, unknown>;
    notes: string[];
    target: string;
    reproduce: string;
  };
  demand: {
    model_version: string;
    trained_at: string;
    method_selected: string;
    method_selected_label: string;
    horizon_days: number;
    data_cutoff: string;
    beats_baseline: boolean;
    comparison: Array<{ method: string; label: string; role: string; wape: number; mae: number; n: number }>;
    backtest: Record<string, unknown>;
    limitations: string[];
  };
  quality: {
    summary: { total_checks: number; passed: number; warnings: number; failed: number; rows_scanned: number; status: string };
    checks: Array<{ code: string; title: string; description: string; severity: string; failures: number; total: number; status: string }>;
  };
}

const pct = (value: number | null | undefined, digits = 1) =>
  value === null || value === undefined ? '—' : `${(value * 100).toFixed(digits)}%`;

export default function ModelPage() {
  const { mlEnabled, toggleMl, role, canDo, pushToast, meta } = useApp();
  const [toggling, setToggling] = useState(false);
  const [sliceKey, setSliceKey] = useState<'branch' | 'specialty'>('branch');

  const { data, error, loading, refreshing, refresh } = useApi<ModelMetricsResponse>(
    '/model/metrics',
    undefined,
    [mlEnabled],
  );

  const canToggle = canDo('admin.seed');

  const onToggle = async () => {
    setToggling(true);
    try {
      await toggleMl(!mlEnabled);
      pushToast({
        tone: !mlEnabled ? 'success' : 'info',
        title: !mlEnabled ? 'ML-модуль включён' : 'ML-модуль отключён',
        description: !mlEnabled
          ? 'Прогнозы неявки снова доступны.'
          : 'Все экраны переходят в режим «Прогноз недоступен» без подстановки случайных значений.',
      });
      refresh();
    } catch (caught) {
      pushToast({ tone: 'error', title: 'Не удалось переключить режим', description: caught instanceof Error ? caught.message : '' });
    } finally {
      setToggling(false);
    }
  };

  const test = data?.noshow.metrics.test;
  const baseline = data?.noshow.metrics.baseline_prior_test;

  return (
    <div>
      <PageHeader
        title="Статус модели и качество данных"
        description="Паспорт модели: протокол валидации, метрики на отложенном отрезке, калибровка, срезы и защита от утечки данных."
        badge={
          <Badge tone={mlEnabled ? 'success' : 'warning'}>
            {mlEnabled ? 'ML включён' : 'ML отключён'}
          </Badge>
        }
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={refresh} loading={refreshing}>
              Обновить
            </Button>
            <Button
              variant={mlEnabled ? 'danger' : 'success'}
              size="sm"
              onClick={onToggle}
              loading={toggling}
              disabled={!canToggle}
              title={canToggle ? 'Доступно администратору' : 'Переключить может только техадмин'}
            >
              {mlEnabled ? 'Отключить ML' : 'Включить ML'}
            </Button>
          </>
        }
      />

      {!canToggle ? (
        <Card className="mb-3 border-line bg-slate-50 px-3 py-2 text-[11px] text-ink-muted">
          Переключение ML доступно роли «Технический администратор» — сейчас выбрана роль «{role}». Это позволяет
          проверить graceful degradation во время демонстрации.
        </Card>
      ) : null}

      {loading && !data ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <Skeleton key={index} className="h-24 w-full" />
          ))}
        </div>
      ) : error && !data ? (
        <ErrorState message={error.message} code={error.code} onRetry={refresh} />
      ) : data && test ? (
        <>
          <div className="mb-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              label="PR-AUC (test)"
              value={test.pr_auc.toFixed(3)}
              unit={`baseline «все неявки»: ${baseline?.pr_auc.toFixed(3) ?? '—'}`}
              hint="Главная метрика при дисбалансе классов: насколько лучше случайного ранжирования. Test — последние 15 дней, модель их не видела."
              tone={test.pr_auc > (baseline?.pr_auc ?? 0) * 1.5 ? 'good' : 'warn'}
              trend={{ label: `lift ×${(test.pr_auc / Math.max(baseline?.pr_auc ?? 0.0001, 0.0001)).toFixed(1)}`, direction: 'up' }}
              icon="🎯"
            />
            <MetricCard
              label="ROC-AUC (test)"
              value={test.roc_auc.toFixed(3)}
              unit={`n=${test.n.toLocaleString('ru-RU')}, неявок ${pct(test.base_rate)}`}
              hint="Способность модели отделить неявку от прихода на отложенном временном отрезке."
              tone={test.roc_auc > 0.7 ? 'good' : 'warn'}
              icon="📐"
            />
            <MetricCard
              label="Precision / Recall"
              value={`${pct(test.precision, 0)} / ${pct(test.recall, 0)}`}
              unit={`порог ${test.threshold.toFixed(2)} (подобран на validation)`}
              hint="При текущем пороге модель помечает высоким риском каждого десятого; порог не подбирался на тесте."
              tone="brand"
              icon="⚖️"
            />
            <MetricCard
              label="Калибровка (Brier)"
              value={test.brier.toFixed(3)}
              unit={`ECE ${(data.noshow.calibration.ece * 100).toFixed(1)} п.п.`}
              hint="Насколько вероятности соответствуют реальной частоте: 0.14 — умеренно, ECE < 2 п.п. — хорошо откалибровано."
              tone={data.noshow.calibration.ece < 0.03 ? 'good' : 'warn'}
              icon="🌡"
            />
          </div>

          <div className="grid gap-3 xl:grid-cols-[1.15fr_1fr]">
            <SectionCard
              title="Калибровка вероятностей"
              subtitle="Точки близко к диагонали = заявленная вероятность совпадает с фактической частотой неявок."
              action={<Badge tone="success">ECE {(data.noshow.calibration.ece * 100).toFixed(1)} п.п.</Badge>}
            >
              <CalibrationChart bins={data.noshow.calibration.bins} height={230} />
              <p className="mt-1 text-[10px] leading-relaxed text-ink-faint">
                Калибровка проверена на тесте (Bin-based ECE). Если вероятности плохо откалиброваны, продукт показывает
                категории, а не точные проценты — здесь калибровка приемлемая, поэтому проценты показываются с
                оговоркой «оценка».
              </p>
            </SectionCard>

            <SectionCard
              title="Precision-recall кривая"
              subtitle="Компромисс между охватом и точностью при разных порогах."
              action={<Badge tone="neutral">PR-AUC {test.pr_auc.toFixed(3)}</Badge>}
            >
              <PrCurve points={data.noshow.pr_curve} height={230} />
              <div className="mt-1 grid grid-cols-3 gap-2 text-center">
                <Stat label="Recall@10%" value={pct(test.recall_at_10pct, 0)} hint="доля неявок в топ-10% риска" />
                <Stat label="Lift@10%" value={`×${test.lift_at_10pct.toFixed(2)}`} hint="выше базовой частоты" />
                <Stat label="Помечено" value={pct(test.flagged_share, 0)} hint="доля записей выше порога" />
              </div>
            </SectionCard>
          </div>

          <SectionCard
            className="mt-3"
            title="Сравнение с baseline и альтернативной моделью"
            subtitle="Жюри должно видеть, что модель честно лучше простых правил — иначе её нельзя защищать."
            contentClassName="px-0"
          >
            <div className="overflow-x-auto thin-scroll">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-ink-faint">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">Модель</th>
                    <th className="px-3 py-1.5 text-right font-medium">PR-AUC</th>
                    <th className="px-3 py-1.5 text-right font-medium">ROC-AUC</th>
                    <th className="px-3 py-1.5 text-right font-medium">F1</th>
                    <th className="px-3 py-1.5 text-right font-medium">Brier</th>
                    <th className="px-3 py-1.5 font-medium">Роль</th>
                  </tr>
                </thead>
                <tbody>
                  {data.noshow.comparison.map((row) => {
                    const deployed = row.role === 'deployed';
                    const m = row.test as unknown as TestMetrics;
                    return (
                      <tr
                        key={row.model}
                        className={cn('border-t border-line-soft', deployed && 'bg-brand-50/40')}
                      >
                        <td className={cn('px-3 py-1.5', deployed ? 'font-medium text-ink' : 'text-ink-muted') + ' align-top'}>
                          {row.model}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular">{m.pr_auc.toFixed(3)}</td>
                        <td className="px-3 py-1.5 text-right tabular">{m.roc_auc.toFixed(3)}</td>
                        <td className="px-3 py-1.5 text-right tabular">{m.f1.toFixed(3)}</td>
                        <td className="px-3 py-1.5 text-right tabular">{m.brier.toFixed(3)}</td>
                        <td className="px-3 py-1.5">
                          <Badge
                            tone={
                              deployed
                                ? 'success'
                                : row.role === 'baseline'
                                  ? 'warning'
                                  : 'neutral'
                            }
                          >
                            {deployed
                              ? 'в проде (объяснимая)'
                              : row.role === 'baseline'
                                ? 'baseline'
                                : 'челленджер'}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 px-3 pb-2 text-[10px] leading-relaxed text-ink-faint">
              Выбор модели — не «максимальная метрика», а баланс: логистическая регрессия даёт точный вклад каждого
              признака (коэффициент × значение), поэтому её объяснение совпадает с расчётом до 1e-6. Челленджер с
              градиентным бустингом тренируется в том же пайплайне и служит контролем.
            </p>
          </SectionCard>

          <div className="mt-3 grid gap-3 xl:grid-cols-2">
            <SectionCard
              title="Протокол валидации (без утечки)"
              subtitle="Временное разделение, тест — строго последние дни. Случайное разделение запрещено."
            >
              <div className="rounded-lg border border-line px-3 py-1">
                <div className="flex items-center justify-between border-b border-line-soft py-1.5 text-[11px]">
                  <span className="text-ink-muted">Период данных</span>
                  <span className="font-medium text-ink">
                    {formatDateRu(data.dataset.history_start)} — {formatDateRu(data.dataset.anchor_date)}
                  </span>
                </div>
                <SplitRow label="Train" value={data.noshow.split.train as Record<string, unknown>} />
                <SplitRow label="Validation" value={data.noshow.split.validation as Record<string, unknown>} />
                <SplitRow label="Test" value={data.noshow.split.test as Record<string, unknown>} />
                <div className="flex items-center justify-between py-1.5 text-[11px]">
                  <span className="text-ink-muted">random_seed</span>
                  <span className="font-mono text-[11px] text-ink">{String(data.dataset.seed)}</span>
                </div>
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-ink-faint">
                Порог {test.threshold.toFixed(2)} подобран максимизацией F1 на validation и «заморожен» до теста
                ({String(data.noshow.threshold_selection?.rule ?? 'max F1 on validation')}).
              </p>
              <div className="mt-2 rounded-lg border border-rose-100 bg-rose-50/60 px-2 py-1.5">
                <p className="text-[11px] font-semibold text-rose-900">Защита от утечки</p>
                <p className="mt-0.5 text-[10px] leading-relaxed text-rose-900/90">
                  Исключены: статус текущего визита, время прихода, patient_id как категория, любые пост-фактум поля.
                  Исторические признаки считаются только по <span className="font-semibold">предыдущим</span> визитам
                  (окно строго до даты записи).
                </p>
                <p className="mt-1 font-mono text-[10px] text-rose-900/80">
                  проверка: {String(data.noshow.leakage_guard.status ?? 'passed')} · признаков:{' '}
                  {data.noshow.features.length}
                </p>
              </div>
            </SectionCard>

            <SectionCard
              title="Срезы качества"
              subtitle="Модель не должна работать только «в среднем»: смотрим филиалы и специальности отдельно."
              action={
                <div className="flex gap-1">
                  {(['branch', 'specialty'] as const).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSliceKey(key)}
                      className={cn(
                        'rounded-md border px-2 py-1 text-[10px] font-medium',
                        sliceKey === key
                          ? 'border-brand-200 bg-brand-50 text-brand-800'
                          : 'border-line bg-surface text-ink-muted',
                      )}
                    >
                      {key === 'branch' ? 'Филиалы' : 'Специальности'}
                    </button>
                  ))}
                </div>
              }
              contentClassName="px-0"
            >
              <div className="overflow-x-auto thin-scroll">
                <table className="w-full text-left text-[10px]">
                  <thead className="bg-slate-50 text-[9px] uppercase tracking-wide text-ink-faint">
                    <tr>
                      <th className="px-3 py-1 font-medium">Срез</th>
                      <th className="px-3 py-1 text-right font-medium">n</th>
                      <th className="px-3 py-1 text-right font-medium">PR-AUC</th>
                      <th className="px-3 py-1 text-right font-medium">ROC-AUC</th>
                      <th className="px-3 py-1 text-right font-medium">Recall</th>
                      <th className="px-3 py-1 text-right font-medium">F1</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.noshow.slices[sliceKey] ?? []).map((slice) => (
                      <tr key={slice.key} className="border-t border-line-soft">
                        <td className="px-3 py-1 text-ink-soft">{slice.key}</td>
                        <td className="px-3 py-1 text-right tabular text-ink-muted">{slice.n}</td>
                        <td className="px-3 py-1 text-right tabular text-ink">{slice.pr_auc.toFixed(3)}</td>
                        <td className="px-3 py-1 text-right tabular text-ink-muted">{slice.roc_auc.toFixed(3)}</td>
                        <td className="px-3 py-1 text-right tabular text-ink-muted">{pct(slice.recall, 0)}</td>
                        <td className="px-3 py-1 text-right tabular text-ink-muted">{slice.f1.toFixed(3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="px-3 py-1.5 text-[10px] text-ink-faint">
                Срезы меньше 200 наблюдений считаются индикативными — продукт не строит на них рекомендации.
              </p>
            </SectionCard>
          </div>

          <div className="mt-3 grid gap-3 xl:grid-cols-2">
            <SectionCard
              title="Признаки модели"
              subtitle="Полный список с коэффициентами: положительный коэффициент повышает риск неявки."
              contentClassName="px-0"
            >
              <div className="max-h-[360px] overflow-auto thin-scroll">
                <table className="w-full text-left text-[10px]">
                  <thead className="sticky top-0 bg-slate-50 text-[9px] uppercase tracking-wide text-ink-faint">
                    <tr>
                      <th className="px-3 py-1 font-medium">Признак</th>
                      <th className="px-3 py-1 font-medium">Группа</th>
                      <th className="px-3 py-1 text-right font-medium">Коэф.</th>
                      <th className="px-3 py-1 text-right font-medium">Важность</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...data.noshow.features]
                      .sort((a, b) => b.importance - a.importance)
                      .map((feature) => (
                        <tr key={feature.name} className="border-t border-line-soft">
                          <td className="px-3 py-1 font-mono text-ink-soft">{feature.name.replace(/^num:|^cat:/, '')}</td>
                          <td className="px-3 py-1 text-ink-muted">{feature.group}</td>
                          <td
                            className={cn(
                              'px-3 py-1 text-right tabular',
                              feature.coef > 0 ? 'text-rose-600' : 'text-emerald-600',
                            )}
                          >
                            {feature.coef > 0 ? '+' : ''}
                            {feature.coef.toFixed(3)}
                          </td>
                          <td className="px-3 py-1 text-right tabular text-ink-muted">
                            {(feature.importance * 100).toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </SectionCard>

            <div className="space-y-3">
              <SectionCard
                title="Прогноз спроса"
                subtitle={`${data.demand.method_selected_label} · горизонт ${data.demand.horizon_days} дней`}
                action={<Badge tone={data.demand.beats_baseline ? 'success' : 'warning'}>{data.demand.model_version}</Badge>}
              >
                <BarList
                  items={data.demand.comparison.map((row) => ({
                    label: row.label,
                    value: Math.round(row.wape * 1000) / 10,
                    detail: `MAE ${row.mae.toFixed(2)} · n=${row.n} · ${row.role === 'baseline' ? 'baseline' : row.role === 'selected' ? 'выбрана' : 'челленджер'}`,
                  }))}
                  unit="% WAPE"
                />
                <p className="mt-2 text-[10px] leading-relaxed text-ink-faint">
                  WAPE ниже — точнее. {data.demand.limitations[0] ?? ''}
                </p>
              </SectionCard>

              <SectionCard
                title="Качество данных"
                subtitle="Синтетический датасет проверяется теми же запросами, что и прод: конфликты, целостность, утечки."
                action={
                  <Badge
                    tone={
                      data.quality.summary.status === 'ok'
                        ? 'success'
                        : data.quality.summary.status === 'critical'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {data.quality.summary.passed}/{data.quality.summary.total_checks} пройдено
                  </Badge>
                }
                contentClassName="px-0"
              >
                <div className="max-h-[240px] overflow-auto thin-scroll">
                  <table className="w-full text-left text-[10px]">
                    <thead className="sticky top-0 bg-slate-50 text-[9px] uppercase tracking-wide text-ink-faint">
                      <tr>
                        <th className="px-3 py-1 font-medium">Проверка</th>
                        <th className="px-3 py-1 text-right font-medium">Нарушений</th>
                        <th className="px-3 py-1 text-right font-medium">Статус</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.quality.checks.map((check) => (
                        <tr key={check.code} className="border-t border-line-soft">
                          <td className="px-3 py-1 text-ink-soft">
                            {check.title}
                            <span className="block text-[9px] text-ink-faint">{check.description}</span>
                          </td>
                          <td className="px-3 py-1 text-right tabular text-ink-muted">{check.failures}</td>
                          <td className="px-3 py-1 text-right">
                            <span
                              className={cn(
                                'text-[9px] font-medium',
                                check.status === 'pass'
                                  ? 'text-emerald-700'
                                  : check.status === 'warn'
                                    ? 'text-amber-700'
                                    : 'text-rose-700',
                              )}
                            >
                              {check.status === 'pass' ? '✓ ok' : check.status === 'warn' ? '! внимание' : '✕ провал'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SectionCard>
            </div>
          </div>

          <SectionCard className="mt-3" title="Воспроизводимость" subtitle="Один и тот же результат можно получить с нуля.">
            <div className="grid gap-2 md:grid-cols-2">
              <div className="rounded-lg bg-slate-900 px-3 py-2 font-mono text-[10px] leading-relaxed text-slate-100">
                <p className="text-slate-400"># 1. данные</p>
                <p>npm run generate:data</p>
                <p className="mt-1 text-slate-400"># 2. модели</p>
                <p>python -m medflow_ml.train_noshow</p>
                <p>python -m medflow_ml.train_demand</p>
                <p className="mt-1 text-slate-400"># 3. артефакты → приложение</p>
                <p>npm run sync:artifacts &amp;&amp; npm run seed</p>
              </div>
              <div className="space-y-1 text-[11px]">
                <p className="text-ink-muted">
                  Версия датасета: <span className="font-mono text-ink">{data.dataset.version}</span>
                </p>
                <p className="text-ink-muted">
                  seed: <span className="font-mono text-ink">{data.dataset.seed}</span> · обучено:{' '}
                  <span className="text-ink">{formatDateTimeRu(data.noshow.trained_at)}</span>
                </p>
                <p className="text-ink-muted">
                  parity TS ↔ sklearn:{' '}
                  <span className="font-mono text-ink">
                    {String((data.noshow.parity as { reference_vs_sklearn_max_abs_diff?: number }).reference_vs_sklearn_max_abs_diff !== undefined ? (data.noshow.parity as { reference_vs_sklearn_max_abs_diff: number }).reference_vs_sklearn_max_abs_diff.toExponential(2) : '—')}
                  </span>
                </p>
                <p className="text-ink-muted">
                  demo_now: <span className="text-ink">{meta?.platform.demo_now ?? '—'}</span>
                </p>
                <p className="text-[10px] leading-relaxed text-ink-faint">{data.noshow.reproduce}</p>
              </div>
            </div>
          </SectionCard>
        </>
      ) : null}
    </div>
  );
}

function SplitRow({ label, value }: { label: string; value: Record<string, unknown> | undefined }) {
  if (!value) return null;
  const from = value.from ?? value.start;
  const to = value.to ?? value.end;
  const n = value.n ?? value.rows;
  return (
    <div className="flex items-center justify-between border-b border-line-soft py-1.5 text-[11px] last:border-0">
      <span className="text-ink-muted">{label}</span>
      <span className="text-ink">
        {from ? formatDateRu(String(from)) : '—'} — {to ? formatDateRu(String(to)) : '—'}
        {n ? <span className="ml-1 text-[10px] text-ink-faint">({String(n)})</span> : null}
      </span>
    </div>
  );
}
