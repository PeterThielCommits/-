"""No-show risk model: honest, leakage-safe training + artifact export.

Protocol (enforced, not documented-only):
  1. chronological split  train → validation → test  (no random shuffling anywhere)
  2. baselines            DummyClassifier(prior) and a transparent rule-based heuristic
  3. candidate models     LogisticRegression (deployed, exactly explainable) + GradientBoosting
  4. threshold            tuned on validation only
  5. report               PR-AUC / ROC-AUC / F1 / Brier / calibration / slices on test
  6. reproducibility      fixed seed, dataset fingerprint, CLI command, artifact version

Run: python -m medflow_ml.train_noshow
"""

from __future__ import annotations

import json
from datetime import datetime, timezone

import numpy as np
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression

from .config import (
    FEATURE_GROUPS,
    FORBIDDEN_FEATURES,
    MODEL_VERSIONS,
    NOSHOW_ARTIFACT,
    PARITY_FIXTURES,
    RISK_THRESHOLDS,
    SEED,
)
from .data import (
    binary_labels,
    dataset_fingerprint,
    detect_feature_leakage,
    load_appointments,
    load_meta,
    temporal_split,
    validate_dataset,
)
from .features import build_matrix, compute_derived, derived_spec_export, feature_metadata, predict_probability, sigmoid
from .metrics import (
    calibration_bins,
    classification_metrics,
    precision_recall_curve_points,
    tune_threshold,
)

PARITY_FIELDS = [
    "appointment_id",
    "lead_time_days",
    "previous_no_shows",
    "previous_cancellations",
    "previous_visits",
    "historical_attendance_rate",
    "is_new_patient",
    "reminder_sent",
    "confirmation_status",
    "appointment_type",
    "booking_channel",
    "specialty",
    "branch_id",
    "scheduled_start_at",
]


def _slice_metrics(frame, proba, threshold, column: str, min_n: int = 120) -> list[dict]:
    out = []
    y = binary_labels(frame)
    for key in sorted(frame[column].astype(str).unique()):
        mask = frame[column].astype(str).to_numpy() == key
        if int(mask.sum()) < min_n:
            continue
        metrics = classification_metrics(y[mask], proba[mask], threshold)
        out.append(
            {
                "key": key,
                "n": metrics["n"],
                "positives": metrics["positives"],
                "pr_auc": metrics["pr_auc"],
                "roc_auc": metrics["roc_auc"],
                "recall": metrics["recall"],
                "f1": metrics["f1"],
                "brier": metrics["brier"],
            }
        )
    return out


def main() -> dict:
    appointments = load_appointments()
    meta = load_meta()
    quality = validate_dataset(appointments)
    split = temporal_split(appointments)

    derived_train = compute_derived(split.train)
    derived_validation = compute_derived(split.validation)
    derived_test = compute_derived(split.test)

    X_train, feature_names = build_matrix(derived_train)
    X_validation, _ = build_matrix(derived_validation)
    X_test, _ = build_matrix(derived_test)

    y_train = binary_labels(split.train)
    y_validation = binary_labels(split.validation)
    y_test = binary_labels(split.test)

    # ---------------------------------------------------------------- leakage guard ----
    matrix_leaks = detect_feature_leakage(split.train, list(split.train.columns))
    forbidden_in_matrix = [name for name in feature_names if name.split(":")[-1].split("=")[0] in FORBIDDEN_FEATURES]

    # -------------------------------------------------------------------- baselines ----
    dummy = DummyClassifier(strategy="prior", random_state=SEED).fit(X_train, y_train)
    dummy_proba_test = dummy.predict_proba(X_test)[:, 1]
    dummy_proba_validation = dummy.predict_proba(X_validation)[:, 1]

    rule_scores_validation = (
        (split.validation["previous_no_shows"].to_numpy() > 0)
        | (split.validation["lead_time_days"].to_numpy() >= 14)
    ).astype(float)
    rule_scores_test = (
        (split.test["previous_no_shows"].to_numpy() > 0)
        | (split.test["lead_time_days"].to_numpy() >= 14)
    ).astype(float)
    rule_threshold = 0.5

    baseline_test = classification_metrics(y_test, dummy_proba_test, 0.5)
    baseline_validation = classification_metrics(y_validation, dummy_proba_validation, 0.5)
    rule_test = classification_metrics(y_test, rule_scores_test, rule_threshold)
    rule_validation = classification_metrics(y_validation, rule_scores_validation, rule_threshold)

    # ---------------------------------------------------------------------- models -----
    logistic = LogisticRegression(
        C=1.0, max_iter=3000, solver="lbfgs", random_state=SEED, class_weight=None
    ).fit(X_train, y_train)
    logistic_proba_validation = logistic.predict_proba(X_validation)[:, 1]
    logistic_proba_test = logistic.predict_proba(X_test)[:, 1]

    gbm = GradientBoostingClassifier(
        n_estimators=250, max_depth=3, learning_rate=0.05, subsample=0.8, random_state=SEED
    ).fit(X_train, y_train)
    gbm_proba_validation = gbm.predict_proba(X_validation)[:, 1]
    gbm_proba_test = gbm.predict_proba(X_test)[:, 1]

    # ------------------------------------------------------- threshold (validation) ----
    tuned = tune_threshold(y_validation, logistic_proba_validation)
    threshold = tuned["threshold"]

    logistic_test = classification_metrics(y_test, logistic_proba_test, threshold)
    logistic_validation = classification_metrics(y_validation, logistic_proba_validation, threshold)
    gbm_test = classification_metrics(y_test, gbm_proba_test, float(tune_threshold(y_validation, gbm_proba_validation)["threshold"]))
    gbm_validation = classification_metrics(y_validation, gbm_proba_validation, 0.5)

    calibration_table, ece = calibration_bins(y_test, logistic_proba_test)
    pr_points = precision_recall_curve_points(y_test, logistic_proba_test)

    # ------------------------------------------------------------- artifact assembly --
    intercept = float(logistic.intercept_[0])
    coefficients = logistic.coef_[0]
    feature_meta = feature_metadata(feature_names)
    stds = X_train.std(axis=0)
    raw_importance = np.abs(coefficients) * stds
    importance_sum = float(raw_importance.sum()) or 1.0

    features = []
    for index, meta_item in enumerate(feature_meta):
        features.append(
            {
                **meta_item,
                "coef": float(f"{coefficients[index]:.12g}"),
                "importance": round(float(raw_importance[index] / importance_sum), 5),
                "mean_train": float(f"{X_train[:, index].mean():.8g}"),
                "group_label_ru": FEATURE_GROUPS.get(meta_item["source"], "other"),
            }
        )

    artifact = {
        "model_name": "LogisticRegression (L2, lbfgs)",
        "model_family": "linear-logit",
        "model_version": MODEL_VERSIONS["noshow"],
        "artifact_schema_version": 1,
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "target": {
            "definition": "no_show = 1 if final appointment status is no_show, else 0",
            "excluded_statuses": ["scheduled", "cancelled"],
            "note": "Отмены анализируются отдельно и не смешиваются с неявками.",
        },
        "dataset": {
            "version": meta.get("dataset_version", "unknown"),
            "fingerprint_sha256_16": dataset_fingerprint(),
            "seed": SEED,
            "anchor_date": meta.get("anchor_date"),
            "rows_total": int(len(appointments)),
            "rows_trainable": int(len(split.train) + len(split.validation) + len(split.test)),
            "quality_checks": quality,
        },
        "split": {
            "strategy": "strict chronological (train → validation → test)",
            "train": {"rows": int(len(split.train)), "from": split.train_days[0], "to": split.train_days[1], "no_show_rate": round(float(y_train.mean()), 4)},
            "validation": {"rows": int(len(split.validation)), "from": split.validation_days[0], "to": split.validation_days[1], "no_show_rate": round(float(y_validation.mean()), 4)},
            "test": {"rows": int(len(split.test)), "from": split.test_days[0], "to": split.test_days[1], "no_show_rate": round(float(y_test.mean()), 4)},
        },
        "threshold": threshold,
        "threshold_selection": {
            "rule": "max F1 on validation set",
            "validation_f1_at_threshold": round(tuned["f1"], 4),
            "curve": tuned["curve"][::5],
        },
        "risk_categories": RISK_THRESHOLDS,
        "metrics": {
            "test": logistic_test,
            "validation": logistic_validation,
            "baseline_prior_test": baseline_test,
            "baseline_prior_validation": baseline_validation,
            "rule_based_test": rule_test,
            "rule_based_validation": rule_validation,
        },
        "comparison": [
            {"model": "DummyClassifier (prior)", "role": "baseline", "validation": baseline_validation, "test": baseline_test},
            {"model": "Rule heuristic (prev_no_show>0 or lead≥14)", "role": "baseline", "validation": rule_validation, "test": rule_test},
            {"model": "LogisticRegression (deployed)", "role": "deployed", "validation": logistic_validation, "test": logistic_test},
            {"model": "GradientBoosting", "role": "challenger", "validation": gbm_validation, "test": gbm_test},
        ],
        "calibration": {"bins": calibration_table, "ece": ece},
        "pr_curve": pr_points,
        "slices": {
            "branch": _slice_metrics(split.test, logistic_proba_test, threshold, "branch_id"),
            "specialty": _slice_metrics(split.test, logistic_proba_test, threshold, "specialty"),
        },
        "features": features,
        "preprocessing": {
            "intercept": float(f"{intercept:.12g}"),
            "spec": derived_spec_export(),
        },
        "leakage_guard": {
            "forbidden_columns": FORBIDDEN_FEATURES,
            "present_in_matrix": forbidden_in_matrix,
            "columns_in_raw_dataset_but_excluded": matrix_leaks,
            "status": "pass" if not forbidden_in_matrix else "fail",
            "statement": "Матрица признаков содержит только поля, известные на момент расчёта прогноза.",
        },
        "reproduce": {
            "command": "cd apps/web && npm run generate:data && cd ../../services/ml && python -m medflow_ml.train_noshow",
            "seed": SEED,
            "requirements": "services/ml/requirements.txt",
        },
        "notes": [
            "Deployed model is the transparent linear one: exact per-feature contributions, no black box.",
            "GradientBoosting is trained as a challenger for an honest comparison and is not deployed.",
            "Probabilities describe statistical correlation only — never a guarantee and never a reason to deny care.",
        ],
    }

    # --------------------------------------------------------------- parity check -----
    reference_proba = predict_probability(artifact, split.test[PARITY_FIELDS].to_dict("records"))
    max_abs_diff = float(np.max(np.abs(reference_proba - logistic_proba_test))) if len(reference_proba) else 0.0
    artifact["parity"] = {
        "reference_vs_sklearn_max_abs_diff": round(max_abs_diff, 10),
        "tolerance": 1e-6,
        "status": "pass" if max_abs_diff < 1e-6 else "fail",
    }

    # ------------------------------------------------------------ parity fixtures -----
    rng = np.random.default_rng(SEED)
    sample_size = min(200, len(split.test))
    sample_index = rng.choice(len(split.test), size=sample_size, replace=False)
    sample = split.test.iloc[sample_index]
    fixtures = []
    for (_, row), probability in zip(sample.iterrows(), reference_proba[sample_index]):
        payload = {}
        for field in PARITY_FIELDS:
            value = row[field]
            if field == "scheduled_start_at":
                payload[field] = value.isoformat()
            elif value is None or (isinstance(value, float) and np.isnan(value)):
                payload[field] = None
            elif isinstance(value, (np.bool_, bool)):
                payload[field] = bool(value)
            elif isinstance(value, (np.integer,)):
                payload[field] = int(value)
            elif isinstance(value, (np.floating,)):
                payload[field] = float(value)
            else:
                payload[field] = value
        fixtures.append(
            {
                "appointment_id": payload["appointment_id"],
                "input": {k: v for k, v in payload.items() if k != "appointment_id"},
                "expected_probability": round(float(probability), 8),
            }
        )
    PARITY_FIXTURES.write_text(
        json.dumps(
            {"model_version": MODEL_VERSIONS["noshow"], "tolerance": 1e-6, "rows": fixtures},
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    NOSHOW_ARTIFACT.parent.mkdir(parents=True, exist_ok=True)
    NOSHOW_ARTIFACT.write_text(json.dumps(artifact, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(
        f"[noshow] deployed LR · threshold={threshold:.2f} · "
        f"test PR-AUC={logistic_test['pr_auc']:.3f} ROC-AUC={logistic_test['roc_auc']:.3f} "
        f"F1={logistic_test['f1']:.3f} Brier={logistic_test['brier']:.3f} ECE={ece:.3f} "
        f"(baseline PR-AUC={baseline_test['pr_auc']:.3f})"
    )
    print(f"[noshow] parity max|Δ|={max_abs_diff:.2e} · artifact → {NOSHOW_ARTIFACT}")
    return artifact


if __name__ == "__main__":  # pragma: no cover
    main()
