-- =====================================================================================
-- MEDFLOW INTELLIGENCE — canonical PostgreSQL schema (v1)
--
-- Single dialect for both targets:
--   • local dev / demo  → embedded PostgreSQL (PGlite, wasm)
--   • production        → managed PostgreSQL (Supabase)
--
-- Conventions
--   • Only synthetic data. `patient_ref` is an opaque reference (no names, no IIN,
--     no phones) and is never used as a model feature.
--   • All instants are `timestamptz`; the clinic operates in Asia/Almaty (UTC+5).
--   • All ids are human-readable text keys so that audit trails stay readable in the UI.
--   • The file is idempotent (IF NOT EXISTS) — it is executed on every bootstrap.
-- =====================================================================================

CREATE TABLE IF NOT EXISTS branches (
  branch_id     text PRIMARY KEY,
  name_ru       text NOT NULL,
  name_kz       text NOT NULL,
  city          text NOT NULL,
  city_zone     text NOT NULL,
  active        boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS specialties (
  specialty                 text PRIMARY KEY,
  name_ru                   text NOT NULL,
  name_kz                   text NOT NULL,
  default_duration_minutes  integer NOT NULL,
  active                    boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS rooms (
  room_id    text PRIMARY KEY,
  branch_id  text NOT NULL REFERENCES branches(branch_id),
  room_type  text NOT NULL,
  floor      integer NOT NULL DEFAULT 1,
  active     boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS doctors (
  doctor_id        text PRIMARY KEY,
  branch_id        text NOT NULL REFERENCES branches(branch_id),
  specialty        text NOT NULL REFERENCES specialties(specialty),
  display_name_ru  text NOT NULL,
  display_name_kz  text NOT NULL,
  room_id          text REFERENCES rooms(room_id),
  shift_template   text NOT NULL DEFAULT 'day',
  active           boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS shifts (
  shift_id             text PRIMARY KEY,
  branch_id            text NOT NULL REFERENCES branches(branch_id),
  doctor_id            text NOT NULL REFERENCES doctors(doctor_id),
  room_id              text NOT NULL REFERENCES rooms(room_id),
  day                  date NOT NULL,
  starts_at            timestamptz NOT NULL,
  ends_at              timestamptz NOT NULL,
  availability_status  text NOT NULL DEFAULT 'available',
  capacity_minutes     integer NOT NULL,
  CONSTRAINT shifts_time_valid CHECK (ends_at > starts_at),
  CONSTRAINT shifts_duration_valid CHECK (capacity_minutes > 0)
);

CREATE TABLE IF NOT EXISTS patients (
  patient_ref    text PRIMARY KEY,
  segment        text NOT NULL,
  registered_at  timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS appointments (
  appointment_id            text PRIMARY KEY,
  branch_id                 text NOT NULL REFERENCES branches(branch_id),
  doctor_id                 text NOT NULL REFERENCES doctors(doctor_id),
  room_id                   text NOT NULL REFERENCES rooms(room_id),
  specialty                 text NOT NULL REFERENCES specialties(specialty),
  patient_ref               text NOT NULL,
  booking_created_at        timestamptz NOT NULL,
  scheduled_start_at        timestamptz NOT NULL,
  scheduled_end_at          timestamptz NOT NULL,
  duration_minutes          integer NOT NULL,
  status                    text NOT NULL,
  booking_channel           text NOT NULL,
  appointment_type          text NOT NULL,
  lead_time_days            integer NOT NULL,
  previous_no_shows         integer NOT NULL DEFAULT 0,
  previous_cancellations    integer NOT NULL DEFAULT 0,
  previous_visits           integer NOT NULL DEFAULT 0,
  historical_attendance_rate numeric(4,3),
  reminder_sent             boolean NOT NULL DEFAULT false,
  confirmation_status       text NOT NULL DEFAULT 'unconfirmed',
  is_new_patient            boolean NOT NULL DEFAULT false,
  slot_id                   text,
  outcome_recorded_at       timestamptz,
  created_by                text NOT NULL DEFAULT 'synthetic',
  CONSTRAINT appointments_status_enum CHECK (status IN ('scheduled','attended','no_show','cancelled')),
  CONSTRAINT appointments_duration_positive CHECK (duration_minutes > 0),
  CONSTRAINT appointments_time_order CHECK (scheduled_end_at > scheduled_start_at),
  CONSTRAINT appointments_booking_before_visit CHECK (booking_created_at <= scheduled_start_at)
);

CREATE TABLE IF NOT EXISTS slots (
  slot_id            text PRIMARY KEY,
  branch_id          text NOT NULL REFERENCES branches(branch_id),
  doctor_id          text NOT NULL REFERENCES doctors(doctor_id),
  room_id            text NOT NULL REFERENCES rooms(room_id),
  specialty          text NOT NULL REFERENCES specialties(specialty),
  shift_id           text NOT NULL REFERENCES shifts(shift_id),
  start_at           timestamptz NOT NULL,
  end_at             timestamptz NOT NULL,
  duration_minutes   integer NOT NULL,
  status             text NOT NULL,
  appointment_id     text,
  CONSTRAINT slots_status_enum CHECK (status IN ('free','booked','blocked')),
  CONSTRAINT slots_duration_positive CHECK (duration_minutes > 0),
  CONSTRAINT slots_time_order CHECK (end_at > start_at)
);

CREATE TABLE IF NOT EXISTS waitlist (
  entry_id                  text PRIMARY KEY,
  patient_ref               text NOT NULL,
  branch_id                 text NOT NULL REFERENCES branches(branch_id),
  specialty                 text NOT NULL REFERENCES specialties(specialty),
  required_duration_minutes integer NOT NULL,
  created_at                timestamptz NOT NULL,
  preferred_window          text NOT NULL DEFAULT 'any',
  preferred_doctor_id       text,
  urgency                   text NOT NULL DEFAULT 'low',
  status                    text NOT NULL DEFAULT 'active',
  source                    text NOT NULL,
  note                      text,
  CONSTRAINT waitlist_status_enum CHECK (status IN ('active','offered','fulfilled','expired')),
  CONSTRAINT waitlist_duration_positive CHECK (required_duration_minutes > 0)
);

CREATE TABLE IF NOT EXISTS recommendations (
  id                  text PRIMARY KEY,
  slot_id             text NOT NULL,
  waitlist_entry_id   text NOT NULL,
  score               numeric(6,4) NOT NULL,
  rank                integer,
  constraints_checked jsonb NOT NULL,
  rationale           text NOT NULL,
  expected_effect     jsonb NOT NULL,
  risk_context        jsonb,
  status              text NOT NULL DEFAULT 'pending',
  model_version       text,
  batch_id            text,
  created_at          timestamptz NOT NULL,
  decided_at          timestamptz,
  -- Extension over the ТЗ schema: the appointment created after a human approval.
  -- It keeps the link auditable without joining through timestamps.
  appointment_id      text,
  CONSTRAINT recommendations_status_enum CHECK (status IN ('pending','accepted','rejected','expired'))
);

CREATE TABLE IF NOT EXISTS audit_events (
  id                text PRIMARY KEY,
  recommendation_id text,
  entity_type       text NOT NULL,
  entity_id         text,
  actor_role        text NOT NULL,
  action            text NOT NULL,
  reason_code       text,
  reason            text,
  payload           jsonb,
  created_at        timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS outreach_tasks (
  id              text PRIMARY KEY,
  appointment_id  text,
  patient_ref     text,
  branch_id       text,
  channel         text NOT NULL DEFAULT 'call',
  priority        text NOT NULL DEFAULT 'medium',
  reason          text NOT NULL,
  status          text NOT NULL DEFAULT 'open',
  created_at      timestamptz NOT NULL,
  completed_at    timestamptz,
  created_by      text NOT NULL DEFAULT 'coordinator',
  CONSTRAINT outreach_status_enum CHECK (status IN ('open','done','skipped'))
);

CREATE TABLE IF NOT EXISTS system_meta (
  key         text PRIMARY KEY,
  value       text,
  updated_at  timestamptz NOT NULL
);

-- -------------------------------------------------------------------------------------
-- Indexes tuned for the dashboard / inference query patterns
-- -------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_appt_start            ON appointments (scheduled_start_at);
CREATE INDEX IF NOT EXISTS idx_appt_branch_start     ON appointments (branch_id, scheduled_start_at);
CREATE INDEX IF NOT EXISTS idx_appt_specialty_start   ON appointments (specialty, scheduled_start_at);
CREATE INDEX IF NOT EXISTS idx_appt_status            ON appointments (status);
CREATE INDEX IF NOT EXISTS idx_appt_patient           ON appointments (patient_ref, scheduled_start_at);
CREATE INDEX IF NOT EXISTS idx_appt_doctor_start      ON appointments (doctor_id, scheduled_start_at);
CREATE INDEX IF NOT EXISTS idx_appt_room_start        ON appointments (room_id, scheduled_start_at);
CREATE INDEX IF NOT EXISTS idx_slots_start_status     ON slots (start_at, status);
CREATE INDEX IF NOT EXISTS idx_slots_branch_spec      ON slots (branch_id, specialty, status, start_at);
CREATE INDEX IF NOT EXISTS idx_slots_doctor           ON slots (doctor_id, start_at);
CREATE INDEX IF NOT EXISTS idx_slots_room             ON slots (room_id, start_at);
CREATE INDEX IF NOT EXISTS idx_shifts_doctor_day      ON shifts (doctor_id, day);
CREATE INDEX IF NOT EXISTS idx_shifts_day             ON shifts (day);
CREATE INDEX IF NOT EXISTS idx_waitlist_status        ON waitlist (status, created_at);
CREATE INDEX IF NOT EXISTS idx_recs_status            ON recommendations (status, created_at);

-- Forward-compatible migrations: every statement below is idempotent, so this file stays
-- safe to re-execute on databases created by an earlier build.
ALTER TABLE recommendations ADD COLUMN IF NOT EXISTS appointment_id text;
CREATE INDEX IF NOT EXISTS idx_audit_created          ON audit_events (created_at);
CREATE INDEX IF NOT EXISTS idx_outreach_status        ON outreach_tasks (status, created_at);
