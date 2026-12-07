/**
 * No-show inference + exact local explanations.
 *
 * The model is a logistic regression whose coefficients are exported by the Python pipeline.
 * Contributions are therefore *mathematically exact* (coef × value), not approximations from a
 * black box. The preprocessing spec is interpreted — not re-implemented — so training and
 * serving cannot drift (parity is asserted by `tests/risk.test.ts` against Python fixtures).
 */

import { CHANNEL_LABELS, SPECIALTY_LABELS } from './config';
import { getNoshowArtifact, type NoshowArtifact } from './model';

export interface RiskInput {
  appointment_id?: string;
  lead_time_days: number;
  previous_no_shows: number;
  previous_cancellations: number;
  previous_visits: number;
  historical_attendance_rate: number | null;
  is_new_patient: boolean;
  reminder_sent: boolean;
  confirmation_status: string;
  appointment_type: string;
  booking_channel: string;
  specialty: string;
  branch_id: string;
  scheduled_start_at: string;
}

export type RiskLevel = 'low' | 'medium' | 'high';

export interface FeatureContribution {
  name: string;
  group: string;
  value: number;
  contribution: number;
  direction: 'increase' | 'decrease' | 'neutral';
}

export interface FactorExplanation {
  group: string;
  label: string;
  detail: string;
  contribution: number;
  direction: 'increase' | 'decrease';
  actionable?: string;
}

export interface RiskPrediction {
  probability: number;
  logit: number;
  threshold: number;
  level: RiskLevel;
  level_label: string;
  model_version: string;
  trained_at: string;
  computed_at: string;
  base_rate: number;
  contributions: FeatureContribution[];
  factors: FactorExplanation[];
  action_simulation: {
    label: string;
    probability: number;
    delta_pp: number;
    description: string;
  } | null;
  disclaimer: string;
}

const GROUP_LABELS: Record<string, string> = {
  lead_time: 'Срок между записью и приёмом',
  history: 'История визитов пациента',
  patient_type: 'Тип пациента',
  reminder: 'Напоминание о приёме',
  confirmation: 'Подтверждение записи',
  visit_type: 'Тип приёма',
  channel: 'Канал записи',
  specialty: 'Специальность',
  branch: 'Филиал',
  time: 'Время приёма',
};

const DISCLAIMER =
  'Прогноз носит вероятностный характер и основан на статистических закономерностях. ' +
  'Он не является медицинским заключением и не может служить основанием для отказа в медицинской помощи.';

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

export function clinicHour(iso: string, offsetMinutes: number): number {
  const shifted = Date.parse(iso) + offsetMinutes * 60_000;
  return new Date(Math.floor(shifted / 3_600_000) * 3_600_000).getUTCHours();
}

export function clinicIsoWeekday(iso: string, offsetMinutes: number): number {
  const shifted = Date.parse(iso) + offsetMinutes * 60_000;
  const days = Math.floor(shifted / 86_400_000);
  return ((days + 3) % 7) + 1;
}

type DerivedValue = number | string;

/** Interprets the exported preprocessing spec — identical semantics to `features.py`. */
export function computeDerived(
  input: RiskInput,
  spec: NoshowArtifact['preprocessing']['spec'],
): Record<string, DerivedValue> {
  const out: Record<string, DerivedValue> = {};
  for (const [name, rule] of Object.entries(spec.derived)) {
    const rawValue = (input as unknown as Record<string, unknown>)[rule.field];
    switch (rule.op) {
      case 'log1p_clip': {
        const numeric = Number(rawValue ?? 0);
        out[name] = Math.min(Math.log1p(Math.max(Number.isFinite(numeric) ? numeric : 0, 0)), rule.clip_max ?? 3.4);
        break;
      }
      case 'min': {
        const numeric = Number(rawValue ?? 0);
        out[name] = Math.min(Number.isFinite(numeric) ? numeric : 0, rule.cap ?? 0);
        break;
      }
      case 'impute': {
        const numeric = rawValue === null || rawValue === undefined ? NaN : Number(rawValue);
        out[name] = Number.isFinite(numeric) ? numeric : (rule.impute ?? 0);
        break;
      }
      case 'bool01':
        out[name] = rawValue ? 1 : 0;
        break;
      case 'equals':
        out[name] = String(rawValue) === rule.value ? 1 : 0;
        break;
      case 'raw':
        out[name] = String(rawValue ?? '');
        break;
      case 'hour_bucket': {
        const hour = clinicHour(String(rawValue), rule.tz_offset_minutes ?? 300);
        out[name] = hour <= (rule.early_max_hour ?? 9) ? 'early' : hour >= (rule.late_min_hour ?? 16) ? 'late' : 'mid';
        break;
      }
      case 'weekday_iso':
        out[name] = String(clinicIsoWeekday(String(rawValue), rule.tz_offset_minutes ?? 300));
        break;
      default:
        out[name] = 0;
    }
  }
  return out;
}

export function riskLevelOf(probability: number, artifact: NoshowArtifact): RiskLevel {
  if (probability >= artifact.risk_categories.high) return 'high';
  if (probability >= artifact.risk_categories.medium) return 'medium';
  return 'low';
}

export const RISK_LEVEL_LABELS: Record<RiskLevel, string> = {
  low: 'Низкий риск',
  medium: 'Средний риск',
  high: 'Высокий риск',
};

export function predictRisk(input: RiskInput, artifactOverride?: NoshowArtifact | null): RiskPrediction | null {
  const artifact = artifactOverride ?? getNoshowArtifact();
  if (!artifact) return null;

  const derived = computeDerived(input, artifact.preprocessing.spec);
  let logit = artifact.preprocessing.intercept;
  const contributions: FeatureContribution[] = [];

  for (const feature of artifact.features) {
    const raw = derived[feature.source];
    const value =
      feature.kind === 'numeric' ? Number(raw ?? 0) : String(raw ?? '') === String(feature.value) ? 1 : 0;
    const contribution = feature.coef * value;
    logit += contribution;
    contributions.push({
      name: feature.name,
      group: feature.group,
      value,
      contribution,
      direction: contribution > 0.001 ? 'increase' : contribution < -0.001 ? 'decrease' : 'neutral',
    });
  }

  const probability = sigmoid(logit);
  const groups = new Map<string, number>();
  for (const item of contributions) {
    groups.set(item.group, (groups.get(item.group) ?? 0) + item.contribution);
  }

  const factors: FactorExplanation[] = [...groups.entries()]
    .filter(([, contribution]) => Math.abs(contribution) > 0.01)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 3)
    .map(([group, contribution]) => {
      const detail = describeFactor(group, input);
      return {
        group,
        label: GROUP_LABELS[group] ?? group,
        detail,
        contribution,
        direction: contribution > 0 ? 'increase' : 'decrease',
        actionable: actionableFor(group, input),
      };
    });

  return {
    probability,
    logit,
    threshold: artifact.threshold,
    level: riskLevelOf(probability, artifact),
    level_label: RISK_LEVEL_LABELS[riskLevelOf(probability, artifact)],
    model_version: artifact.model_version,
    trained_at: artifact.trained_at,
    computed_at: new Date().toISOString(),
    base_rate: artifact.metrics.test.base_rate,
    contributions: contributions.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)),
    factors,
    action_simulation: simulateAction(input, artifact),
    disclaimer: DISCLAIMER,
  };
}

function describeFactor(group: string, input: RiskInput): string {
  switch (group) {
    case 'lead_time':
      return `Запись создана за ${input.lead_time_days} дн. до приёма`;
    case 'history':
      return `Неявок: ${input.previous_no_shows}, отмен: ${input.previous_cancellations}` +
        (input.historical_attendance_rate !== null
          ? `, историческая посещаемость ${Math.round(input.historical_attendance_rate * 100)}%`
          : ', истории посещений нет');
    case 'patient_type':
      return input.is_new_patient ? 'Первичный пациент' : 'Повторный пациент';
    case 'reminder':
      return input.reminder_sent ? 'Напоминание отправлено' : 'Напоминание не отправлялось';
    case 'confirmation':
      return input.confirmation_status === 'confirmed' ? 'Запись подтверждена пациентом' : 'Запись не подтверждена';
    case 'visit_type':
      return input.appointment_type === 'follow_up' ? 'Повторный приём' : 'Первичный приём';
    case 'channel':
      return `Канал записи: ${CHANNEL_LABELS[input.booking_channel] ?? input.booking_channel}`;
    case 'specialty':
      return `Специальность: ${SPECIALTY_LABELS[input.specialty]?.ru ?? input.specialty}`;
    case 'branch':
      return 'Историческая частота неявок филиала';
    case 'time':
      return 'Время и день недели приёма';
    default:
      return '';
  }
}

function actionableFor(group: string, input: RiskInput): string | undefined {
  if (group === 'reminder' && !input.reminder_sent) return 'Отправить SMS/пуш-напоминание';
  if (group === 'confirmation' && input.confirmation_status !== 'confirmed') return 'Позвонить и подтвердить время';
  if (group === 'lead_time' && input.lead_time_days >= 14) return 'Предложить подтверждение за 48 часов';
  return undefined;
}

/**
 * Counterfactual: what happens if the coordinator confirms the appointment AND a reminder is
 * sent? Used by the "what-if" panel and by the outreach call-list prioritisation.
 */
export function simulateAction(input: RiskInput, artifactOverride?: NoshowArtifact | null) {
  const artifact = artifactOverride ?? getNoshowArtifact();
  if (!artifact) return null;
  const baseline = predictProbabilityOnly(input, artifact);
  const improved = predictProbabilityOnly(
    { ...input, reminder_sent: true, confirmation_status: 'confirmed' },
    artifact,
  );
  return {
    label: 'Напоминание + подтверждение',
    probability: improved,
    delta_pp: (improved - baseline) * 100,
    description:
      'Сценарий «отправить напоминание и подтвердить запись». Оценка основана на тех же ' +
      'коэффициентах модели и носит ориентировочный характер.',
  };
}

function predictProbabilityOnly(input: RiskInput, artifact: NoshowArtifact): number {
  const derived = computeDerived(input, artifact.preprocessing.spec);
  let logit = artifact.preprocessing.intercept;
  for (const feature of artifact.features) {
    const raw = derived[feature.source];
    const value =
      feature.kind === 'numeric' ? Number(raw ?? 0) : String(raw ?? '') === String(feature.value) ? 1 : 0;
    logit += feature.coef * value;
  }
  return sigmoid(logit);
}

/** Maps a DB appointment row onto the model input contract. */
export function appointmentToRiskInput(row: Record<string, any>): RiskInput {
  const attendanceRaw = row.historical_attendance_rate;
  return {
    appointment_id: row.appointment_id,
    lead_time_days: Number(row.lead_time_days ?? 0),
    previous_no_shows: Number(row.previous_no_shows ?? 0),
    previous_cancellations: Number(row.previous_cancellations ?? 0),
    previous_visits: Number(row.previous_visits ?? 0),
    historical_attendance_rate:
      attendanceRaw === null || attendanceRaw === undefined || attendanceRaw === ''
        ? null
        : Number(attendanceRaw),
    is_new_patient: Boolean(row.is_new_patient),
    reminder_sent: Boolean(row.reminder_sent),
    confirmation_status: String(row.confirmation_status ?? 'unconfirmed'),
    appointment_type: String(row.appointment_type ?? 'first_visit'),
    booking_channel: String(row.booking_channel ?? 'call'),
    specialty: String(row.specialty ?? 'therapy'),
    branch_id: String(row.branch_id ?? ''),
    scheduled_start_at: new Date(row.scheduled_start_at).toISOString(),
  };
}
