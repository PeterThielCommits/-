-- =====================================================================================
-- MEDFLOW INTELLIGENCE — migration 002: unmet demand, patient channel, consent.
-- Idempotent: safe to run on every bootstrap and on databases created by build v1.
-- =====================================================================================

-- Patient consent for a proposed slot. NULL = no answer yet: silence is never consent
-- and never a cancellation.
ALTER TABLE recommendations ADD COLUMN IF NOT EXISTS patient_consent text;
ALTER TABLE recommendations ADD COLUMN IF NOT EXISTS patient_consent_at timestamptz;

-- Unmet demand: requests for which no suitable time was found at the moment of contact.
-- These are *registered* requests only — not an estimate of total market demand.
CREATE TABLE IF NOT EXISTS unmet_demand (
  id                        text PRIMARY KEY,
  dedupe_key                text NOT NULL,
  patient_ref               text NOT NULL,
  specialty                 text NOT NULL REFERENCES specialties(specialty),
  branch_id                 text REFERENCES branches(branch_id),        -- NULL = any branch
  preferred_period          text NOT NULL DEFAULT 'any',
  preferred_from            date NOT NULL,
  preferred_to              date NOT NULL,
  required_duration_minutes integer NOT NULL,
  reason_code               text NOT NULL,
  accepts_alternative       boolean NOT NULL DEFAULT false,
  channel                   text NOT NULL DEFAULT 'call',
  status                    text NOT NULL DEFAULT 'open',
  waitlist_entry_id         text,
  created_at                timestamptz NOT NULL,
  resolved_at               timestamptz,
  created_by                text NOT NULL,
  CONSTRAINT unmet_duration_positive CHECK (required_duration_minutes > 0),
  CONSTRAINT unmet_period_order CHECK (preferred_to >= preferred_from),
  CONSTRAINT unmet_period_enum CHECK (preferred_period IN ('morning','afternoon','any')),
  CONSTRAINT unmet_status_enum CHECK (status IN ('open','converted','withdrawn')),
  CONSTRAINT unmet_reason_enum CHECK (reason_code IN
    ('no_free_slot','no_matching_window','duration_too_long','branch_unavailable','doctor_unavailable','other'))
);
-- Database-level de-duplication: one *open* request per patient × specialty × branch.
CREATE UNIQUE INDEX IF NOT EXISTS uq_unmet_open ON unmet_demand (dedupe_key) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_unmet_status ON unmet_demand (status, created_at);

-- Patient channel requests (demo channel instead of SMS/WhatsApp). A request changes
-- nothing by itself: staff approval applies it inside a transaction.
CREATE TABLE IF NOT EXISTS patient_requests (
  id              text PRIMARY KEY,
  appointment_id  text NOT NULL REFERENCES appointments(appointment_id),
  patient_ref     text NOT NULL,
  request_type    text NOT NULL,
  status          text NOT NULL DEFAULT 'pending',
  note            text,
  channel         text NOT NULL DEFAULT 'patient_portal',
  created_at      timestamptz NOT NULL,
  decided_at      timestamptz,
  decided_by      text,
  outcome         jsonb,
  CONSTRAINT patient_requests_type_enum CHECK (request_type IN ('cancel','reschedule')),
  CONSTRAINT patient_requests_status_enum CHECK (status IN ('pending','approved','declined'))
);
-- One open request per appointment: a double tap in the patient app cannot duplicate it.
CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_request_pending ON patient_requests (appointment_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_patient_requests_status ON patient_requests (status, created_at);

-- Waitlist de-duplication guard for runtime inserts (patient channel, unmet demand).
CREATE INDEX IF NOT EXISTS idx_waitlist_patient ON waitlist (patient_ref, specialty, status);
