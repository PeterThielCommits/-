"""Evaluation metrics for the no-show classifier."""

from __future__ import annotations

import numpy as np
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    log_loss,
    precision_score,
    recall_score,
    roc_auc_score,
)


def _safe(value: float) -> float:
    return float(value) if np.isfinite(value) else 0.0


def classification_metrics(y_true: np.ndarray, proba: np.ndarray, threshold: float) -> dict:
    y_true = np.asarray(y_true).astype(int)
    proba = np.asarray(proba, dtype=float)
    preds = (proba >= threshold).astype(int)

    tn, fp, fn, tp = confusion_matrix(y_true, preds, labels=[0, 1]).ravel()
    base_rate = float(y_true.mean()) if len(y_true) else 0.0

    # Operational metrics: what share of real no-shows is captured if the coordinator
    # calls the 10% highest-risk bookings?
    top_k = max(1, int(round(len(proba) * 0.1)))
    order = np.argsort(-proba)
    top_hits = int(y_true[order[:top_k]].sum())
    total_hits = int(y_true.sum())

    return {
        "n": int(len(y_true)),
        "positives": total_hits,
        "base_rate": round(base_rate, 4),
        "threshold": round(float(threshold), 4),
        "pr_auc": round(_safe(average_precision_score(y_true, proba)), 4) if total_hits else 0.0,
        "roc_auc": round(_safe(roc_auc_score(y_true, proba)), 4) if 0 < total_hits < len(y_true) else 0.5,
        "precision": round(_safe(precision_score(y_true, preds, zero_division=0)), 4),
        "recall": round(_safe(recall_score(y_true, preds, zero_division=0)), 4),
        "f1": round(_safe(f1_score(y_true, preds, zero_division=0)), 4),
        "specificity": round(_safe(tn / (tn + fp)) if (tn + fp) else 0.0, 4),
        "brier": round(_safe(brier_score_loss(y_true, proba)), 4),
        "log_loss": round(_safe(log_loss(y_true, np.clip(proba, 1e-6, 1 - 1e-6), labels=[0, 1])), 4),
        "confusion": {"tp": int(tp), "fp": int(fp), "tn": int(tn), "fn": int(fn)},
        "flagged_share": round(float(preds.mean()) if len(preds) else 0.0, 4),
        "recall_at_10pct": round(top_hits / total_hits, 4) if total_hits else 0.0,
        "lift_at_10pct": round((top_hits / top_k) / base_rate, 2) if base_rate > 0 else 0.0,
    }


def tune_threshold(y_true: np.ndarray, proba: np.ndarray) -> dict:
    """Threshold is selected on the validation slice only — never on test."""
    best = {"threshold": 0.5, "f1": -1.0}
    curve = []
    for threshold in np.round(np.arange(0.05, 0.96, 0.01), 2):
        preds = (np.asarray(proba) >= threshold).astype(int)
        score = f1_score(y_true, preds, zero_division=0)
        curve.append({"threshold": float(threshold), "f1": round(float(score), 4)})
        if score > best["f1"]:
            best = {"threshold": float(threshold), "f1": float(score)}
    best["curve"] = curve
    return best


def calibration_bins(y_true: np.ndarray, proba: np.ndarray, bins: int = 10) -> tuple[list[dict], float]:
    y_true = np.asarray(y_true).astype(int)
    proba = np.asarray(proba, dtype=float)
    edges = np.linspace(0, 1, bins + 1)
    table = []
    ece = 0.0
    for index in range(bins):
        lower, upper = edges[index], edges[index + 1]
        mask = (proba >= lower) & (proba < upper if index < bins - 1 else proba <= upper)
        count = int(mask.sum())
        if count == 0:
            table.append(
                {
                    "bin_lower": round(float(lower), 2),
                    "bin_upper": round(float(upper), 2),
                    "count": 0,
                    "pred_mean": None,
                    "observed_rate": None,
                }
            )
            continue
        pred_mean = float(proba[mask].mean())
        observed = float(y_true[mask].mean())
        ece += abs(pred_mean - observed) * count / len(proba)
        table.append(
            {
                "bin_lower": round(float(lower), 2),
                "bin_upper": round(float(upper), 2),
                "count": count,
                "pred_mean": round(pred_mean, 4),
                "observed_rate": round(observed, 4),
            }
        )
    return table, round(float(ece), 4)


def precision_recall_curve_points(y_true: np.ndarray, proba: np.ndarray, points: int = 40) -> list[dict]:
    from sklearn.metrics import precision_recall_curve

    precision, recall, thresholds = precision_recall_curve(y_true, proba)
    if len(precision) == 0:
        return []
    idx = np.linspace(0, len(precision) - 1, min(points, len(precision))).astype(int)
    return [
        {"recall": round(float(recall[i]), 4), "precision": round(float(precision[i]), 4)}
        for i in idx
    ]
