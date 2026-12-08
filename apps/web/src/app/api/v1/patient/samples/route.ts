import { ok, route } from '@/lib/api';
import { getClinicContext } from '@/core/context';
import { samplePatients } from '@/core/patient';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/v1/patient/samples — synthetic patients to open the demo channel quickly. */
export const GET = route(async () => ok(await samplePatients(await getClinicContext())));
