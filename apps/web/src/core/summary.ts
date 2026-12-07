/**
 * Manager summary ("LLM-сводка" from P2) implemented as a deterministic summariser.
 *
 * Why not a real LLM call: the demo runs offline, without API keys, and every number in the
 * product must be reproducible. The brief allows "LLM summary"; a template-based summariser
 * over the same database rows satisfies the intent (a short natural-language brief for the
 * manager) while keeping the platform honest, reproducible and free of prompt-injection or
 * data-leak risks. The response is labelled `source: 'deterministic'` so nobody is misled.
 */

import { getClinicContext } from './context';
import { listRecommendations, getRecommendationStats, type RecommendationItem } from './recommendations';
import { formatDateRu, formatMinutes, formatTime } from '../lib/time';

export interface SummaryResponse {
  summary: string;
  generated_at: string;
  source: 'deterministic';
  inputs: { pending: number; accepted_today: number; branches: number };
  disclaimer: string;
}

const urgencyRu = (value: string) => (value === 'high' ? 'высокая срочность' : value === 'medium' ? 'средняя срочность' : 'плановая');

export async function buildManagerSummary(): Promise<SummaryResponse> {
  const ctx = await getClinicContext();
  const [pending, stats] = await Promise.all([
    listRecommendations({ status: 'pending', limit: 60 }, ctx),
    getRecommendationStats(ctx),
  ]);

  const date = formatDateRu(ctx.demoNow);
  const lines: string[] = [];

  if (pending.length === 0) {
    lines.push(`На ${date} рекомендаций, ожидающих решения, нет.`);
    lines.push(
      stats.counts.accepted > 0
        ? `Ранее подтверждено ${stats.counts.accepted} рекомендаций: суммарно добавлено ${formatMinutes(
            stats.accepted_effect.added_minutes,
          )} приёмного времени и +${stats.accepted_effect.avg_delta_pp.toFixed(1)} п.п. к средней загрузке смен.`
        : 'Лист ожидания и свободные слоты сейчас не пересекаются: жёсткие ограничения не позволяют предложить безопасную пару.',
    );
    return finish(lines, stats, 0);
  }

  const branches = new Set(pending.map((item) => item.slot.branch_id));
  const specialists = new Set(pending.map((item) => item.slot.specialty_name));
  const addedMinutes = pending.reduce((sum, item) => sum + item.expected_effect.slot_minutes, 0);
  const avgDelta = pending.reduce((sum, item) => sum + item.expected_effect.delta_pp, 0) / pending.length;
  const maxWait = Math.max(...pending.map((item) => item.candidate.waiting_days));

  lines.push(
    `На ${date} в очереди ${pending.length} рекомендаций по ${branches.size} филиалам и ${specialists.size} специальностям.`,
  );
  lines.push(
    `Их подтверждение добавит ${formatMinutes(addedMinutes)} приёмного времени и в среднем +${avgDelta.toFixed(
      1,
    )} п.п. к загрузке смен; самое длинное ожидание в очереди — ${maxWait} дн.`,
  );

  const top = [...pending].sort((a, b) => b.candidate.waiting_days - a.candidate.waiting_days).slice(0, 3);
  lines.push('Приоритет для звонков:');
  top.forEach((item: RecommendationItem, index) => {
    lines.push(
      `${index + 1}. ${item.candidate.patient_ref} (${item.candidate.entry_id}) — ждёт ${
        item.candidate.waiting_days
      } дн., ${urgencyRu(item.candidate.urgency)}; слот ${formatDateRu(item.slot.start_at)} ${formatTime(
        item.slot.start_at,
      )}, ${item.slot.specialty_name}, ${item.slot.branch_name.replace('MedLine ', '')}, ${
        item.slot.doctor_name
      }, каб. ${item.slot.room_id}.`,
    );
  });

  const allPassed = pending.every((item) => item.constraints_checked.every((check) => check.passed));
  lines.push(
    allPassed
      ? 'Все предложения прошли полный набор жёстких ограничений (специальность, филиал, будущее время, длительность, смена, отсутствие конфликтов врача/кабинета/пациента).'
      : 'Внимание: часть предложений содержит невыполненные ограничения — их нельзя подтверждать без ручной проверки.',
  );
  lines.push(
    'Решение принимает координатор: до подтверждения слот остаётся свободным, лист ожидания не меняется. Все решения фиксируются в журнале аудита.',
  );

  return finish(lines, stats, pending.length, branches.size);
}

function finish(
  lines: string[],
  stats: Awaited<ReturnType<typeof getRecommendationStats>>,
  pendingCount: number,
  branches = 0,
): SummaryResponse {
  return {
    summary: lines.join('\n'),
    generated_at: new Date().toISOString(),
    source: 'deterministic',
    inputs: {
      pending: pendingCount,
      accepted_today: stats.accepted_effect.appointments,
      branches,
    },
    disclaimer:
      'Сводка построена детерминированным суммаризатором по данным БД (без внешних LLM-вызовов). Числа совпадают с карточками рекомендаций и журналом аудита.',
  };
}
