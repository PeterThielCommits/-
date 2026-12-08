import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { waitlistOverview } from '@/core/recommendations';
import { SPECIALTY_LABELS } from '@/core/config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/waitlist — active requests with transparent FIFO waiting time. */
export const GET = route(async () => {
  const ctx = await getClinicContext();
  const entries = await waitlistOverview(ctx);
  const active = entries.filter((entry) => entry.status === 'active');
  return ok({
    items: entries.map((entry) => ({
      ...entry,
      specialty_name: SPECIALTY_LABELS[entry.specialty]?.ru ?? entry.specialty,
    })),
    summary: {
      total: entries.length,
      active: active.length,
      offered: entries.filter((entry) => entry.status === 'offered').length,
      fulfilled: entries.filter((entry) => entry.status === 'fulfilled').length,
      avg_waiting_days:
        active.length > 0
          ? Math.round((active.reduce((sum, entry) => sum + entry.waiting_days, 0) / active.length) * 10) / 10
          : 0,
      max_waiting_days: active.reduce((max, entry) => Math.max(max, entry.waiting_days), 0),
    },
  });
});
