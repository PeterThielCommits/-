/**
 * MEDFLOW INTELLIGENCE — deterministic synthetic data generator.
 *
 * The generator is the single source of truth for demo data:
 *   • the running app seeds PostgreSQL/PGlite from it (`buildDataset`),
 *   • `scripts/export-data.ts` writes the same dataset to `data/synthetic/*.csv`,
 *     which the Python ML pipeline (`services/ml`) trains on.
 *
 * Design notes
 *   • Fully deterministic: one seeded PRNG (mulberry32, seed=42), no Date.now(),
 *     no Math.random(), no locale-dependent formatting.
 *   • Chronological generation: `previous_no_shows` / `previous_cancellations` /
 *     `historical_attendance_rate` are computed strictly from visits that ended **before**
 *     the current appointment — the no-show model can never see the future.
 *   • Realistic causal structure (lead time, reminders, confirmations, channel, specialty,
 *     branch, patient history) so upstream ML can learn genuine signal instead of noise.
 *   • No personal data: patients are opaque refs (PAT-0001…), doctors are synthetic codes,
 *     no names, no phone numbers, no IIN, no diagnoses.
 */

import { PLATFORM } from '../core/config';
import { addDays, atMinutes, dayKey, dayStartMs, diffDays, isoLocal, isoWeekday } from '../lib/time';

/* ------------------------------------------------------------------------------------ */
/* Types                                                                                 */
/* ------------------------------------------------------------------------------------ */

export type Rng = () => number;

export interface BranchRow {
  branch_id: string;
  name_ru: string;
  name_kz: string;
  city: string;
  city_zone: string;
  active: boolean;
}

export interface SpecialtyRow {
  specialty: string;
  name_ru: string;
  name_kz: string;
  default_duration_minutes: number;
  active: boolean;
}

export interface RoomRow {
  room_id: string;
  branch_id: string;
  room_type: string;
  floor: number;
  active: boolean;
}

export interface DoctorRow {
  doctor_id: string;
  branch_id: string;
  specialty: string;
  display_name_ru: string;
  display_name_kz: string;
  room_id: string;
  shift_template: string;
  active: boolean;
}

export interface ShiftRow {
  shift_id: string;
  branch_id: string;
  doctor_id: string;
  room_id: string;
  day: string;
  starts_at: string;
  ends_at: string;
  availability_status: string;
  capacity_minutes: number;
}

export interface PatientRow {
  patient_ref: string;
  segment: string;
  registered_at: string;
}

export interface AppointmentRow {
  appointment_id: string;
  branch_id: string;
  doctor_id: string;
  room_id: string;
  specialty: string;
  patient_ref: string;
  booking_created_at: string;
  scheduled_start_at: string;
  scheduled_end_at: string;
  duration_minutes: number;
  status: 'scheduled' | 'attended' | 'no_show' | 'cancelled';
  booking_channel: 'web' | 'call' | 'reception' | 'app';
  appointment_type: 'first_visit' | 'follow_up';
  lead_time_days: number;
  previous_no_shows: number;
  previous_cancellations: number;
  previous_visits: number;
  historical_attendance_rate: number | null;
  reminder_sent: boolean;
  confirmation_status: 'confirmed' | 'unconfirmed';
  is_new_patient: boolean;
  slot_id: string | null;
  outcome_recorded_at: string | null;
}

export interface SlotRow {
  slot_id: string;
  branch_id: string;
  doctor_id: string;
  room_id: string;
  specialty: string;
  shift_id: string;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  status: 'free' | 'booked' | 'blocked';
  appointment_id: string | null;
}

export interface WaitlistRow {
  entry_id: string;
  patient_ref: string;
  branch_id: string;
  specialty: string;
  required_duration_minutes: number;
  created_at: string;
  preferred_window: 'morning' | 'afternoon' | 'any';
  preferred_doctor_id: string | null;
  urgency: 'low' | 'medium' | 'high';
  status: 'active' | 'offered' | 'fulfilled' | 'expired';
  source: 'call' | 'web' | 'reception' | 'app' | 'referral';
  note: string | null;
}

export interface DatasetMeta {
  anchor_date: string;
  demo_now: string;
  seed: number;
  dataset_version: string;
  history_start: string;
  forecast_start: string;
  forecast_end: string;
  generated_at: string;
  horizon_end: string;
  counts: Record<string, number>;
}

export interface Dataset {
  meta: DatasetMeta;
  branches: BranchRow[];
  specialties: SpecialtyRow[];
  rooms: RoomRow[];
  doctors: DoctorRow[];
  shifts: ShiftRow[];
  patients: PatientRow[];
  appointments: AppointmentRow[];
  slots: SlotRow[];
  waitlist: WaitlistRow[];
}

/* ------------------------------------------------------------------------------------ */
/* PRNG                                                                                  */
/* ------------------------------------------------------------------------------------ */

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRand(seed: number) {
  const rng = mulberry32(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rng() * items.length)];
  const int = (min: number, max: number) => Math.floor(rng() * (max - min + 1)) + min;
  const chance = (p: number) => rng() < p;
  const weighted = <T>(items: readonly T[], weights: readonly number[]): T => {
    const total = weights.reduce((s, w) => s + w, 0);
    let x = rng() * total;
    for (let i = 0; i < items.length; i += 1) {
      x -= weights[i];
      if (x <= 0) return items[i];
    }
    return items[items.length - 1];
  };
  const lognormalDays = (mu: number, sigma: number) => {
    // Box-Muller (deterministic given rng)
    const u1 = Math.max(rng(), 1e-9);
    const u2 = rng();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return Math.exp(mu + sigma * z);
  };
  return { rng, pick, int, chance, weighted, lognormalDays };
}

/* ------------------------------------------------------------------------------------ */
/* Static clinic configuration                                                           */
/* ------------------------------------------------------------------------------------ */

interface BranchDef {
  id: string;
  code: string;
  nameRu: string;
  nameKz: string;
  city: string;
  zone: string;
  doctors: number;
  rooms: number;
  /** Multiplier applied to booking probability (demand). */
  demand: number;
  /** Additive logit shift for no-show behaviour. */
  noShowAdj: number;
}

const BRANCHES: BranchDef[] = [
  {
    id: 'BR-ALM-01',
    code: 'ALM1',
    nameRu: 'MedLine Алматы-Центр',
    nameKz: 'MedLine Алматы-Орталық',
    city: 'Алматы',
    zone: 'центр города',
    doctors: 7,
    rooms: 5,
    demand: 1.18,
    noShowAdj: 0.08,
  },
  {
    id: 'BR-ALM-02',
    code: 'ALM2',
    nameRu: 'MedLine Алматы-Юг',
    nameKz: 'MedLine Алматы-Оңтүстік',
    city: 'Алматы',
    zone: 'спальный район',
    doctors: 6,
    rooms: 5,
    demand: 1.02,
    noShowAdj: 0.02,
  },
  {
    id: 'BR-AST-01',
    code: 'AST1',
    nameRu: 'MedLine Астана-Есиль',
    nameKz: 'MedLine Астана-Есіл',
    city: 'Астана',
    zone: 'деловой центр',
    doctors: 6,
    rooms: 4,
    demand: 1.1,
    noShowAdj: -0.05,
  },
  {
    id: 'BR-SHY-01',
    code: 'SHY1',
    nameRu: 'MedLine Шымкент-Плаза',
    nameKz: 'MedLine Шымкент-Плаза',
    city: 'Шымкент',
    zone: 'пригород',
    doctors: 5,
    rooms: 4,
    demand: 0.92,
    noShowAdj: 0.04,
  },
];

interface SpecialtyDef {
  key: string;
  ru: string;
  kz: string;
  durations: number[];
  demand: number;
  noShowAdj: number;
}

const SPECIALTY_DEFS: SpecialtyDef[] = [
  { key: 'therapy', ru: 'Терапия', kz: 'Терапия', durations: [20, 30, 30, 30], demand: 1.35, noShowAdj: -0.1 },
  { key: 'cardiology', ru: 'Кардиология', kz: 'Кардиология', durations: [30, 30, 45], demand: 1.05, noShowAdj: 0.0 },
  { key: 'pediatrics', ru: 'Педиатрия', kz: 'Педиатрия', durations: [15, 20, 20], demand: 1.12, noShowAdj: -0.22 },
  { key: 'neurology', ru: 'Неврология', kz: 'Неврология', durations: [30, 45, 45], demand: 0.88, noShowAdj: 0.12 },
  { key: 'dermatology', ru: 'Дерматология', kz: 'Дерматология', durations: [20, 20, 30], demand: 0.82, noShowAdj: 0.16 },
  { key: 'endocrinology', ru: 'Эндокринология', kz: 'Эндокринология', durations: [30, 30, 45], demand: 0.85, noShowAdj: 0.06 },
];

/** How many doctors of each specialty each branch staffs (sum must equal branch.doctors). */
const BRANCH_STAFFING: Record<string, string[]> = {
  'BR-ALM-01': ['therapy', 'therapy', 'cardiology', 'pediatrics', 'neurology', 'dermatology', 'endocrinology'],
  'BR-ALM-02': ['therapy', 'therapy', 'cardiology', 'pediatrics', 'neurology', 'dermatology'],
  'BR-AST-01': ['therapy', 'cardiology', 'pediatrics', 'neurology', 'dermatology', 'endocrinology'],
  'BR-SHY-01': ['therapy', 'therapy', 'cardiology', 'pediatrics', 'dermatology'],
};

const SHIFT_TEMPLATES: Record<string, { start: number; end: number; weekdays: number[] }> = {
  day: { start: 9 * 60, end: 17 * 60, weekdays: [1, 2, 3, 4, 5] },
  morning: { start: 8 * 60, end: 13 * 60, weekdays: [1, 2, 3, 4, 5, 6] },
  evening: { start: 13 * 60, end: 19 * 60, weekdays: [1, 2, 3, 4, 5] },
  full: { start: 8 * 60, end: 16 * 60, weekdays: [1, 2, 3, 4, 5, 6] },
};

const TEMPLATE_CYCLE = ['day', 'morning', 'evening', 'full', 'morning', 'evening', 'day'];

const ROOM_TYPES = ['consult', 'consult', 'consult', 'procedure', 'diagnostics'];

const CHANNELS = ['web', 'call', 'reception', 'app'] as const;
type Channel = (typeof CHANNELS)[number];

const CHANNEL_WEIGHTS_PAST = [0.32, 0.24, 0.26, 0.18];
const CHANNEL_WEIGHTS_FUTURE = [0.38, 0.18, 0.16, 0.28];
const CHANNEL_NO_SHOW_ADJ: Record<Channel, number> = { web: 0.26, call: -0.12, reception: -0.24, app: 0.04 };

/* ------------------------------------------------------------------------------------ */
/* Math helpers                                                                          */
/* ------------------------------------------------------------------------------------ */

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const round3 = (x: number) => Math.round(x * 1000) / 1000;

/**
 * Ground-truth no-show propensity used by the generator.
 * The ML model in `services/ml` has to *recover* this structure from data — it is never
 * shared with the model (no target leakage), and the true latent patient factor is dropped.
 */
function trueNoShowLogit(input: {
  leadTimeDays: number;
  previousNoShows: number;
  previousCancellations: number;
  reminderSent: boolean;
  confirmed: boolean;
  channel: Channel;
  specialtyAdj: number;
  branchAdj: number;
  patientLatent: number;
  isNewPatient: boolean;
  hourOfDay: number;
  weekday: number;
  safetyNet: number;
}): number {
  let z = -1.85;
  z += 0.32 * Math.min(Math.log1p(Math.max(input.leadTimeDays, 0)), 3.4);
  z += 0.55 * Math.min(input.previousNoShows, 3);
  z += 0.26 * Math.min(input.previousCancellations, 2);
  z += input.reminderSent ? -0.5 : 0.12;
  z += input.confirmed ? -0.85 : 0.2;
  z += CHANNEL_NO_SHOW_ADJ[input.channel];
  z += input.specialtyAdj;
  z += input.branchAdj;
  z += input.patientLatent;
  z += input.isNewPatient ? 0.15 : -0.05;
  z += input.hourOfDay <= 9 ? 0.12 : input.hourOfDay >= 16 ? 0.18 : 0;
  z += input.weekday === 6 ? 0.1 : input.weekday === 1 ? 0.05 : 0;
  z -= Math.min(input.safetyNet, 2) * 0.08; // prior visits build habit of attendance
  return z;
}

/* ------------------------------------------------------------------------------------ */
/* Generator                                                                             */
/* ------------------------------------------------------------------------------------ */

export interface GeneratorOptions {
  seed?: number;
  anchorDate?: string;
  demoNowTime?: string;
  historyDays?: number;
  futureDays?: number;
  patientPoolSize?: number;
  waitlistSize?: number;
}

interface AppointmentDraft {
  appointment_id: string;
  branch: BranchDef;
  doctor: DoctorRow;
  room: RoomRow;
  shift: ShiftRow;
  specialty: SpecialtyDef;
  patient_ref: string;
  patientLatent: number;
  booking_created_at: number;
  start: number;
  duration: number;
  channel: Channel;
  appointment_type: 'first_visit' | 'follow_up';
  lead_time_days: number;
  reminder_sent: boolean;
  confirmation_status: 'confirmed' | 'unconfirmed';
  safetyNetPrior: number;
}

export function buildDataset(options: GeneratorOptions = {}): Dataset {
  const seed = options.seed ?? PLATFORM.seed;
  const anchorDate = options.anchorDate ?? PLATFORM.anchorDate;
  const demoNowTime = options.demoNowTime ?? PLATFORM.demoNowTime;
  const historyDays = options.historyDays ?? PLATFORM.historyDays;
  const futureDays = options.futureDays ?? PLATFORM.futureDays;
  const patientPoolSize = options.patientPoolSize ?? 2600;
  const waitlistSize = options.waitlistSize ?? 44;

  const R = makeRand(seed);
  const [demoHour, demoMinute] = demoNowTime.split(':').map(Number);
  const demoNow = atMinutes(anchorDate, demoHour * 60 + demoMinute);
  const historyStart = addDays(anchorDate, -historyDays);
  const horizonEnd = addDays(anchorDate, futureDays);

  /* ---------------------------------- branches / specialties ------------------------ */
  const branches: BranchRow[] = BRANCHES.map((b) => ({
    branch_id: b.id,
    name_ru: b.nameRu,
    name_kz: b.nameKz,
    city: b.city,
    city_zone: b.zone,
    active: true,
  }));

  const specialties: SpecialtyRow[] = SPECIALTY_DEFS.map((s) => ({
    specialty: s.key,
    name_ru: s.ru,
    name_kz: s.kz,
    default_duration_minutes: s.durations[Math.floor(s.durations.length / 2)],
    active: true,
  }));

  const specByKey = new Map(SPECIALTY_DEFS.map((s) => [s.key, s]));

  /* ---------------------------------- rooms / doctors ------------------------------ */
  const rooms: RoomRow[] = [];
  const doctors: DoctorRow[] = [];
  const roomByBranchDoctor = new Map<string, RoomRow>();

  for (const branch of BRANCHES) {
    const branchRooms: RoomRow[] = [];
    const roomOccupancy = new Map<string, Array<{ start: number; end: number }>>();
    for (let i = 0; i < branch.rooms; i += 1) {
      const room: RoomRow = {
        room_id: `RM-${branch.code}-${String(i + 1).padStart(2, '0')}`,
        branch_id: branch.id,
        room_type: ROOM_TYPES[i % ROOM_TYPES.length],
        floor: i < 3 ? 1 : 2,
        active: true,
      };
      branchRooms.push(room);
      rooms.push(room);
      roomOccupancy.set(room.room_id, []);
    }

    const staffing = BRANCH_STAFFING[branch.id] ?? [];
    staffing.forEach((specKey, index) => {
      const specialty = specByKey.get(specKey);
      if (!specialty) return;
      const templateKey = TEMPLATE_CYCLE[index % TEMPLATE_CYCLE.length];
      const template = SHIFT_TEMPLATES[templateKey];

      let assignedRoom: RoomRow | undefined = branchRooms.find((room) => {
        const occupied = roomOccupancy.get(room.room_id) ?? [];
        return occupied.every((slot) => slot.end <= template.start || slot.start >= template.end);
      });
      if (!assignedRoom) {
        // Overflow: create an additional room so that no two doctors ever share a room at
        // the same time (keeps the synthetic schedule free of impossible conflicts).
        assignedRoom = {
          room_id: `RM-${branch.code}-${String(branchRooms.length + 1).padStart(2, '0')}`,
          branch_id: branch.id,
          room_type: 'consult',
          floor: 2,
          active: true,
        };
        branchRooms.push(assignedRoom);
        rooms.push(assignedRoom);
        roomOccupancy.set(assignedRoom.room_id, []);
      }
      roomOccupancy.get(assignedRoom.room_id)!.push({ start: template.start, end: template.end });

      const n = String(index + 1).padStart(2, '0');
      const doctor: DoctorRow = {
        doctor_id: `DOC-${branch.code}-${n}`,
        branch_id: branch.id,
        specialty: specialty.key,
        display_name_ru: `Врач ${n} · ${specialty.ru}`,
        display_name_kz: `Дәрігер ${n} · ${specialty.kz}`,
        room_id: assignedRoom.room_id,
        shift_template: templateKey,
        active: true,
      };
      doctors.push(doctor);
      roomByBranchDoctor.set(doctor.doctor_id, assignedRoom);
    });
  }

  /* ---------------------------------- patients ------------------------------------- */
  const patients: PatientRow[] = [];
  const patientState = new Map<
    string,
    { latent: number; attended: number; noShows: number; cancellations: number; visits: number; intervals: Array<[number, number]> }
  >();

  for (let i = 0; i < patientPoolSize; i += 1) {
    const ref = `PAT-${String(i + 1).padStart(5, '0')}`;
    const segment = R.weighted(['new', 'returning', 'chronic'] as const, [0.3, 0.5, 0.2]);
    const latentBase = segment === 'chronic' ? -0.35 : segment === 'new' ? 0.25 : 0.0;
    const latent = clamp(latentBase + (R.rng() - 0.5) * 1.3, -1.2, 1.2);
    const registeredOffset = R.int(historyDays + 5, 900);
    patients.push({
      patient_ref: ref,
      segment,
      registered_at: isoLocal(demoNow - registeredOffset * 86_400_000),
    });
    patientState.set(ref, { latent, attended: 0, noShows: 0, cancellations: 0, visits: 0, intervals: [] });
  }

  const patientPool = patients.map((p) => p.patient_ref);
  const patientWeights = patients.map((p) => (p.segment === 'chronic' ? 1.8 : p.segment === 'returning' ? 1.2 : 0.8));

  /* ---------------------------------- shifts --------------------------------------- */
  const shifts: ShiftRow[] = [];
  const shiftByDoctorDay = new Map<string, ShiftRow>();

  for (let d = -historyDays; d <= futureDays; d += 1) {
    const day = addDays(anchorDate, d);
    const weekday = isoWeekday(day);
    if (weekday === 7) continue; // clinic closed on Sunday
    for (const doctor of doctors) {
      const template = SHIFT_TEMPLATES[doctor.shift_template];
      if (!template.weekdays.includes(weekday)) continue;
      if (R.chance(0.015)) continue; // occasional day off (sick leave / training)
      const start = atMinutes(day, template.start);
      const end = atMinutes(day, template.end);
      const shift: ShiftRow = {
        shift_id: `SH-${doctor.doctor_id.slice(4)}-${day.replace(/-/g, '')}`,
        branch_id: doctor.branch_id,
        doctor_id: doctor.doctor_id,
        room_id: doctor.room_id,
        day,
        starts_at: isoLocal(start),
        ends_at: isoLocal(end),
        availability_status: R.chance(0.04) ? 'partial' : 'available',
        capacity_minutes: template.end - template.start,
      };
      shifts.push(shift);
      shiftByDoctorDay.set(`${doctor.doctor_id}|${day}`, shift);
    }
  }

  /* ---------------------------------- appointment drafts --------------------------- */
  const drafts: AppointmentDraft[] = [];
  let appointmentSeq = 0;

  for (const shift of shifts) {
    const doctor = doctors.find((doc) => doc.doctor_id === shift.doctor_id)!;
    const branch = BRANCHES.find((b) => b.id === shift.branch_id)!;
    const specialty = specByKey.get(doctor.specialty)!;
    const room = roomByBranchDoctor.get(doctor.doctor_id)!;
    const template = SHIFT_TEMPLATES[doctor.shift_template];
    const day = shift.day;
    const isFutureDay = diffDays(day, anchorDate) > 0;
    const weekday = isoWeekday(day);

    const dayFactor =
      weekday === 1 ? 1.08 : weekday === 5 ? 0.96 : weekday === 6 ? 0.62 : 1.0;
    const trendFactor = 1 + (diffDays(day, historyStart) / Math.max(historyDays, 1)) * 0.06; // mild growth
    const baseBook = (isFutureDay ? 0.52 : 0.63) * branch.demand * specialty.demand * dayFactor * trendFactor;
    const pBook = clamp(baseBook, 0.12, 0.97);

    let cursorMinutes = template.start;
    const endMinutes = template.end;

    while (cursorMinutes + 15 <= endMinutes) {
      if (R.chance(0.2)) {
        cursorMinutes += 15;
        continue;
      }
      if (!R.chance(pBook)) {
        cursorMinutes += 15;
        continue;
      }
      const duration = R.pick(specialty.durations);
      if (cursorMinutes + duration > endMinutes) break;

      const start = atMinutes(day, cursorMinutes);
      const channel = R.weighted(CHANNELS, isFutureDay ? CHANNEL_WEIGHTS_FUTURE : CHANNEL_WEIGHTS_PAST);

      let leadDays: number;
      switch (channel) {
        case 'reception':
          leadDays = R.chance(0.6) ? 0 : R.int(1, 3);
          break;
        case 'call':
          leadDays = R.int(0, 8);
          break;
        case 'app':
          leadDays = R.int(1, 14);
          break;
        default:
          leadDays = Math.max(0, Math.round(R.lognormalDays(2.1, 0.75)));
          break;
      }
      leadDays = clamp(leadDays, 0, 45);

      let bookingCreated = start - leadDays * 86_400_000 - R.int(0, 14) * 3_600_000;
      if (isFutureDay && bookingCreated > demoNow) {
        bookingCreated = demoNow - R.int(1, 96) * 3_600_000;
        leadDays = Math.max(0, Math.round((start - bookingCreated) / 86_400_000));
      }
      if (bookingCreated >= start) bookingCreated = start - 3_600_000;

      const reminderSent = R.chance(leadDays >= 2 ? 0.85 : 0.32);
      const confirmed = R.chance(reminderSent ? 0.64 : 0.22);

      // Pick a patient who is not already booked at an overlapping time.
      // If no conflict-free patient is found the slot stays empty — the generator never
      // produces a physically impossible double booking.
      let patientRef: string | null = null;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const candidate = R.weighted(patientPool, patientWeights);
        const state = patientState.get(candidate)!;
        const overlaps = state.intervals.some(([s, e]) => start < e && s < start + duration);
        if (!overlaps) {
          patientRef = candidate;
          break;
        }
      }
      if (!patientRef) {
        cursorMinutes += duration;
        continue;
      }
      const pstate = patientState.get(patientRef)!;
      pstate.intervals.push([start, start + duration]);

      appointmentSeq += 1;
      drafts.push({
        appointment_id: `APT-${String(appointmentSeq).padStart(6, '0')}`,
        branch,
        doctor,
        room,
        shift,
        specialty,
        patient_ref: patientRef,
        patientLatent: pstate.latent,
        booking_created_at: bookingCreated,
        start,
        duration,
        channel,
        appointment_type: pstate.visits === 0 ? 'first_visit' : 'follow_up',
        lead_time_days: leadDays,
        reminder_sent: reminderSent,
        confirmation_status: confirmed ? 'confirmed' : 'unconfirmed',
        safetyNetPrior: pstate.visits,
      });

      cursorMinutes += duration + (R.chance(0.22) ? 15 : 0);
    }
  }

  /* ---------------------------------- outcomes (chronological) --------------------- */
  drafts.sort((a, b) => a.start - b.start || a.appointment_id.localeCompare(b.appointment_id));

  // Real clinics occasionally receive two overlapping requests from the same patient;
  // the later one is cancelled. This pass guarantees the dataset never contains a
  // physically impossible patient double booking (checked live by /api/v1/data-quality).
  const patientBusyUntil = new Map<string, number>();

  const appointments: AppointmentRow[] = drafts.map((draft) => {
    const state = patientState.get(draft.patient_ref)!;
    const busyUntil = patientBusyUntil.get(draft.patient_ref) ?? 0;
    const doubleBooked = draft.start < busyUntil;
    // Snapshot strictly pre-appointment history (no leakage of the current outcome).
    const priorAttended = state.attended;
    const priorNoShows = state.noShows;
    const priorCancellations = state.cancellations;
    const priorVisits = state.visits;
    const historyTotal = priorAttended + priorNoShows;
    const attendanceRate = historyTotal > 0 ? round3(priorAttended / historyTotal) : null;

    const z = trueNoShowLogit({
      leadTimeDays: draft.lead_time_days,
      previousNoShows: priorNoShows,
      previousCancellations: priorCancellations,
      reminderSent: draft.reminder_sent,
      confirmed: draft.confirmation_status === 'confirmed',
      channel: draft.channel,
      specialtyAdj: draft.specialty.noShowAdj,
      branchAdj: draft.branch.noShowAdj,
      patientLatent: draft.patientLatent,
      isNewPatient: priorVisits === 0,
      hourOfDay: Number.isFinite(draft.start) ? new Date(draft.start + 5 * 3_600_000).getUTCHours() : 9,
      weekday: isoWeekday(dayKey(draft.start)),
      safetyNet: priorVisits,
    });
    const pNoShow = clamp(sigmoid(z), 0.005, 0.95);

    const pCancel = clamp(0.035 + 0.004 * Math.min(draft.lead_time_days, 14) + (draft.confirmation_status === 'unconfirmed' ? 0.02 : 0), 0.01, 0.25);

    const isElapsed = draft.start + draft.duration * 60_000 <= demoNow;
    let status: AppointmentRow['status'] = 'scheduled';
    if (doubleBooked) {
      status = 'cancelled';
    } else if (isElapsed) {
      const cancelDraw = R.rng();
      const noShowDraw = R.rng();
      if (cancelDraw < pCancel) status = 'cancelled';
      else if (noShowDraw < pNoShow) status = 'no_show';
      else status = 'attended';
    } else if (R.chance(0.004)) {
      // Rare same-day last-minute cancellation among still-scheduled appointments.
      status = 'cancelled';
    }

    if (status !== 'cancelled') {
      patientBusyUntil.set(draft.patient_ref, draft.start + draft.duration * 60_000);
    }

    if (status === 'attended') {
      state.attended += 1;
      state.visits += 1;
    } else if (status === 'no_show') {
      state.noShows += 1;
      state.visits += 1;
    } else if (status === 'cancelled') {
      state.cancellations += 1;
    }

    return {
      appointment_id: draft.appointment_id,
      branch_id: draft.branch.id,
      doctor_id: draft.doctor.doctor_id,
      room_id: draft.room.room_id,
      specialty: draft.specialty.key,
      patient_ref: draft.patient_ref,
      booking_created_at: isoLocal(draft.booking_created_at),
      scheduled_start_at: isoLocal(draft.start),
      scheduled_end_at: isoLocal(draft.start + draft.duration * 60_000),
      duration_minutes: draft.duration,
      status,
      booking_channel: draft.channel,
      // Visit type must be known at booking time: it depends on prior history only.
      appointment_type: priorVisits === 0 ? 'first_visit' : 'follow_up',
      lead_time_days: draft.lead_time_days,
      previous_no_shows: priorNoShows,
      previous_cancellations: priorCancellations,
      previous_visits: priorAttended,
      historical_attendance_rate: attendanceRate,
      reminder_sent: draft.reminder_sent,
      confirmation_status: draft.confirmation_status,
      is_new_patient: priorVisits === 0,
      slot_id: null,
      outcome_recorded_at: isElapsed && status !== 'scheduled' ? isoLocal(draft.start + draft.duration * 60_000 + R.int(5, 90) * 60_000) : null,
    };
  });

  /* ---------------------------------- slots ---------------------------------------- */
  const futureShifts = shifts.filter((s) => diffDays(s.day, anchorDate) >= 0);
  const appointmentsByDoctorDay = new Map<string, AppointmentRow[]>();
  for (const appt of appointments) {
    if (appt.status === 'cancelled') continue;
    const key = `${appt.doctor_id}|${dayKey(Date.parse(appt.scheduled_start_at))}`;
    const list = appointmentsByDoctorDay.get(key);
    if (list) list.push(appt);
    else appointmentsByDoctorDay.set(key, [appt]);
  }
  for (const list of appointmentsByDoctorDay.values()) {
    list.sort((a, b) => Date.parse(a.scheduled_start_at) - Date.parse(b.scheduled_start_at));
  }

  const doctorById = new Map(doctors.map((doctor) => [doctor.doctor_id, doctor]));
  const slots: SlotRow[] = [];
  let slotSeq = 0;

  const slide = (shift: ShiftRow, fromMs: number, toMs: number) => {
    let minutes = Math.floor((toMs - fromMs) / 60_000);
    let cursorMs = fromMs;
    while (minutes >= 15) {
      const chunk = minutes >= 45 ? (R.chance(0.4) ? 45 : 30) : minutes >= 30 ? 30 : 15;
      slotSeq += 1;
      const blocked = R.chance(0.05);
      const doctor = doctorById.get(shift.doctor_id)!;
      slots.push({
        slot_id: `SLT-${String(slotSeq).padStart(6, '0')}`,
        branch_id: shift.branch_id,
        doctor_id: shift.doctor_id,
        room_id: shift.room_id,
        specialty: doctor?.specialty ?? 'therapy',
        shift_id: shift.shift_id,
        start_at: isoLocal(cursorMs),
        end_at: isoLocal(cursorMs + chunk * 60_000),
        duration_minutes: chunk,
        status: blocked ? 'blocked' : 'free',
        appointment_id: null,
      });
      minutes -= chunk;
      cursorMs += chunk * 60_000;
    }
  };

  for (const shift of futureShifts) {
    const day = shift.day;
    const startMinutes = Number(shift.starts_at.slice(11, 13)) * 60 + Number(shift.starts_at.slice(14, 16));
    const endMinutes = Number(shift.ends_at.slice(11, 13)) * 60 + Number(shift.ends_at.slice(14, 16));
    const shiftStartMs = atMinutes(day, startMinutes);
    const shiftEndMs = atMinutes(day, endMinutes);
    let cursor = diffDays(day, anchorDate) === 0 ? Math.max(shiftStartMs, demoNow) : shiftStartMs;
    if (cursor >= shiftEndMs) continue;

    const booked = appointmentsByDoctorDay.get(`${shift.doctor_id}|${day}`) ?? [];
    for (const appt of booked) {
      const apptStart = Date.parse(appt.scheduled_start_at);
      const apptEnd = Date.parse(appt.scheduled_end_at);
      if (apptEnd <= cursor) continue;
      if (apptStart > cursor) {
        slide(shift, cursor, Math.min(apptStart, shiftEndMs));
      }
      const maskedStart = Math.max(apptStart, cursor);
      if (apptEnd > maskedStart) {
        slotSeq += 1;
        const slotId = `SLT-${String(slotSeq).padStart(6, '0')}`;
        slots.push({
          slot_id: slotId,
          branch_id: shift.branch_id,
          doctor_id: shift.doctor_id,
          room_id: shift.room_id,
          specialty: appt.specialty,
          shift_id: shift.shift_id,
          start_at: isoLocal(maskedStart),
          end_at: isoLocal(apptEnd),
          duration_minutes: Math.round((apptEnd - maskedStart) / 60_000),
          status: 'booked',
          appointment_id: appt.appointment_id,
        });
        appt.slot_id = slotId;
      }
      cursor = Math.max(cursor, apptEnd);
      if (cursor >= shiftEndMs) break;
    }
    if (cursor < shiftEndMs) slide(shift, cursor, shiftEndMs);
  }

  /* ---------------------------------- waitlist ------------------------------------- */
  const waitlist: WaitlistRow[] = [];
  const waitlistSources: WaitlistRow['source'][] = ['call', 'web', 'reception', 'app', 'referral'];
  const activeSpecialties = Array.from(new Set(doctors.map((d) => d.specialty)));

  for (let i = 0; i < waitlistSize; i += 1) {
    const branch = R.pick(BRANCHES);
    const specialtyKey = R.weighted(
      activeSpecialties,
      activeSpecialties.map((key) => (specByKey.get(key)?.demand ?? 1) ** 2),
    );
    const specialty = specByKey.get(specialtyKey)!;
    const waitingDays = i < 8 ? R.int(11, 24) : R.int(1, 18);
    const preferredWindow = R.weighted(['morning', 'afternoon', 'any'] as const, [0.36, 0.28, 0.36]);
    const urgency = waitingDays >= 12 ? 'high' : waitingDays >= 6 ? 'medium' : 'low';
    const prefDoctor = R.chance(0.18)
      ? doctors.find((d) => d.branch_id === branch.id && d.specialty === specialtyKey)?.doctor_id ?? null
      : null;
    waitlist.push({
      entry_id: `WL-${String(i + 1).padStart(4, '0')}`,
      patient_ref: R.pick(patientPool),
      branch_id: branch.id,
      specialty: specialtyKey,
      required_duration_minutes: R.pick(specialty.durations),
      created_at: isoLocal(demoNow - waitingDays * 86_400_000 - R.int(0, 8) * 3_600_000),
      preferred_window: preferredWindow,
      preferred_doctor_id: prefDoctor,
      urgency,
      status: 'active',
      source: R.pick(waitlistSources),
      note: null,
    });
  }

  /* ---------------------------------- meta ----------------------------------------- */
  const counts = {
    branches: branches.length,
    specialties: specialties.length,
    rooms: rooms.length,
    doctors: doctors.length,
    shifts: shifts.length,
    patients: patients.length,
    appointments: appointments.length,
    appointments_history: appointments.filter((a) => a.status !== 'scheduled').length,
    appointments_future: appointments.filter((a) => a.status === 'scheduled').length,
    slots: slots.length,
    slots_free: slots.filter((s) => s.status === 'free').length,
    waitlist: waitlist.length,
  };

  return {
    meta: {
      anchor_date: anchorDate,
      demo_now: isoLocal(demoNow),
      seed,
      dataset_version: `${PLATFORM.datasetVersion}-seed${seed}`,
      history_start: historyStart,
      forecast_start: addDays(anchorDate, 1),
      forecast_end: addDays(anchorDate, PLATFORM.forecastHorizonDays),
      generated_at: isoLocal(demoNow),
      horizon_end: horizonEnd,
      counts,
    },
    branches,
    specialties,
    rooms,
    doctors,
    shifts,
    patients,
    appointments,
    slots,
    waitlist,
  };
}

/** Aggregated dataset facts used by the "Model status" screen. */
export function datasetFacts(dataset: Dataset) {
  const byStatus: Record<string, number> = {};
  for (const appt of dataset.appointments) {
    byStatus[appt.status] = (byStatus[appt.status] ?? 0) + 1;
  }
  const terminal = (byStatus.attended ?? 0) + (byStatus.no_show ?? 0);
  return {
    ...dataset.meta.counts,
    by_status: byStatus,
    no_show_rate_trainable: terminal > 0 ? (byStatus.no_show ?? 0) / terminal : 0,
    cancellation_rate: dataset.appointments.length > 0 ? (byStatus.cancelled ?? 0) / dataset.appointments.length : 0,
    history_days: dataset.meta ? diffDays(dataset.meta.anchor_date, dataset.meta.history_start) : 0,
    free_slot_minutes: dataset.slots
      .filter((s) => s.status === 'free')
      .reduce((sum, s) => sum + s.duration_minutes, 0),
  };
}
