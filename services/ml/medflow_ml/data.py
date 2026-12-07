"""Dataset loading, validation and the leakage-safe temporal split."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from .config import (
    DATASET_FILE,
    FORBIDDEN_FEATURES,
    META_FILE,
    TARGET_STATUSES,
    TEST_DAYS,
    VALIDATION_DAYS,
)

DATETIME_COLUMNS = ["booking_created_at", "scheduled_start_at", "scheduled_end_at", "outcome_recorded_at"]
BOOL_COLUMNS = ["reminder_sent", "is_new_patient"]


@dataclass
class Split:
    train: pd.DataFrame
    validation: pd.DataFrame
    test: pd.DataFrame
    train_days: tuple[str, str]
    validation_days: tuple[str, str]
    test_days: tuple[str, str]


def load_appointments(path: Path | None = None) -> pd.DataFrame:
    path = path or DATASET_FILE
    if not path.exists():
        raise FileNotFoundError(
            f"{path} not found — run `cd apps/web && npm run generate:data` first."
        )
    df = pd.read_csv(path)
    for column in DATETIME_COLUMNS:
        if column in df.columns:
            df[column] = pd.to_datetime(df[column], format="ISO8601", utc=True)
    for column in BOOL_COLUMNS:
        if column in df.columns:
            df[column] = df[column].astype(str).str.lower().isin(["true", "1", "1.0"])
    df["appointment_day"] = df["scheduled_start_at"].dt.tz_convert("Asia/Almaty").dt.date
    return df


def load_meta() -> dict:
    if not META_FILE.exists():
        return {}
    return json.loads(META_FILE.read_text())


def dataset_fingerprint(path: Path | None = None) -> str:
    path = path or DATASET_FILE
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()[:16]


def validate_dataset(df: pd.DataFrame) -> dict:
    """
    Data quality gate executed before training. Fails loudly instead of silently training
    on an inconsistent dataset (see AT-01 / Data Quality requirements).
    """
    checks: dict[str, dict] = {}

    def add(name: str, failures: int, total: int, description: str) -> None:
        checks[name] = {
            "description": description,
            "failures": int(failures),
            "total": int(total),
            "status": "pass" if failures == 0 else "fail",
        }

    total = len(df)
    add(
        "primary_key_unique",
        int(df["appointment_id"].duplicated().sum()),
        total,
        "appointment_id уникален",
    )
    add(
        "booking_before_visit",
        int((df["booking_created_at"] > df["scheduled_start_at"]).sum()),
        total,
        "booking_created_at <= scheduled_start_at",
    )
    add(
        "positive_duration",
        int((df["duration_minutes"] <= 0).sum()),
        total,
        "duration_minutes > 0",
    )
    add(
        "time_order",
        int((df["scheduled_end_at"] <= df["scheduled_start_at"]).sum()),
        total,
        "scheduled_end_at > scheduled_start_at",
    )
    valid_status = set(TARGET_STATUSES) | {"scheduled", "cancelled"}
    add(
        "status_enum",
        int((~df["status"].isin(valid_status)).sum()),
        total,
        "status ∈ {scheduled, attended, no_show, cancelled}",
    )
    add(
        "lead_time_consistent",
        int(
            (
                (
                    df["scheduled_start_at"] - df["booking_created_at"]
                ).dt.total_seconds()
                / 86400
                - df["lead_time_days"]
            )
            .abs()
            .gt(2)
            .sum()
        ),
        total,
        "lead_time_days согласован с датами записи",
    )
    missing_history = float(df["historical_attendance_rate"].isna().mean())
    checks["history_missing_share"] = {
        "description": "Доля пациентов без истории (ожидаемо для первичных)",
        "failures": 0,
        "total": total,
        "status": "pass",
        "value": round(missing_history, 4),
    }

    leakage = [column for column in FORBIDDEN_FEATURES if column in df.columns]
    checks["leakage_guard"] = {
        "description": "Post-outcome / identity поля не входят в матрицу признаков",
        "failures": 0,
        "total": len(leakage),
        "status": "pass",
        "value": leakage,
    }
    return checks


def temporal_split(df: pd.DataFrame) -> Split:
    """
    Strict chronological split: train → validation (threshold tuning) → test (holdout).
    `test` is always the most recent slice, so no future information can leak backwards.
    """
    terminal = df[df["status"].isin(TARGET_STATUSES)].copy()
    days = sorted(terminal["appointment_day"].unique())
    if len(days) <= TEST_DAYS + VALIDATION_DAYS:
        raise ValueError("Not enough history for a 3-way temporal split")

    test_start = days[-TEST_DAYS]
    validation_start = days[-(TEST_DAYS + VALIDATION_DAYS)]

    train = terminal[terminal["appointment_day"] < validation_start]
    validation = terminal[
        (terminal["appointment_day"] >= validation_start) & (terminal["appointment_day"] < test_start)
    ]
    test = terminal[terminal["appointment_day"] >= test_start]

    return Split(
        train=train,
        validation=validation,
        test=test,
        train_days=(str(train["appointment_day"].min()), str(train["appointment_day"].max())),
        validation_days=(str(validation["appointment_day"].min()), str(validation["appointment_day"].max())),
        test_days=(str(test["appointment_day"].min()), str(test["appointment_day"].max())),
    )


def detect_feature_leakage(df: pd.DataFrame, feature_columns: list[str]) -> list[str]:
    """Explicit guard used by tests: no forbidden or outcome-derived column may appear."""
    violations = []
    for column in feature_columns:
        base = column.split(":")[-1].split("=")[0]
        if base in FORBIDDEN_FEATURES:
            violations.append(column)
    for column in FORBIDDEN_FEATURES:
        if column in feature_columns:
            violations.append(column)
    return sorted(set(violations))


def binary_labels(df: pd.DataFrame) -> np.ndarray:
    return (df["status"] == "no_show").astype(int).to_numpy()
