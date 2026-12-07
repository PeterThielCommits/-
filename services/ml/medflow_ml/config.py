"""MEDFLOW INTELLIGENCE — ML configuration (single source of truth for the pipeline)."""

from __future__ import annotations

from pathlib import Path

SEED = 42
HORIZON_DAYS = 7

REPO_ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = REPO_ROOT / "data" / "synthetic"
ARTIFACT_DIR = REPO_ROOT / "services" / "ml" / "artifacts"
REPORT_DIR = REPO_ROOT / "services" / "ml" / "reports"
CHART_DIR = REPORT_DIR / "charts"

DATASET_FILE = DATA_DIR / "appointments.csv"
META_FILE = DATA_DIR / "meta.json"
NOSHOW_ARTIFACT = ARTIFACT_DIR / "noshow_model.json"
DEMAND_ARTIFACT = ARTIFACT_DIR / "demand_forecast.json"
PARITY_FIXTURES = ARTIFACT_DIR / "parity_fixtures.json"
REPORT_FILE = REPORT_DIR / "ml-report.md"
SUMMARY_FILE = REPORT_DIR / "summary.json"

# Temporal split (in clinic days, counted backwards from the data snapshot date).
TEST_DAYS = 15
VALIDATION_DAYS = 10

# Columns that must never enter the feature matrix (post-outcome / identity / leaked).
FORBIDDEN_FEATURES = [
    "status",
    "outcome_recorded_at",
    "appointment_id",
    "slot_id",
    "patient_ref",
    "created_by",
]

TARGET_STATUSES = ("attended", "no_show")

RISK_THRESHOLDS = {"medium": 0.2, "high": 0.4}

# ---------------------------------------------------------------------------------------
# Feature specification — exported verbatim into the model artifact and interpreted by the
# TypeScript inference engine, so Python training and JS serving cannot drift apart.
# ---------------------------------------------------------------------------------------

DERIVED_SPEC: dict[str, dict] = {
    "lead_time_log": {"op": "log1p_clip", "field": "lead_time_days", "clip_max": 3.4},
    "prev_no_shows_capped": {"op": "min", "field": "previous_no_shows", "cap": 3},
    "prev_cancellations_capped": {"op": "min", "field": "previous_cancellations", "cap": 2},
    "prev_visits_capped": {"op": "min", "field": "previous_visits", "cap": 6},
    "attendance_rate": {"op": "impute", "field": "historical_attendance_rate", "impute": 0.5},
    "is_new_patient": {"op": "bool01", "field": "is_new_patient"},
    "reminder_sent": {"op": "bool01", "field": "reminder_sent"},
    "confirmed": {"op": "equals", "field": "confirmation_status", "value": "confirmed"},
    "follow_up": {"op": "equals", "field": "appointment_type", "value": "follow_up"},
    "booking_channel": {"op": "raw", "field": "booking_channel"},
    "specialty": {"op": "raw", "field": "specialty"},
    "branch_id": {"op": "raw", "field": "branch_id"},
    "hour_bucket": {
        "op": "hour_bucket",
        "field": "scheduled_start_at",
        "tz_offset_minutes": 300,
        "early_max_hour": 9,
        "late_min_hour": 16,
    },
    "weekday": {"op": "weekday_iso", "field": "scheduled_start_at", "tz_offset_minutes": 300},
}

NUMERIC_FEATURES: list[str] = [
    "lead_time_log",
    "prev_no_shows_capped",
    "prev_cancellations_capped",
    "prev_visits_capped",
    "attendance_rate",
    "is_new_patient",
    "reminder_sent",
    "confirmed",
    "follow_up",
]

# (source, one-hot values, reference value dropped to avoid perfect collinearity)
CATEGORICAL_FEATURES: list[tuple[str, list[str], str]] = [
    ("booking_channel", ["app", "reception", "web"], "call"),
    ("specialty", ["cardiology", "dermatology", "endocrinology", "neurology", "pediatrics"], "therapy"),
    ("branch_id", ["BR-ALM-01", "BR-AST-01", "BR-SHY-01"], "BR-ALM-02"),
    ("hour_bucket", ["early", "late"], "mid"),
    ("weekday", ["1", "3", "4", "5", "6"], "2"),
]

FEATURE_GROUPS = {
    "lead_time_log": "lead_time",
    "prev_no_shows_capped": "history",
    "prev_cancellations_capped": "history",
    "prev_visits_capped": "history",
    "attendance_rate": "history",
    "is_new_patient": "patient_type",
    "reminder_sent": "reminder",
    "confirmed": "confirmation",
    "follow_up": "visit_type",
    "booking_channel": "channel",
    "specialty": "specialty",
    "branch_id": "branch",
    "hour_bucket": "time",
    "weekday": "time",
}

GROUP_LABELS_RU = {
    "lead_time": "Срок записи до приёма",
    "history": "История визитов пациента",
    "patient_type": "Тип пациента (первичный/повторный)",
    "reminder": "Напоминание о приёме",
    "confirmation": "Подтверждение записи",
    "visit_type": "Тип приёма",
    "channel": "Канал записи",
    "specialty": "Специальность",
    "branch": "Филиал",
    "time": "Время приёма",
}

MODEL_VERSIONS = {
    "noshow": "noshow-lr-v1.0.0",
    "demand": "demand-v1.0.0",
}
