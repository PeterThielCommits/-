"""7-day demand forecast: baseline vs candidates, backtested on a held-out time window.

Methods compared (all walk-forward safe — a method may only read days strictly before the
day it predicts):
  • `moving_average_7`    — transparent baseline: mean of the previous 7 days
  • `seasonal_naive_weekday` — mean of the same weekday over the last 4 weeks
  • `gradient_boosting`   — HistGradientBoosting/GBM on calendar + lag features

The artifact stores the selected method, the full comparison, the 14-day backtest and the
7-day forecast per (branch, specialty) series — the runtime serves those numbers and never
invents its own.

Run: python -m medflow_ml.train_demand
"""

from __future__ import annotations

import json
from datetime import datetime, timezone

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from .config import DEMAND_ARTIFACT, HORIZON_DAYS, MODEL_VERSIONS, SEED
from .data import load_appointments, load_meta

BACKTEST_DAYS = 14
METHOD_LABELS = {
    "moving_average_7": "Скользящее среднее (7 дней)",
    "seasonal_naive_weekday": "Сезонный наивный (среднее по дню недели за 4 недели)",
    "gradient_boosting": "Градиентный бустинг (календарь + лаги)",
}


def _wape(actual: np.ndarray, predicted: np.ndarray) -> float:
    actual = np.asarray(actual, dtype=float)
    predicted = np.asarray(predicted, dtype=float)
    denominator = np.abs(actual).sum()
    if denominator == 0:
        return 0.0
    return float(np.abs(actual - predicted).sum() / denominator)


def _build_panel(appointments: pd.DataFrame, anchor: pd.Timestamp) -> pd.DataFrame:
    frame = appointments.copy()
    frame["day"] = pd.to_datetime(frame["appointment_day"])
    history = frame[frame["day"] <= anchor]
    counts = (
        history.groupby(["branch_id", "specialty", "day"], as_index=False)
        .size()
        .rename(columns={"size": "y"})
    )
    series_keys = counts[["branch_id", "specialty"]].drop_duplicates()
    dates = pd.date_range(history["day"].min(), anchor, freq="D")
    grid = series_keys.merge(pd.DataFrame({"day": dates}), how="cross")
    panel = grid.merge(counts, on=["branch_id", "specialty", "day"], how="left")
    panel["y"] = panel["y"].fillna(0).astype(float)
    panel = panel.sort_values(["branch_id", "specialty", "day"]).reset_index(drop=True)

    grouped = panel.groupby(["branch_id", "specialty"], sort=False)["y"]
    for lag in (1, 7, 14, 28):
        panel[f"lag{lag}"] = grouped.shift(lag)
    panel["roll7"] = grouped.transform(lambda s: s.shift(1).rolling(7).mean())
    panel["roll28"] = grouped.transform(lambda s: s.shift(1).rolling(28).mean())
    panel["dow"] = panel["day"].dt.weekday + 1
    panel["is_saturday"] = (panel["dow"] == 6).astype(int)
    panel["month"] = panel["day"].dt.month
    panel["branch_code"] = pd.factorize(panel["branch_id"])[0]
    panel["specialty_code"] = pd.factorize(panel["specialty"])[0]
    return panel


def _seasonal_prediction(history: pd.DataFrame, day: pd.Timestamp, level: float, weekday_factor: dict[int, float]) -> float:
    dow = day.isoweekday()
    if dow == 7:
        return 0.0
    same_weekday = history[(history["day"].dt.weekday + 1) == dow]["y"]
    recent = same_weekday.tail(4)
    if len(recent) >= 2:
        return float(recent.mean())
    return float(level * weekday_factor.get(dow, 1.0))


def main() -> dict:
    appointments = load_appointments()
    meta = load_meta()
    anchor = pd.Timestamp(meta.get("anchor_date", appointments["day"].max() if "day" in appointments else None))
    panel = _build_panel(appointments, anchor)

    days = sorted(panel["day"].unique())
    backtest_start = pd.Timestamp(days[-BACKTEST_DAYS])
    train_panel = panel[panel["day"] < backtest_start].copy()
    backtest_panel = panel[panel["day"] >= backtest_start].copy()

    # ------------------------------------------------------------------ baseline ----
    backtest_panel["pred_moving_average_7"] = backtest_panel["roll7"]
    backtest_panel["pred_moving_average_7"] = backtest_panel["pred_moving_average_7"].fillna(
        train_panel["y"].mean()
    )

    # ------------------------------------------------------- seasonal naive (walk) ----
    seasonal_predictions: dict[tuple[str, str, pd.Timestamp], float] = {}
    global_weekday_factor: dict[int, float] = {}
    for dow in range(1, 8):
        subset = train_panel[train_panel["dow"] == dow]["y"]
        global_weekday_factor[dow] = float(subset.mean()) if len(subset) else 0.0
    overall_mean = float(train_panel["y"].mean()) or 1.0
    global_weekday_factor = {k: v / overall_mean for k, v in global_weekday_factor.items()}

    for (branch_id, specialty), series in train_panel.groupby(["branch_id", "specialty"], sort=False):
        history = series.sort_values("day")
        level = float(history.tail(28)["y"].mean())
        for day in sorted(backtest_panel["day"].unique()):
            day_ts = pd.Timestamp(day)
            seasonal_predictions[(branch_id, specialty, day_ts)] = _seasonal_prediction(
                history, day_ts, level, global_weekday_factor
            )

    backtest_panel["pred_seasonal_naive_weekday"] = [
        seasonal_predictions.get((row.branch_id, row.specialty, row.day), float(row.roll7 or 0))
        for row in backtest_panel.itertuples()
    ]

    # ----------------------------------------------------------- gradient boosting ----
    feature_columns = [
        "dow",
        "is_saturday",
        "month",
        "branch_code",
        "specialty_code",
        "lag1",
        "lag7",
        "lag14",
        "lag28",
        "roll7",
        "roll28",
    ]
    gbm_train = train_panel.dropna(subset=feature_columns)
    gbm = HistGradientBoostingRegressor(
        max_depth=6,
        max_iter=300,
        learning_rate=0.06,
        l2_regularization=0.1,
        random_state=SEED,
    ).fit(gbm_train[feature_columns], gbm_train["y"])

    gbm_backtest = backtest_panel.dropna(subset=feature_columns)
    gbm_predictions = gbm.predict(gbm_backtest[feature_columns])
    backtest_panel["pred_gradient_boosting"] = np.nan
    backtest_panel.loc[gbm_backtest.index, "pred_gradient_boosting"] = gbm_predictions
    backtest_panel["pred_gradient_boosting"] = backtest_panel["pred_gradient_boosting"].fillna(
        backtest_panel["pred_moving_average_7"]
    )

    # ---------------------------------------------------------------------- scores ----
    comparison = []
    for method in ("moving_average_7", "seasonal_naive_weekday", "gradient_boosting"):
        column = f"pred_{method}"
        comparison.append(
            {
                "method": method,
                "label": METHOD_LABELS[method],
                "role": "baseline" if method == "moving_average_7" else "candidate",
                "wape": round(_wape(backtest_panel["y"], backtest_panel[column]), 4),
                "mae": round(float(np.mean(np.abs(backtest_panel["y"] - backtest_panel[column]))), 4),
                "n": int(len(backtest_panel)),
            }
        )

    candidates = [row for row in comparison if row["method"] != "moving_average_7"]
    selected = min(candidates, key=lambda row: row["wape"])
    baseline = next(row for row in comparison if row["method"] == "moving_average_7")
    beats_baseline = selected["wape"] <= baseline["wape"]

    # ------------------------------------------------------------- future forecast -----
    horizon_days = [anchor + pd.Timedelta(days=offset) for offset in range(1, HORIZON_DAYS + 1)]

    series_out = []
    totals_yhat = {day.date().isoformat(): 0.0 for day in horizon_days}
    totals_baseline = {day.date().isoformat(): 0.0 for day in horizon_days}

    for (branch_id, specialty), series in panel.groupby(["branch_id", "specialty"], sort=False):
        history = series.sort_values("day")
        level = float(history.tail(28)["y"].mean())
        weekday_means = {}
        for dow in range(1, 7):
            subset = history[history["dow"] == dow]["y"]
            if len(subset) >= 2:
                weekday_means[dow] = float(subset.tail(4).mean())
        rolling_baseline = float(history.tail(7)["y"].mean())

        residual = backtest_panel[
            (backtest_panel["branch_id"] == branch_id) & (backtest_panel["specialty"] == specialty)
        ]["y"] - backtest_panel[
            (backtest_panel["branch_id"] == branch_id) & (backtest_panel["specialty"] == specialty)
        ][f"pred_{selected['method']}"]
        residual_std = float(residual.std()) if len(residual) > 2 else 2.0
        residual_std = max(residual_std, 0.8)

        current_history = history[["day", "y"]].copy()
        forecast_rows = []
        for day in horizon_days:
            if day.isoweekday() == 7:
                yhat = 0.0
            elif selected["method"] == "seasonal_naive_weekday":
                yhat = _seasonal_prediction(
                    current_history.assign(day=pd.to_datetime(current_history["day"])),
                    day,
                    level,
                    global_weekday_factor,
                )
            elif selected["method"] == "gradient_boosting":
                window = current_history["y"].to_numpy()
                features = {
                    "dow": day.isoweekday(),
                    "is_saturday": int(day.isoweekday() == 6),
                    "month": day.month,
                    "branch_code": int(series["branch_code"].iloc[-1]),
                    "specialty_code": int(series["specialty_code"].iloc[-1]),
                    "lag1": float(window[-1]) if len(window) >= 1 else level,
                    "lag7": float(window[-7]) if len(window) >= 7 else level,
                    "lag14": float(window[-14]) if len(window) >= 14 else level,
                    "lag28": float(window[-28]) if len(window) >= 28 else level,
                    "roll7": float(np.mean(window[-7:])) if len(window) >= 7 else level,
                    "roll28": float(np.mean(window[-28:])) if len(window) >= 28 else level,
                }
                yhat = float(gbm.predict(pd.DataFrame([features])[feature_columns])[0])
            else:
                yhat = rolling_baseline
            yhat = max(0.0, yhat)
            current_history.loc[len(current_history)] = [day, yhat]

            if day.isoweekday() == 7:
                baseline_value = 0.0
            else:
                baseline_value = float(rolling_baseline)

            forecast_rows.append(
                {
                    "date": day.date().isoformat(),
                    "yhat": round(yhat, 2),
                    "baseline": round(baseline_value, 2),
                    "lower": round(max(0.0, yhat - 1.28 * residual_std), 2),
                    "upper": round(yhat + 1.28 * residual_std, 2),
                }
            )
            totals_yhat[day.date().isoformat()] += yhat
            totals_baseline[day.date().isoformat()] += baseline_value

        series_out.append(
            {
                "branch_id": str(branch_id),
                "specialty": str(specialty),
                "avg_daily_28d": round(level, 2),
                "last_7d_mean": round(rolling_baseline, 2),
                "residual_std": round(residual_std, 3),
                "weekday_means": {str(k): round(v, 2) for k, v in weekday_means.items()},
                "forecast": forecast_rows,
            }
        )

    by_date = []
    for day in sorted(backtest_panel["day"].unique()):
        subset = backtest_panel[backtest_panel["day"] == day]
        by_date.append(
            {
                "date": pd.Timestamp(day).date().isoformat(),
                "actual": int(subset["y"].sum()),
                "moving_average_7": round(float(subset["pred_moving_average_7"].sum()), 2),
                "seasonal_naive_weekday": round(float(subset["pred_seasonal_naive_weekday"].sum()), 2),
                "gradient_boosting": round(float(subset["pred_gradient_boosting"].sum()), 2),
            }
        )

    artifact = {
        "model_version": MODEL_VERSIONS["demand"],
        "artifact_schema_version": 1,
        "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "target": {
            "definition": "Количество запланированных приёмов за календарный день в разрезе (филиал, специальность)",
            "note": "Учитываются все созданные записи на день (включая последующие отмены/неявки) — это мера спроса на слоты.",
        },
        "horizon_days": HORIZON_DAYS,
        "anchor_date": anchor.date().isoformat(),
        "data_cutoff": anchor.date().isoformat(),
        "method_selected": selected["method"],
        "method_selected_label": selected["label"],
        "beats_baseline": bool(beats_baseline),
        "comparison": comparison,
        "backtest": {
            "from": pd.Timestamp(backtest_start).date().isoformat(),
            "to": anchor.date().isoformat(),
            "days": BACKTEST_DAYS,
            "series": int(panel.groupby(["branch_id", "specialty"]).ngroups),
            "rows": int(len(backtest_panel)),
            "by_date": by_date,
        },
        "series": series_out,
        "network": {
            "dates": [day.date().isoformat() for day in horizon_days],
            "yhat_totals": [round(totals_yhat[day.date().isoformat()], 2) for day in horizon_days],
            "baseline_totals": [round(totals_baseline[day.date().isoformat()], 2) for day in horizon_days],
        },
        "reproduce": {
            "command": "python -m medflow_ml.train_demand",
            "seed": SEED,
        },
        "limitations": [
            "Горизонт ограничен 7 днями: на более длинных горизонтах ошибка растёт.",
            "Праздники и кампании не моделируются.",
            "Воскресенье — нерабочий день сети, прогноз фиксирован 0.",
        ],
    }

    DEMAND_ARTIFACT.parent.mkdir(parents=True, exist_ok=True)
    DEMAND_ARTIFACT.write_text(json.dumps(artifact, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"[demand] selected={selected['method']} WAPE={selected['wape']:.3f} "
        f"(baseline={baseline['wape']:.3f}, beats_baseline={beats_baseline}) → {DEMAND_ARTIFACT}"
    )
    return artifact


if __name__ == "__main__":  # pragma: no cover
    main()
