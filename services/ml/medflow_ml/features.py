"""Feature engineering shared by training and (by spec) the TypeScript inference engine.

The derived-feature specification is serialised into the artifact, so the runtime does not
re-implement business logic by hand — it interprets the very same spec.
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd

from .config import CATEGORICAL_FEATURES, DERIVED_SPEC, FEATURE_GROUPS, NUMERIC_FEATURES


def _as_utc(series: pd.Series) -> pd.Series:
    """Parse ISO-8601 timestamps to tz-aware UTC regardless of pandas resolution (s/ms/us/ns).

    Integer arithmetic on `.astype("int64")` is unsafe: pandas 2 returns nanoseconds while
    pandas 3 defaults to microseconds, which silently compressed timestamps into a two-hour
    window during an earlier build (constant weekday/hour features). The datetime accessors
    below are resolution-independent.
    """
    if pd.api.types.is_datetime64_any_dtype(series):
        parsed = pd.to_datetime(series, utc=True)
    else:
        parsed = pd.to_datetime(series, format="ISO8601", utc=True)
    return parsed


def _local_hours(series: pd.Series, offset_minutes: int) -> np.ndarray:
    shifted = _as_utc(series) + pd.Timedelta(minutes=offset_minutes)
    return shifted.dt.hour.to_numpy()


def _local_weekday_iso(series: pd.Series, offset_minutes: int) -> np.ndarray:
    shifted = _as_utc(series) + pd.Timedelta(minutes=offset_minutes)
    return (shifted.dt.weekday + 1).to_numpy()  # ISO: Monday=1 … Sunday=7


def compute_derived(df: pd.DataFrame) -> pd.DataFrame:
    out = pd.DataFrame(index=df.index)
    for name, spec in DERIVED_SPEC.items():
        op = spec["op"]
        field = spec["field"]
        if op == "log1p_clip":
            values = np.maximum(pd.to_numeric(df[field], errors="coerce").fillna(0).to_numpy(), 0)
            out[name] = np.minimum(np.log1p(values), spec["clip_max"])
        elif op == "min":
            values = pd.to_numeric(df[field], errors="coerce").fillna(0).to_numpy()
            out[name] = np.minimum(values, spec["cap"])
        elif op == "impute":
            values = pd.to_numeric(df[field], errors="coerce")
            out[name] = values.fillna(spec["impute"]).to_numpy(dtype=float)
        elif op == "bool01":
            out[name] = df[field].astype(bool).astype(float).to_numpy()
        elif op == "equals":
            out[name] = (df[field].astype(str) == spec["value"]).astype(float).to_numpy()
        elif op == "raw":
            out[name] = df[field].astype(str).to_numpy()
        elif op == "hour_bucket":
            hours = _local_hours(df[field], int(spec["tz_offset_minutes"]))
            out[name] = np.where(
                hours <= int(spec["early_max_hour"]),
                "early",
                np.where(hours >= int(spec["late_min_hour"]), "late", "mid"),
            )
        elif op == "weekday_iso":
            out[name] = _local_weekday_iso(df[field], int(spec["tz_offset_minutes"])).astype(str)
        else:  # pragma: no cover - defensive
            raise ValueError(f"Unknown feature op: {op}")
    return out


def build_matrix(derived: pd.DataFrame) -> tuple[np.ndarray, list[str]]:
    columns: list[np.ndarray] = []
    names: list[str] = []

    for name in NUMERIC_FEATURES:
        columns.append(pd.to_numeric(derived[name], errors="coerce").fillna(0).to_numpy(dtype=float))
        names.append(f"num:{name}")

    for source, values, _reference in CATEGORICAL_FEATURES:
        source_values = derived[source].astype(str)
        for value in values:
            columns.append((source_values == value).to_numpy(dtype=float))
            names.append(f"cat:{source}={value}")

    matrix = np.column_stack(columns) if columns else np.zeros((len(derived), 0))
    return matrix, names


def feature_metadata(names: list[str]) -> list[dict]:
    """Human/machine readable description of every column of the design matrix."""
    meta: list[dict] = []
    for name in names:
        kind, rest = name.split(":", 1)
        if kind == "num":
            source, value = rest, None
        else:
            source, value = rest.split("=", 1)
        meta.append(
            {
                "name": name,
                "kind": "numeric" if kind == "num" else "onehot",
                "source": source,
                "value": value,
                "group": FEATURE_GROUPS.get(source, "other"),
            }
        )
    return meta


def derived_spec_export() -> dict:
    return {
        "derived": DERIVED_SPEC,
        "numeric_features": NUMERIC_FEATURES,
        "categorical_features": [
            {"source": source, "values": values, "reference": reference}
            for source, values, reference in CATEGORICAL_FEATURES
        ],
        "intercept_placement": "logit = intercept + sum(coef_i * x_i)",
    }


def sigmoid(z: np.ndarray | float):
    return 1.0 / (1.0 + np.exp(-np.asarray(z, dtype=float)))


def predict_probability(artifact: dict, raw_rows: list[dict]) -> np.ndarray:
    """Reference inference straight from the artifact (used for parity fixtures)."""
    frame = pd.DataFrame(raw_rows)
    for column in ("scheduled_start_at", "booking_created_at"):
        if column in frame.columns:
            frame[column] = pd.to_datetime(frame[column], format="ISO8601", utc=True)
    derived = compute_derived(frame)
    matrix, _names = build_matrix(derived)
    weights = np.array([feature["coef"] for feature in artifact["features"]], dtype=float)
    intercept = float(artifact["preprocessing"]["intercept"])
    return sigmoid(intercept + matrix @ weights)


def math_is_finite(value: float) -> bool:
    return isinstance(value, (int, float)) and math.isfinite(float(value))
