/**
 * Недельный отчёт для руководителя — один экран / один PDF.
 *
 * Отчёт собирается из уже проверенных источников (агрегаты БД, прогноз, рекомендации, качество
 * данных, паспорт модели), поэтому цифры в отчёте совпадают с цифрами на дашбордах. Текст
 * «главное за неделю» формируется детерминированным суммаризатором: никаких внешних LLM и
 * выдуманных формулировок.
 */

import { ensureReady, getDb } from '../lib/db';
import { getClinicContext, type ClinicContext } from './context';
import type { Filters } from './filters';
import { getForecast } from './forecast';
import { getRecommendationStats } from './recommendations';
import { getDataQuality } from './quality';
import { addDays, dayKey } from '../lib/time';
import { getNoshowArtifact } from './model';

export interface WeeklyReport {
  meta: {
    title: string;
    subtitle: string;
    period: { from: string; to: string; label: string; days: number };
    forecast_horizon: { from: string; to: string; days: number };
    generated_at: string;
    demo_now: string;
    dataset_version: string;
    ml_enabled: boolean;
    prepared_for: string;
  };
  headline: { label: string; value: string; hint: string }[];
  week: {
    appointments: number;
    attended: number;
    no_show: number;
    cancelled: number;
    no_show_rate: number | null;
    booked_minutes: number;
    available_minutes: number;
    utilization: number | null;
    waitlist_active: number;
    max_wait_days: number;
  };
  risk: {
    model_available: boolean;
    scanned: number;
    high: number;
    medium: number;
    high_risk_minutes: number;
    recoverable_minutes: number;
    top: Array<{
      appointment_id: string;
      patient_ref: string;
      day: string;
      doctor: string;
      branch: string;
      probability: number;
      duration_minutes: number;
    }>;
  };
  forecast: {
    horizon_days: number;
    total_visits: number;
    baseline_total: number;
    wape_selected: number | null;
    wape_baseline: number | null;
    method: string;
    day_peak: { date: string; value: number } | null;
    day_low: { date: string; value: number } | null;
    gap_slots: number;
  };
  decisions: {
    pending: number;
    accepted: number;
    rejected: number;
    expired: number;
    conversion: number | null;
    added_minutes: number;
    avg_effect_pp: number;
    avg_waiting_days: number;
    audit_events: number;
  };
  quality: { status: string; passed: number; total: number; failed: number; warnings: number };
  model: {
    version: string | null;
    threshold: number | null;
    pr_auc: number | null;
    roc_auc: number | null;
    ece: number | null;
    parity_max_abs_diff: number | null;
  };
  actions: Array<{ title: string; detail: string; href: string; priority: 'high' | 'medium' | 'low' }>;
  summary_text: string;
  sources: string[];
  disclaimer: string;
}

const round = (value: number, digits = 1) => Math.round(value * 10 ** digits) / 10 ** digits;

export async function getWeeklyReport(filters: Filters, ctxIn?: ClinicContext): Promise<WeeklyReport> {
  const ctx = ctxIn ?? (await getClinicContext());
  await ensureReady();
  const db = await getDb();

  const periodFrom = addDays(ctx.anchorDate, -6);
  const periodTo = ctx.anchorDate;
  const fromIso = new Date(`${periodFrom}T00:00:00+05:00`).toISOString();
  const toIso = new Date(`${addDays(periodTo, 1)}T00:00:00+05:00`).toISOString();

  const scope = [filters.branch, filters.specialty];

  const weekRows = await db.query<Record<string, any>>(
    `SELECT count(*)::int AS appointments,
            count(*) FILTER (WHERE status = 'attended')::int AS attended,
            count(*) FILTER (WHERE status = 'no_show')::int AS no_show,
            count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
            -- То же определение, что и в KPI «Загрузка врачей» на обзоре: занятые минуты
            -- приёмов, включая ещё не наступившие (иначе отчёт и дашборд «разъезжаются»).
            COALESCE(sum(duration_minutes) FILTER (WHERE status IN ('attended','no_show','scheduled')), 0)::int AS booked_minutes
       FROM appointments
      WHERE scheduled_start_at >= $1 AND scheduled_start_at < $2
        AND ($3::text IS NULL OR branch_id = $3)
        AND ($4::text IS NULL OR specialty = $4)`,
    [fromIso, toIso, ...scope],
  );

  const shiftRows = await db.query<Record<string, any>>(
    `SELECT COALESCE(sum(capacity_minutes), 0)::int AS available_minutes
       FROM shifts
      WHERE starts_at >= $1 AND starts_at < $2
        AND ($3::text IS NULL OR branch_id = $3)`,
    [fromIso, toIso, filters.branch],
  );

  const waitlistRows = await db.query<Record<string, any>>(
    `SELECT count(*)::int AS active,
            COALESCE(max(FLOOR(EXTRACT(EPOCH FROM (to_timestamp($3, 'YYYY-MM-DD"T"HH24:MI:SSOF') - created_at)) / 86400)), 0)::int AS max_wait_days
       FROM waitlist
      WHERE status = 'active'
        AND ($1::text IS NULL OR branch_id = $1)
        AND ($2::text IS NULL OR specialty = $2)`,
    [filters.branch, filters.specialty, ctx.demoNow],
  );

  // Риск на горизонте 7 дней — та же логика, что на обзоре.
  const horizonToIso = new Date(`${addDays(ctx.anchorDate, 8)}T00:00:00+05:00`).toISOString();
  const riskRows = await db.query<Record<string, any>>(
    `SELECT a.appointment_id, a.patient_ref, a.scheduled_start_at, a.duration_minutes,
            a.status, a.confirmation_status, b.name_ru AS branch_name, d.display_name_ru AS doctor_name,
            a.branch_id, a.doctor_id, a.room_id, a.specialty, a.booking_channel, a.appointment_type,
            a.lead_time_days, a.previous_no_shows, a.previous_cancellations, a.previous_visits,
            a.historical_attendance_rate, a.is_new_patient, a.reminder_sent
       FROM appointments a
       JOIN branches b ON b.branch_id = a.branch_id
       JOIN doctors d ON d.doctor_id = a.doctor_id
      WHERE a.status = 'scheduled' AND a.scheduled_start_at >= $1 AND a.scheduled_start_at < $2
        AND ($3::text IS NULL OR a.branch_id = $3)
        AND ($4::text IS NULL OR a.specialty = $4)
      ORDER BY a.scheduled_start_at
      LIMIT 4000`,
    [new Date(ctx.demoNowMs).toISOString(), horizonToIso, ...scope],
  );

  const { appointmentToRiskInput, predictRisk } = await import('./risk');
  const scored = riskRows
    .map((row) => {
      const input = appointmentToRiskInput(row);
      const prediction = ctx.mlEnabled ? predictRisk(input) : null;
      return {
        row,
        probability: prediction?.probability ?? null,
        level: prediction?.level ?? null,
      };
    })
    .filter((item) => item.probability !== null);

  const high = scored.filter((item) => item.level === 'high');
  const medium = scored.filter((item) => item.level === 'medium');
  const highMinutes = high.reduce((sum, item) => sum + Number(item.row.duration_minutes ?? 0), 0);

  const top = [...high]
    .sort((a, b) => (b.probability ?? 0) - (a.probability ?? 0))
    .slice(0, 5)
    .map((item) => ({
      appointment_id: String(item.row.appointment_id),
      patient_ref: String(item.row.patient_ref),
      day: dayKey(Date.parse(String(item.row.scheduled_start_at))),
      doctor: String(item.row.doctor_name),
      branch: String(item.row.branch_name),
      probability: round(item.probability ?? 0, 3),
      duration_minutes: Number(item.row.duration_minutes ?? 0),
    }));

  const [forecast, decisionStats, quality] = await Promise.all([
    getForecast(filters, ctx),
    getRecommendationStats(ctx),
    getDataQuality(ctx),
  ]);

  const week = weekRows[0] ?? {};
  const appointments = Number(week.appointments ?? 0);
  const attended = Number(week.attended ?? 0);
  const noShow = Number(week.no_show ?? 0);
  const bookedMinutes = Number(week.booked_minutes ?? 0);
  const availableMinutes = Number(shiftRows[0]?.available_minutes ?? 0);
  const noShowRate = attended + noShow > 0 ? noShow / (attended + noShow) : null;
  const utilization = availableMinutes > 0 ? bookedMinutes / availableMinutes : null;

  const decisions = decisionStats.counts;
  const decided = decisions.accepted + decisions.rejected;
  const conversion = decided > 0 ? decisions.accepted / decided : null;

  const forecastDays = forecast.forecast ?? [];
  const sortedDays = [...forecastDays].sort((a, b) => b.yhat - a.yhat);
  const peak = sortedDays[0];
  const low = [...forecastDays].filter((day) => day.yhat > 0).sort((a, b) => a.yhat - b.yhat)[0];

  const artifact = getNoshowArtifact();
  const test = (artifact?.metrics as any)?.test;

  const model = {
    version: artifact?.model_version ?? null,
    threshold: artifact?.threshold ?? null,
    pr_auc: test?.pr_auc ?? null,
    roc_auc: test?.roc_auc ?? null,
    ece: (artifact?.calibration as any)?.ece ?? null,
    parity_max_abs_diff: (artifact as any)?.parity?.reference_vs_sklearn_max_abs_diff ?? null,
  };

  const actions: WeeklyReport['actions'] = [];
  if (high.length > 0) {
    actions.push({
      title: `Обзвонить ${high.length} записей с высоким риском`,
      detail: `Под угрозой ${Math.round(highMinutes)} минут приёма. Приоритет — неподтверждённые записи с наибольшим сроком ожидания.`,
      href: '/outreach',
      priority: 'high',
    });
  }
  if (forecast.totals && forecast.totals.forecast > 0) {
    actions.push({
      title: 'Сверить прогноз спроса с расписанием',
      detail: `Прогноз на 7 дней: ${Math.round(forecast.totals.forecast)} визитов. Пик — ${peak?.date ?? '—'}, провал — ${low?.date ?? '—'}.`,
      href: '/forecast',
      priority: 'medium',
    });
  }
  if (decisions.pending > 0) {
    actions.push({
      title: `Принять ${decisions.pending} решений по рекомендациям`,
      detail: 'Каждое предложение уже проверено по девяти ограничениям; требуется подтверждение сотрудника.',
      href: '/recommendations',
      priority: 'high',
    });
  }
  if (quality.summary.failed > 0) {
    actions.push({
      title: 'Разобрать проблемы качества данных',
      detail: `Провалено проверок: ${quality.summary.failed}. Подробности — на экране статуса модели.`,
      href: '/model',
      priority: 'high',
    });
  }
  if (actions.length === 0) {
    actions.push({
      title: 'Неделя без критичных отклонений',
      detail: 'Показатели в норме. Следующий шаг — проверить сценарии на следующую неделю.',
      href: '/simulator',
      priority: 'low',
    });
  }

  const summaryText = [
    `За неделю ${periodFrom} — ${periodTo} в сети ${appointments} записей; доля неявок ${
      noShowRate === null ? 'не определена' : `${Math.round(noShowRate * 100)} %`
    }, загрузка врачей ${utilization === null ? 'не определена' : `${Math.round(utilization * 100)} %`}.`,
    ctx.mlEnabled
      ? `Модель оценила ${scored.length} будущих записей: ${high.length} в зоне высокого риска (${Math.round(highMinutes)} мин приёма).`
      : 'ML отключена: риск неявки не рассчитывался, показатели риска не приводятся.',
    `Прогноз спроса на 7 дней — ${Math.round(forecast.totals?.forecast ?? 0)} визитов, WAPE выбранной модели ${
      forecast.metrics?.selected ? `${(forecast.metrics.selected.wape * 100).toFixed(1)} %` : 'н/д'
    } против baseline ${forecast.metrics?.baseline ? `${(forecast.metrics.baseline.wape * 100).toFixed(1)} %` : 'н/д'}.`,
    decisions.total > 0
      ? `По рекомендациям принято ${decisions.accepted} подтверждений и ${decisions.rejected} отказов; конверсия ${
          conversion === null ? 'н/д' : `${Math.round(conversion * 100)} %`
        }.`
      : 'Рекомендации на этой неделе не формировались.',
  ].join(' ');

  return {
    meta: {
      title: 'Операционный отчёт недели',
      subtitle: 'Сводка для руководителя сети: поток, риск, прогноз, решения',
      period: { from: periodFrom, to: periodTo, label: `${periodFrom} — ${periodTo}`, days: 7 },
      forecast_horizon: {
        from: addDays(ctx.anchorDate, 1),
        to: addDays(ctx.anchorDate, 7),
        days: 7,
      },
      generated_at: new Date().toISOString(),
      demo_now: ctx.demoNow,
      dataset_version: ctx.datasetVersion,
      ml_enabled: ctx.mlEnabled,
      prepared_for: filters.branch
        ? `Филиал: ${filters.branch}`
        : filters.specialty
          ? `Специальность: ${filters.specialty}`
          : 'Вся сеть',
    },
    headline: [
      {
        label: 'Записи за неделю',
        value: appointments.toLocaleString('ru-RU'),
        hint: `Врачи приняли ${attended}, не пришли ${noShow}`,
      },
      {
        label: 'Доля неявок',
        value: noShowRate === null ? '—' : `${Math.round(noShowRate * 100)} %`,
        hint: noShowRate === null ? 'Нет завершённых визитов' : `Расчёт: ${noShow} неявок из ${attended + noShow}`,
      },
      {
        label: 'Загрузка врачей',
        value: utilization === null ? '—' : `${Math.round(utilization * 100)} %`,
        hint: `${Math.round(bookedMinutes / 60)} ч занято из ${Math.round(availableMinutes / 60)} ч смен`,
      },
      {
        label: 'Высокий риск',
        value: ctx.mlEnabled ? String(high.length) : 'н/д',
        hint: ctx.mlEnabled ? `${Math.round(highMinutes)} минут под угрозой` : 'ML отключена',
      },
    ],
    week: {
      appointments,
      attended,
      no_show: noShow,
      cancelled: Number(week.cancelled ?? 0),
      no_show_rate: noShowRate === null ? null : round(noShowRate, 3),
      booked_minutes: bookedMinutes,
      available_minutes: availableMinutes,
      utilization: utilization === null ? null : round(utilization, 3),
      waitlist_active: Number(waitlistRows[0]?.active ?? 0),
      max_wait_days: Number(waitlistRows[0]?.max_wait_days ?? 0),
    },
    risk: {
      model_available: ctx.mlEnabled,
      scanned: scored.length,
      high: high.length,
      medium: medium.length,
      high_risk_minutes: highMinutes,
      recoverable_minutes: Math.round(highMinutes * 0.25),
      top,
    },
    forecast: {
      horizon_days: 7,
      total_visits: round(forecast.totals?.forecast ?? 0, 0),
      baseline_total: round(forecast.totals?.baseline ?? 0, 0),
      wape_selected: forecast.metrics?.selected?.wape ?? null,
      wape_baseline: forecast.metrics?.baseline?.wape ?? null,
      method: forecast.meta?.method_label ?? forecast.meta?.method ?? '—',
      day_peak: peak ? { date: peak.date, value: round(peak.yhat, 0) } : null,
      day_low: low ? { date: low.date, value: round(low.yhat, 0) } : null,
      gap_slots: Math.round(forecast.totals?.forecast ?? 0) - Math.round(forecast.totals?.baseline ?? 0),
    },
    decisions: {
      pending: decisions.pending,
      accepted: decisions.accepted,
      rejected: decisions.rejected,
      expired: decisions.expired,
      conversion: conversion === null ? null : round(conversion, 3),
      added_minutes: decisionStats.accepted_effect.added_minutes,
      avg_effect_pp: decisionStats.accepted_effect.avg_delta_pp,
      avg_waiting_days: decisionStats.accepted_effect.avg_waiting_days,
      audit_events: decisions.total,
    },
    quality: {
      status: quality.summary.status,
      passed: quality.summary.passed,
      total: quality.summary.total_checks,
      failed: quality.summary.failed,
      warnings: quality.summary.warnings,
    },
    model,
    actions,
    summary_text: summaryText,
    sources: [
      'appointments, shifts, waitlist — PostgreSQL (демо-срез)',
      'прогноз спроса — demand-v1.0.0 (services/ml/artifacts)',
      'риск неявки — noshow-lr-v1.0.0 через /api/v1/appointments/{id}/risk',
      'качество данных — 10 живых SQL-проверок /api/v1/data-quality',
    ],
    disclaimer:
      'Отчёт построен на синтетических данных демонстрационного контура. Показатели риска — ' +
      'вероятностная оценка, а не медицинское заключение.',
  };
}
