// AUTO-GENERATED from services/ml/artifacts — do not edit by hand.
// Regenerate the models with: cd services/ml && python -m medflow_ml.train_all
/* eslint-disable */
export const NOSHOW_ARTIFACT_JSON: unknown = {
  "model_name": "LogisticRegression (L2, lbfgs)",
  "model_family": "linear-logit",
  "model_version": "noshow-lr-v1.0.0",
  "artifact_schema_version": 1,
  "trained_at": "2026-12-07T16:11:39+00:00",
  "target": {
    "definition": "no_show = 1 if final appointment status is no_show, else 0",
    "excluded_statuses": [
      "scheduled",
      "cancelled"
    ],
    "note": "Отмены анализируются отдельно и не смешиваются с неявками."
  },
  "dataset": {
    "version": "synthetic-2026.12.07-v1-seed42",
    "fingerprint_sha256_16": "f493bfcc1ba7eac0",
    "seed": 42,
    "anchor_date": "2026-12-07",
    "rows_total": 17307,
    "rows_trainable": 13997,
    "quality_checks": {
      "primary_key_unique": {
        "description": "appointment_id уникален",
        "failures": 0,
        "total": 17307,
        "status": "pass"
      },
      "booking_before_visit": {
        "description": "booking_created_at <= scheduled_start_at",
        "failures": 0,
        "total": 17307,
        "status": "pass"
      },
      "positive_duration": {
        "description": "duration_minutes > 0",
        "failures": 0,
        "total": 17307,
        "status": "pass"
      },
      "time_order": {
        "description": "scheduled_end_at > scheduled_start_at",
        "failures": 0,
        "total": 17307,
        "status": "pass"
      },
      "status_enum": {
        "description": "status ∈ {scheduled, attended, no_show, cancelled}",
        "failures": 0,
        "total": 17307,
        "status": "pass"
      },
      "lead_time_consistent": {
        "description": "lead_time_days согласован с датами записи",
        "failures": 0,
        "total": 17307,
        "status": "pass"
      },
      "history_missing_share": {
        "description": "Доля пациентов без истории (ожидаемо для первичных)",
        "failures": 0,
        "total": 17307,
        "status": "pass",
        "value": 0.1613
      },
      "leakage_guard": {
        "description": "Post-outcome / identity поля не входят в матрицу признаков",
        "failures": 0,
        "total": 5,
        "status": "pass",
        "value": [
          "status",
          "outcome_recorded_at",
          "appointment_id",
          "slot_id",
          "patient_ref"
        ]
      }
    }
  },
  "split": {
    "strategy": "strict chronological (train → validation → test)",
    "train": {
      "rows": 9594,
      "from": "2026-09-08",
      "to": "2026-11-07",
      "no_show_rate": 0.1639
    },
    "validation": {
      "rows": 1894,
      "from": "2026-11-09",
      "to": "2026-11-19",
      "no_show_rate": 0.1837
    },
    "test": {
      "rows": 2509,
      "from": "2026-11-20",
      "to": "2026-12-07",
      "no_show_rate": 0.2017
    }
  },
  "threshold": 0.18,
  "threshold_selection": {
    "rule": "max F1 on validation set",
    "validation_f1_at_threshold": 0.4269,
    "curve": [
      {
        "threshold": 0.05,
        "f1": 0.3312
      },
      {
        "threshold": 0.1,
        "f1": 0.3786
      },
      {
        "threshold": 0.15,
        "f1": 0.3967
      },
      {
        "threshold": 0.2,
        "f1": 0.4255
      },
      {
        "threshold": 0.25,
        "f1": 0.4191
      },
      {
        "threshold": 0.3,
        "f1": 0.3975
      },
      {
        "threshold": 0.35,
        "f1": 0.3676
      },
      {
        "threshold": 0.4,
        "f1": 0.3353
      },
      {
        "threshold": 0.45,
        "f1": 0.2765
      },
      {
        "threshold": 0.5,
        "f1": 0.217
      },
      {
        "threshold": 0.55,
        "f1": 0.1741
      },
      {
        "threshold": 0.6,
        "f1": 0.1099
      },
      {
        "threshold": 0.65,
        "f1": 0.0705
      },
      {
        "threshold": 0.7,
        "f1": 0.0443
      },
      {
        "threshold": 0.75,
        "f1": 0.017
      },
      {
        "threshold": 0.8,
        "f1": 0.0114
      },
      {
        "threshold": 0.85,
        "f1": 0
      },
      {
        "threshold": 0.9,
        "f1": 0
      },
      {
        "threshold": 0.95,
        "f1": 0
      }
    ]
  },
  "risk_categories": {
    "medium": 0.2,
    "high": 0.4
  },
  "metrics": {
    "test": {
      "n": 2509,
      "positives": 506,
      "base_rate": 0.2017,
      "threshold": 0.18,
      "pr_auc": 0.4315,
      "roc_auc": 0.7336,
      "precision": 0.3387,
      "recall": 0.6621,
      "f1": 0.4482,
      "specificity": 0.6735,
      "brier": 0.1413,
      "log_loss": 0.4445,
      "confusion": {
        "tp": 335,
        "fp": 654,
        "tn": 1349,
        "fn": 171
      },
      "flagged_share": 0.3942,
      "recall_at_10pct": 0.2648,
      "lift_at_10pct": 2.65
    },
    "validation": {
      "n": 1894,
      "positives": 348,
      "base_rate": 0.1837,
      "threshold": 0.18,
      "pr_auc": 0.3992,
      "roc_auc": 0.7167,
      "precision": 0.323,
      "recall": 0.6293,
      "f1": 0.4269,
      "specificity": 0.7031,
      "brier": 0.1333,
      "log_loss": 0.4291,
      "confusion": {
        "tp": 219,
        "fp": 459,
        "tn": 1087,
        "fn": 129
      },
      "flagged_share": 0.358,
      "recall_at_10pct": 0.2701,
      "lift_at_10pct": 2.71
    },
    "baseline_prior_test": {
      "n": 2509,
      "positives": 506,
      "base_rate": 0.2017,
      "threshold": 0.5,
      "pr_auc": 0.2017,
      "roc_auc": 0.5,
      "precision": 0,
      "recall": 0,
      "f1": 0,
      "specificity": 1,
      "brier": 0.1624,
      "log_loss": 0.5076,
      "confusion": {
        "tp": 0,
        "fp": 0,
        "tn": 2003,
        "fn": 506
      },
      "flagged_share": 0,
      "recall_at_10pct": 0.0909,
      "lift_at_10pct": 0.91
    },
    "baseline_prior_validation": {
      "n": 1894,
      "positives": 348,
      "base_rate": 0.1837,
      "threshold": 0.5,
      "pr_auc": 0.1837,
      "roc_auc": 0.5,
      "precision": 0,
      "recall": 0,
      "f1": 0,
      "specificity": 1,
      "brier": 0.1504,
      "log_loss": 0.4784,
      "confusion": {
        "tp": 0,
        "fp": 0,
        "tn": 1546,
        "fn": 348
      },
      "flagged_share": 0,
      "recall_at_10pct": 0.1063,
      "lift_at_10pct": 1.07
    },
    "rule_based_test": {
      "n": 2509,
      "positives": 506,
      "base_rate": 0.2017,
      "threshold": 0.5,
      "pr_auc": 0.247,
      "roc_auc": 0.6069,
      "precision": 0.2658,
      "recall": 0.7075,
      "f1": 0.3864,
      "specificity": 0.5062,
      "brier": 0.4532,
      "log_loss": 6.2608,
      "confusion": {
        "tp": 358,
        "fp": 989,
        "tn": 1014,
        "fn": 148
      },
      "flagged_share": 0.5369,
      "recall_at_10pct": 0.1245,
      "lift_at_10pct": 1.24
    },
    "rule_based_validation": {
      "n": 1894,
      "positives": 348,
      "base_rate": 0.1837,
      "threshold": 0.5,
      "pr_auc": 0.2188,
      "roc_auc": 0.5905,
      "precision": 0.2373,
      "recall": 0.6552,
      "f1": 0.3484,
      "specificity": 0.5259,
      "brier": 0.4504,
      "log_loss": 6.2221,
      "confusion": {
        "tp": 228,
        "fp": 733,
        "tn": 813,
        "fn": 120
      },
      "flagged_share": 0.5074,
      "recall_at_10pct": 0.1351,
      "lift_at_10pct": 1.35
    }
  },
  "comparison": [
    {
      "model": "DummyClassifier (prior)",
      "role": "baseline",
      "validation": {
        "n": 1894,
        "positives": 348,
        "base_rate": 0.1837,
        "threshold": 0.5,
        "pr_auc": 0.1837,
        "roc_auc": 0.5,
        "precision": 0,
        "recall": 0,
        "f1": 0,
        "specificity": 1,
        "brier": 0.1504,
        "log_loss": 0.4784,
        "confusion": {
          "tp": 0,
          "fp": 0,
          "tn": 1546,
          "fn": 348
        },
        "flagged_share": 0,
        "recall_at_10pct": 0.1063,
        "lift_at_10pct": 1.07
      },
      "test": {
        "n": 2509,
        "positives": 506,
        "base_rate": 0.2017,
        "threshold": 0.5,
        "pr_auc": 0.2017,
        "roc_auc": 0.5,
        "precision": 0,
        "recall": 0,
        "f1": 0,
        "specificity": 1,
        "brier": 0.1624,
        "log_loss": 0.5076,
        "confusion": {
          "tp": 0,
          "fp": 0,
          "tn": 2003,
          "fn": 506
        },
        "flagged_share": 0,
        "recall_at_10pct": 0.0909,
        "lift_at_10pct": 0.91
      }
    },
    {
      "model": "Rule heuristic (prev_no_show>0 or lead≥14)",
      "role": "baseline",
      "validation": {
        "n": 1894,
        "positives": 348,
        "base_rate": 0.1837,
        "threshold": 0.5,
        "pr_auc": 0.2188,
        "roc_auc": 0.5905,
        "precision": 0.2373,
        "recall": 0.6552,
        "f1": 0.3484,
        "specificity": 0.5259,
        "brier": 0.4504,
        "log_loss": 6.2221,
        "confusion": {
          "tp": 228,
          "fp": 733,
          "tn": 813,
          "fn": 120
        },
        "flagged_share": 0.5074,
        "recall_at_10pct": 0.1351,
        "lift_at_10pct": 1.35
      },
      "test": {
        "n": 2509,
        "positives": 506,
        "base_rate": 0.2017,
        "threshold": 0.5,
        "pr_auc": 0.247,
        "roc_auc": 0.6069,
        "precision": 0.2658,
        "recall": 0.7075,
        "f1": 0.3864,
        "specificity": 0.5062,
        "brier": 0.4532,
        "log_loss": 6.2608,
        "confusion": {
          "tp": 358,
          "fp": 989,
          "tn": 1014,
          "fn": 148
        },
        "flagged_share": 0.5369,
        "recall_at_10pct": 0.1245,
        "lift_at_10pct": 1.24
      }
    },
    {
      "model": "LogisticRegression (deployed)",
      "role": "deployed",
      "validation": {
        "n": 1894,
        "positives": 348,
        "base_rate": 0.1837,
        "threshold": 0.18,
        "pr_auc": 0.3992,
        "roc_auc": 0.7167,
        "precision": 0.323,
        "recall": 0.6293,
        "f1": 0.4269,
        "specificity": 0.7031,
        "brier": 0.1333,
        "log_loss": 0.4291,
        "confusion": {
          "tp": 219,
          "fp": 459,
          "tn": 1087,
          "fn": 129
        },
        "flagged_share": 0.358,
        "recall_at_10pct": 0.2701,
        "lift_at_10pct": 2.71
      },
      "test": {
        "n": 2509,
        "positives": 506,
        "base_rate": 0.2017,
        "threshold": 0.18,
        "pr_auc": 0.4315,
        "roc_auc": 0.7336,
        "precision": 0.3387,
        "recall": 0.6621,
        "f1": 0.4482,
        "specificity": 0.6735,
        "brier": 0.1413,
        "log_loss": 0.4445,
        "confusion": {
          "tp": 335,
          "fp": 654,
          "tn": 1349,
          "fn": 171
        },
        "flagged_share": 0.3942,
        "recall_at_10pct": 0.2648,
        "lift_at_10pct": 2.65
      }
    },
    {
      "model": "GradientBoosting",
      "role": "challenger",
      "validation": {
        "n": 1894,
        "positives": 348,
        "base_rate": 0.1837,
        "threshold": 0.5,
        "pr_auc": 0.3648,
        "roc_auc": 0.7115,
        "precision": 0.506,
        "recall": 0.1207,
        "f1": 0.1949,
        "specificity": 0.9735,
        "brier": 0.1368,
        "log_loss": 0.437,
        "confusion": {
          "tp": 42,
          "fp": 41,
          "tn": 1505,
          "fn": 306
        },
        "flagged_share": 0.0438,
        "recall_at_10pct": 0.2557,
        "lift_at_10pct": 2.56
      },
      "test": {
        "n": 2509,
        "positives": 506,
        "base_rate": 0.2017,
        "threshold": 0.2,
        "pr_auc": 0.4022,
        "roc_auc": 0.7232,
        "precision": 0.3391,
        "recall": 0.5771,
        "f1": 0.4272,
        "specificity": 0.7159,
        "brier": 0.1446,
        "log_loss": 0.4538,
        "confusion": {
          "tp": 292,
          "fp": 569,
          "tn": 1434,
          "fn": 214
        },
        "flagged_share": 0.3432,
        "recall_at_10pct": 0.2569,
        "lift_at_10pct": 2.57
      }
    }
  ],
  "calibration": {
    "bins": [
      {
        "bin_lower": 0,
        "bin_upper": 0.1,
        "count": 886,
        "pred_mean": 0.0612,
        "observed_rate": 0.0722
      },
      {
        "bin_lower": 0.1,
        "bin_upper": 0.2,
        "count": 741,
        "pred_mean": 0.1454,
        "observed_rate": 0.1822
      },
      {
        "bin_lower": 0.2,
        "bin_upper": 0.3,
        "count": 417,
        "pred_mean": 0.2436,
        "observed_rate": 0.259
      },
      {
        "bin_lower": 0.3,
        "bin_upper": 0.4,
        "count": 218,
        "pred_mean": 0.3468,
        "observed_rate": 0.3028
      },
      {
        "bin_lower": 0.4,
        "bin_upper": 0.5,
        "count": 113,
        "pred_mean": 0.4443,
        "observed_rate": 0.4867
      },
      {
        "bin_lower": 0.5,
        "bin_upper": 0.6,
        "count": 65,
        "pred_mean": 0.5432,
        "observed_rate": 0.5231
      },
      {
        "bin_lower": 0.6,
        "bin_upper": 0.7,
        "count": 42,
        "pred_mean": 0.6488,
        "observed_rate": 0.5714
      },
      {
        "bin_lower": 0.7,
        "bin_upper": 0.8,
        "count": 25,
        "pred_mean": 0.7479,
        "observed_rate": 0.72
      },
      {
        "bin_lower": 0.8,
        "bin_upper": 0.9,
        "count": 2,
        "pred_mean": 0.8232,
        "observed_rate": 1
      },
      {
        "bin_lower": 0.9,
        "bin_upper": 1,
        "count": 0,
        "pred_mean": null,
        "observed_rate": null
      }
    ],
    "ece": 0.0253
  },
  "pr_curve": [
    {
      "recall": 1,
      "precision": 0.2017
    },
    {
      "recall": 0.996,
      "precision": 0.2062
    },
    {
      "recall": 0.9901,
      "precision": 0.2105
    },
    {
      "recall": 0.9901,
      "precision": 0.2163
    },
    {
      "recall": 0.9862,
      "precision": 0.2216
    },
    {
      "recall": 0.9723,
      "precision": 0.225
    },
    {
      "recall": 0.9644,
      "precision": 0.2299
    },
    {
      "recall": 0.9585,
      "precision": 0.2356
    },
    {
      "recall": 0.9526,
      "precision": 0.2417
    },
    {
      "recall": 0.9427,
      "precision": 0.2472
    },
    {
      "recall": 0.9269,
      "precision": 0.2516
    },
    {
      "recall": 0.9111,
      "precision": 0.2563
    },
    {
      "recall": 0.9032,
      "precision": 0.2634
    },
    {
      "recall": 0.8874,
      "precision": 0.2687
    },
    {
      "recall": 0.8696,
      "precision": 0.274
    },
    {
      "recall": 0.8577,
      "precision": 0.2815
    },
    {
      "recall": 0.836,
      "precision": 0.2864
    },
    {
      "recall": 0.8123,
      "precision": 0.2909
    },
    {
      "recall": 0.7984,
      "precision": 0.2995
    },
    {
      "recall": 0.7747,
      "precision": 0.3053
    },
    {
      "recall": 0.751,
      "precision": 0.3115
    },
    {
      "recall": 0.7292,
      "precision": 0.3192
    },
    {
      "recall": 0.6957,
      "precision": 0.3223
    },
    {
      "recall": 0.6759,
      "precision": 0.3327
    },
    {
      "recall": 0.6462,
      "precision": 0.3396
    },
    {
      "recall": 0.6146,
      "precision": 0.3463
    },
    {
      "recall": 0.585,
      "precision": 0.3549
    },
    {
      "recall": 0.5553,
      "precision": 0.3649
    },
    {
      "recall": 0.5198,
      "precision": 0.3725
    },
    {
      "recall": 0.4881,
      "precision": 0.3847
    },
    {
      "recall": 0.4526,
      "precision": 0.3969
    },
    {
      "recall": 0.4209,
      "precision": 0.4152
    },
    {
      "recall": 0.3893,
      "precision": 0.4388
    },
    {
      "recall": 0.3636,
      "precision": 0.4779
    },
    {
      "recall": 0.3103,
      "precision": 0.4891
    },
    {
      "recall": 0.2668,
      "precision": 0.5253
    },
    {
      "recall": 0.2194,
      "precision": 0.5751
    },
    {
      "recall": 0.1482,
      "precision": 0.5814
    },
    {
      "recall": 0.085,
      "precision": 0.6615
    },
    {
      "recall": 0,
      "precision": 1
    }
  ],
  "slices": {
    "branch": [
      {
        "key": "BR-ALM-01",
        "n": 743,
        "positives": 149,
        "pr_auc": 0.4377,
        "roc_auc": 0.7266,
        "recall": 0.651,
        "f1": 0.4163,
        "brier": 0.1406
      },
      {
        "key": "BR-ALM-02",
        "n": 642,
        "positives": 124,
        "pr_auc": 0.3623,
        "roc_auc": 0.7024,
        "recall": 0.6613,
        "f1": 0.4327,
        "brier": 0.1441
      },
      {
        "key": "BR-AST-01",
        "n": 590,
        "positives": 121,
        "pr_auc": 0.4882,
        "roc_auc": 0.7729,
        "recall": 0.686,
        "f1": 0.4729,
        "brier": 0.1351
      },
      {
        "key": "BR-SHY-01",
        "n": 534,
        "positives": 112,
        "pr_auc": 0.4476,
        "roc_auc": 0.7327,
        "recall": 0.6518,
        "f1": 0.4883,
        "brier": 0.1461
      }
    ],
    "specialty": [
      {
        "key": "cardiology",
        "n": 291,
        "positives": 63,
        "pr_auc": 0.4915,
        "roc_auc": 0.7458,
        "recall": 0.746,
        "f1": 0.487,
        "brier": 0.1452
      },
      {
        "key": "dermatology",
        "n": 305,
        "positives": 69,
        "pr_auc": 0.5328,
        "roc_auc": 0.7516,
        "recall": 0.7681,
        "f1": 0.493,
        "brier": 0.1453
      },
      {
        "key": "endocrinology",
        "n": 154,
        "positives": 27,
        "pr_auc": 0.4783,
        "roc_auc": 0.7407,
        "recall": 0.6296,
        "f1": 0.3434,
        "brier": 0.1225
      },
      {
        "key": "neurology",
        "n": 223,
        "positives": 57,
        "pr_auc": 0.4449,
        "roc_auc": 0.719,
        "recall": 0.6842,
        "f1": 0.4875,
        "brier": 0.1716
      },
      {
        "key": "pediatrics",
        "n": 683,
        "positives": 114,
        "pr_auc": 0.3605,
        "roc_auc": 0.7116,
        "recall": 0.5702,
        "f1": 0.4167,
        "brier": 0.126
      },
      {
        "key": "therapy",
        "n": 853,
        "positives": 176,
        "pr_auc": 0.4068,
        "roc_auc": 0.7317,
        "recall": 0.6477,
        "f1": 0.4419,
        "brier": 0.1464
      }
    ]
  },
  "features": [
    {
      "name": "num:lead_time_log",
      "kind": "numeric",
      "source": "lead_time_log",
      "value": null,
      "group": "lead_time",
      "coef": 0.262847336625,
      "importance": 0.0808,
      "mean_train": 1.5076875,
      "group_label_ru": "lead_time"
    },
    {
      "name": "num:prev_no_shows_capped",
      "kind": "numeric",
      "source": "prev_no_shows_capped",
      "value": null,
      "group": "history",
      "coef": 0.694739694427,
      "importance": 0.13988,
      "mean_train": 0.30758808,
      "group_label_ru": "history"
    },
    {
      "name": "num:prev_cancellations_capped",
      "kind": "numeric",
      "source": "prev_cancellations_capped",
      "value": null,
      "group": "history",
      "coef": 0.191905305239,
      "importance": 0.02432,
      "mean_train": 0.14561184,
      "group_label_ru": "history"
    },
    {
      "name": "num:prev_visits_capped",
      "kind": "numeric",
      "source": "prev_visits_capped",
      "value": null,
      "group": "history",
      "coef": -0.0968657769958,
      "importance": 0.05169,
      "mean_train": 1.6340421,
      "group_label_ru": "history"
    },
    {
      "name": "num:attendance_rate",
      "kind": "numeric",
      "source": "attendance_rate",
      "value": null,
      "group": "history",
      "coef": 0.193845994548,
      "importance": 0.01818,
      "mean_train": 0.74911799,
      "group_label_ru": "history"
    },
    {
      "name": "num:is_new_patient",
      "kind": "numeric",
      "source": "is_new_patient",
      "value": null,
      "group": "patient_type",
      "coef": -0.354382709775,
      "importance": 0.05117,
      "mean_train": 0.26224724,
      "group_label_ru": "patient_type"
    },
    {
      "name": "num:reminder_sent",
      "kind": "numeric",
      "source": "reminder_sent",
      "value": null,
      "group": "reminder",
      "coef": -0.493851069925,
      "importance": 0.07368,
      "mean_train": 0.70835939,
      "group_label_ru": "reminder"
    },
    {
      "name": "num:confirmed",
      "kind": "numeric",
      "source": "confirmed",
      "value": null,
      "group": "confirmation",
      "coef": -1.1188123968,
      "importance": 0.18346,
      "mean_train": 0.52178445,
      "group_label_ru": "confirmation"
    },
    {
      "name": "num:follow_up",
      "kind": "numeric",
      "source": "follow_up",
      "value": null,
      "group": "visit_type",
      "coef": -0.69424872925,
      "importance": 0.10024,
      "mean_train": 0.73775276,
      "group_label_ru": "visit_type"
    },
    {
      "name": "cat:booking_channel=app",
      "kind": "onehot",
      "source": "booking_channel",
      "value": "app",
      "group": "channel",
      "coef": 0.143143080035,
      "importance": 0.01789,
      "mean_train": 0.17583907,
      "group_label_ru": "channel"
    },
    {
      "name": "cat:booking_channel=reception",
      "kind": "onehot",
      "source": "booking_channel",
      "value": "reception",
      "group": "channel",
      "coef": -0.117106545136,
      "importance": 0.01694,
      "mean_train": 0.26391495,
      "group_label_ru": "channel"
    },
    {
      "name": "cat:booking_channel=web",
      "kind": "onehot",
      "source": "booking_channel",
      "value": "web",
      "group": "channel",
      "coef": 0.403916348714,
      "importance": 0.06191,
      "mean_train": 0.32113821,
      "group_label_ru": "channel"
    },
    {
      "name": "cat:specialty=cardiology",
      "kind": "onehot",
      "source": "specialty",
      "value": "cardiology",
      "group": "specialty",
      "coef": 0.123411217465,
      "importance": 0.01297,
      "mean_train": 0.11601001,
      "group_label_ru": "specialty"
    },
    {
      "name": "cat:specialty=dermatology",
      "kind": "onehot",
      "source": "specialty",
      "value": "dermatology",
      "group": "specialty",
      "coef": 0.30633603377,
      "importance": 0.03406,
      "mean_train": 0.13216594,
      "group_label_ru": "specialty"
    },
    {
      "name": "cat:specialty=endocrinology",
      "kind": "onehot",
      "source": "specialty",
      "value": "endocrinology",
      "group": "specialty",
      "coef": 0.0916471771045,
      "importance": 0.00755,
      "mean_train": 0.067542214,
      "group_label_ru": "specialty"
    },
    {
      "name": "cat:specialty=neurology",
      "kind": "onehot",
      "source": "specialty",
      "value": "neurology",
      "group": "specialty",
      "coef": 0.124527436326,
      "importance": 0.0114,
      "mean_train": 0.085053158,
      "group_label_ru": "specialty"
    },
    {
      "name": "cat:specialty=pediatrics",
      "kind": "onehot",
      "source": "specialty",
      "value": "pediatrics",
      "group": "specialty",
      "coef": -0.218330658484,
      "importance": 0.03168,
      "mean_train": 0.26631228,
      "group_label_ru": "specialty"
    },
    {
      "name": "cat:branch_id=BR-ALM-01",
      "kind": "onehot",
      "source": "branch_id",
      "value": "BR-ALM-01",
      "group": "branch",
      "coef": 0.0553765208281,
      "importance": 0.0084,
      "mean_train": 0.30946425,
      "group_label_ru": "branch"
    },
    {
      "name": "cat:branch_id=BR-AST-01",
      "kind": "onehot",
      "source": "branch_id",
      "value": "BR-AST-01",
      "group": "branch",
      "coef": -0.0559860071257,
      "importance": 0.00776,
      "mean_train": 0.23254117,
      "group_label_ru": "branch"
    },
    {
      "name": "cat:branch_id=BR-SHY-01",
      "kind": "onehot",
      "source": "branch_id",
      "value": "BR-SHY-01",
      "group": "branch",
      "coef": -0.00276774330943,
      "importance": 0.00037,
      "mean_train": 0.21023556,
      "group_label_ru": "branch"
    },
    {
      "name": "cat:hour_bucket=early",
      "kind": "onehot",
      "source": "hour_bucket",
      "value": "early",
      "group": "time",
      "coef": 0.164469134831,
      "importance": 0.02248,
      "mean_train": 0.22316031,
      "group_label_ru": "time"
    },
    {
      "name": "cat:hour_bucket=late",
      "kind": "onehot",
      "source": "hour_bucket",
      "value": "late",
      "group": "time",
      "coef": 0.0314640078873,
      "importance": 0.00345,
      "mean_train": 0.12830936,
      "group_label_ru": "time"
    },
    {
      "name": "cat:weekday=1",
      "kind": "onehot",
      "source": "weekday",
      "value": "1",
      "group": "time",
      "coef": 0.169922909054,
      "importance": 0.02142,
      "mean_train": 0.17969564,
      "group_label_ru": "time"
    },
    {
      "name": "cat:weekday=3",
      "kind": "onehot",
      "source": "weekday",
      "value": "3",
      "group": "time",
      "coef": -0.033752501636,
      "importance": 0.00436,
      "mean_train": 0.19157807,
      "group_label_ru": "time"
    },
    {
      "name": "cat:weekday=4",
      "kind": "onehot",
      "source": "weekday",
      "value": "4",
      "group": "time",
      "coef": 0.0307404257782,
      "importance": 0.00399,
      "mean_train": 0.19366271,
      "group_label_ru": "time"
    },
    {
      "name": "cat:weekday=5",
      "kind": "onehot",
      "source": "weekday",
      "value": "5",
      "group": "time",
      "coef": -0.039574856627,
      "importance": 0.00499,
      "mean_train": 0.1802168,
      "group_label_ru": "time"
    },
    {
      "name": "cat:weekday=6",
      "kind": "onehot",
      "source": "weekday",
      "value": "6",
      "group": "time",
      "coef": -0.0622101197696,
      "importance": 0.00494,
      "mean_train": 0.062539087,
      "group_label_ru": "time"
    }
  ],
  "preprocessing": {
    "intercept": -1.13382416027,
    "spec": {
      "derived": {
        "lead_time_log": {
          "op": "log1p_clip",
          "field": "lead_time_days",
          "clip_max": 3.4
        },
        "prev_no_shows_capped": {
          "op": "min",
          "field": "previous_no_shows",
          "cap": 3
        },
        "prev_cancellations_capped": {
          "op": "min",
          "field": "previous_cancellations",
          "cap": 2
        },
        "prev_visits_capped": {
          "op": "min",
          "field": "previous_visits",
          "cap": 6
        },
        "attendance_rate": {
          "op": "impute",
          "field": "historical_attendance_rate",
          "impute": 0.5
        },
        "is_new_patient": {
          "op": "bool01",
          "field": "is_new_patient"
        },
        "reminder_sent": {
          "op": "bool01",
          "field": "reminder_sent"
        },
        "confirmed": {
          "op": "equals",
          "field": "confirmation_status",
          "value": "confirmed"
        },
        "follow_up": {
          "op": "equals",
          "field": "appointment_type",
          "value": "follow_up"
        },
        "booking_channel": {
          "op": "raw",
          "field": "booking_channel"
        },
        "specialty": {
          "op": "raw",
          "field": "specialty"
        },
        "branch_id": {
          "op": "raw",
          "field": "branch_id"
        },
        "hour_bucket": {
          "op": "hour_bucket",
          "field": "scheduled_start_at",
          "tz_offset_minutes": 300,
          "early_max_hour": 9,
          "late_min_hour": 16
        },
        "weekday": {
          "op": "weekday_iso",
          "field": "scheduled_start_at",
          "tz_offset_minutes": 300
        }
      },
      "numeric_features": [
        "lead_time_log",
        "prev_no_shows_capped",
        "prev_cancellations_capped",
        "prev_visits_capped",
        "attendance_rate",
        "is_new_patient",
        "reminder_sent",
        "confirmed",
        "follow_up"
      ],
      "categorical_features": [
        {
          "source": "booking_channel",
          "values": [
            "app",
            "reception",
            "web"
          ],
          "reference": "call"
        },
        {
          "source": "specialty",
          "values": [
            "cardiology",
            "dermatology",
            "endocrinology",
            "neurology",
            "pediatrics"
          ],
          "reference": "therapy"
        },
        {
          "source": "branch_id",
          "values": [
            "BR-ALM-01",
            "BR-AST-01",
            "BR-SHY-01"
          ],
          "reference": "BR-ALM-02"
        },
        {
          "source": "hour_bucket",
          "values": [
            "early",
            "late"
          ],
          "reference": "mid"
        },
        {
          "source": "weekday",
          "values": [
            "1",
            "3",
            "4",
            "5",
            "6"
          ],
          "reference": "2"
        }
      ],
      "intercept_placement": "logit = intercept + sum(coef_i * x_i)"
    }
  },
  "leakage_guard": {
    "forbidden_columns": [
      "status",
      "outcome_recorded_at",
      "appointment_id",
      "slot_id",
      "patient_ref",
      "created_by"
    ],
    "present_in_matrix": [],
    "columns_in_raw_dataset_but_excluded": [
      "appointment_id",
      "outcome_recorded_at",
      "patient_ref",
      "slot_id",
      "status"
    ],
    "status": "pass",
    "statement": "Матрица признаков содержит только поля, известные на момент расчёта прогноза."
  },
  "reproduce": {
    "command": "cd apps/web && npm run generate:data && cd ../../services/ml && python -m medflow_ml.train_noshow",
    "seed": 42,
    "requirements": "services/ml/requirements.txt"
  },
  "notes": [
    "Deployed model is the transparent linear one: exact per-feature contributions, no black box.",
    "GradientBoosting is trained as a challenger for an honest comparison and is not deployed.",
    "Probabilities describe statistical correlation only — never a guarantee and never a reason to deny care."
  ],
  "parity": {
    "reference_vs_sklearn_max_abs_diff": 0,
    "tolerance": 0.000001,
    "status": "pass"
  }
};
export const DEMAND_ARTIFACT_JSON: unknown = {
  "model_version": "demand-v1.0.0",
  "artifact_schema_version": 1,
  "trained_at": "2026-12-07T15:47:19+00:00",
  "target": {
    "definition": "Количество запланированных приёмов за календарный день в разрезе (филиал, специальность)",
    "note": "Учитываются все созданные записи на день (включая последующие отмены/неявки) — это мера спроса на слоты."
  },
  "horizon_days": 7,
  "anchor_date": "2026-12-07",
  "data_cutoff": "2026-12-07",
  "method_selected": "seasonal_naive_weekday",
  "method_selected_label": "Сезонный наивный (среднее по дню недели за 4 недели)",
  "beats_baseline": true,
  "comparison": [
    {
      "method": "moving_average_7",
      "label": "Скользящее среднее (7 дней)",
      "role": "baseline",
      "wape": 0.4863,
      "mae": 3.9033,
      "n": 294
    },
    {
      "method": "seasonal_naive_weekday",
      "label": "Сезонный наивный (среднее по дню недели за 4 недели)",
      "role": "candidate",
      "wape": 0.1428,
      "mae": 1.1463,
      "n": 294
    },
    {
      "method": "gradient_boosting",
      "label": "Градиентный бустинг (календарь + лаги)",
      "role": "candidate",
      "wape": 0.1675,
      "mae": 1.345,
      "n": 294
    }
  ],
  "backtest": {
    "from": "2026-11-24",
    "to": "2026-12-07",
    "days": 14,
    "series": 21,
    "rows": 294,
    "by_date": [
      {
        "date": "2026-11-24",
        "actual": 211,
        "moving_average_7": 162.57,
        "seasonal_naive_weekday": 218.25,
        "gradient_boosting": 211.21
      },
      {
        "date": "2026-11-25",
        "actual": 223,
        "moving_average_7": 162.71,
        "seasonal_naive_weekday": 222.75,
        "gradient_boosting": 214.23
      },
      {
        "date": "2026-11-26",
        "actual": 223,
        "moving_average_7": 163.86,
        "seasonal_naive_weekday": 219,
        "gradient_boosting": 214.11
      },
      {
        "date": "2026-11-27",
        "actual": 211,
        "moving_average_7": 164,
        "seasonal_naive_weekday": 212.25,
        "gradient_boosting": 202.93
      },
      {
        "date": "2026-11-28",
        "actual": 80,
        "moving_average_7": 165.71,
        "seasonal_naive_weekday": 75.25,
        "gradient_boosting": 76.09
      },
      {
        "date": "2026-11-29",
        "actual": 0,
        "moving_average_7": 166.14,
        "seasonal_naive_weekday": 0,
        "gradient_boosting": 0.58
      },
      {
        "date": "2026-11-30",
        "actual": 227,
        "moving_average_7": 166.14,
        "seasonal_naive_weekday": 223.75,
        "gradient_boosting": 220.48
      },
      {
        "date": "2026-12-01",
        "actual": 222,
        "moving_average_7": 167.86,
        "seasonal_naive_weekday": 218.25,
        "gradient_boosting": 216.34
      },
      {
        "date": "2026-12-02",
        "actual": 222,
        "moving_average_7": 169.43,
        "seasonal_naive_weekday": 222.75,
        "gradient_boosting": 210.74
      },
      {
        "date": "2026-12-03",
        "actual": 229,
        "moving_average_7": 169.29,
        "seasonal_naive_weekday": 219,
        "gradient_boosting": 209.96
      },
      {
        "date": "2026-12-04",
        "actual": 200,
        "moving_average_7": 170.14,
        "seasonal_naive_weekday": 212.25,
        "gradient_boosting": 203.4
      },
      {
        "date": "2026-12-05",
        "actual": 77,
        "moving_average_7": 168.57,
        "seasonal_naive_weekday": 75.25,
        "gradient_boosting": 80.88
      },
      {
        "date": "2026-12-06",
        "actual": 0,
        "moving_average_7": 168.14,
        "seasonal_naive_weekday": 0,
        "gradient_boosting": -0.18
      },
      {
        "date": "2026-12-07",
        "actual": 235,
        "moving_average_7": 168.14,
        "seasonal_naive_weekday": 223.75,
        "gradient_boosting": 220.39
      }
    ]
  },
  "series": [
    {
      "branch_id": "BR-ALM-01",
      "specialty": "cardiology",
      "avg_daily_28d": 5.21,
      "last_7d_mean": 5.14,
      "residual_std": 0.8,
      "weekday_means": {
        "1": 7.75,
        "2": 6.75,
        "3": 7,
        "4": 8.25,
        "5": 6.75,
        "6": 0
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 6.75,
          "baseline": 5.14,
          "lower": 5.73,
          "upper": 7.77
        },
        {
          "date": "2026-12-09",
          "yhat": 7,
          "baseline": 5.14,
          "lower": 5.98,
          "upper": 8.02
        },
        {
          "date": "2026-12-10",
          "yhat": 8.25,
          "baseline": 5.14,
          "lower": 7.23,
          "upper": 9.27
        },
        {
          "date": "2026-12-11",
          "yhat": 6.75,
          "baseline": 5.14,
          "lower": 5.73,
          "upper": 7.77
        },
        {
          "date": "2026-12-12",
          "yhat": 0,
          "baseline": 5.14,
          "lower": 0,
          "upper": 1.02
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.02
        },
        {
          "date": "2026-12-14",
          "yhat": 7.75,
          "baseline": 5.14,
          "lower": 6.73,
          "upper": 8.77
        }
      ]
    },
    {
      "branch_id": "BR-ALM-01",
      "specialty": "dermatology",
      "avg_daily_28d": 6.29,
      "last_7d_mean": 6.14,
      "residual_std": 2.681,
      "weekday_means": {
        "1": 7.75,
        "2": 8.5,
        "3": 9.5,
        "4": 9.5,
        "5": 8.75,
        "6": 0
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 8.5,
          "baseline": 6.14,
          "lower": 5.07,
          "upper": 11.93
        },
        {
          "date": "2026-12-09",
          "yhat": 9.5,
          "baseline": 6.14,
          "lower": 6.07,
          "upper": 12.93
        },
        {
          "date": "2026-12-10",
          "yhat": 9.5,
          "baseline": 6.14,
          "lower": 6.07,
          "upper": 12.93
        },
        {
          "date": "2026-12-11",
          "yhat": 8.75,
          "baseline": 6.14,
          "lower": 5.32,
          "upper": 12.18
        },
        {
          "date": "2026-12-12",
          "yhat": 0,
          "baseline": 6.14,
          "lower": 0,
          "upper": 3.43
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 3.43
        },
        {
          "date": "2026-12-14",
          "yhat": 7.75,
          "baseline": 6.14,
          "lower": 4.32,
          "upper": 11.18
        }
      ]
    },
    {
      "branch_id": "BR-ALM-01",
      "specialty": "endocrinology",
      "avg_daily_28d": 6.54,
      "last_7d_mean": 6.29,
      "residual_std": 1.008,
      "weekday_means": {
        "1": 9.25,
        "2": 8.75,
        "3": 9,
        "4": 9.25,
        "5": 9.5,
        "6": 0
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 8.75,
          "baseline": 6.29,
          "lower": 7.46,
          "upper": 10.04
        },
        {
          "date": "2026-12-09",
          "yhat": 9,
          "baseline": 6.29,
          "lower": 7.71,
          "upper": 10.29
        },
        {
          "date": "2026-12-10",
          "yhat": 9.25,
          "baseline": 6.29,
          "lower": 7.96,
          "upper": 10.54
        },
        {
          "date": "2026-12-11",
          "yhat": 9.5,
          "baseline": 6.29,
          "lower": 8.21,
          "upper": 10.79
        },
        {
          "date": "2026-12-12",
          "yhat": 0,
          "baseline": 6.29,
          "lower": 0,
          "upper": 1.29
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.29
        },
        {
          "date": "2026-12-14",
          "yhat": 9.25,
          "baseline": 6.29,
          "lower": 7.96,
          "upper": 10.54
        }
      ]
    },
    {
      "branch_id": "BR-ALM-01",
      "specialty": "neurology",
      "avg_daily_28d": 4.18,
      "last_7d_mean": 3.29,
      "residual_std": 1.748,
      "weekday_means": {
        "1": 4.5,
        "2": 5.75,
        "3": 5.25,
        "4": 5,
        "5": 5,
        "6": 3.75
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 5.75,
          "baseline": 3.29,
          "lower": 3.51,
          "upper": 7.99
        },
        {
          "date": "2026-12-09",
          "yhat": 5.25,
          "baseline": 3.29,
          "lower": 3.01,
          "upper": 7.49
        },
        {
          "date": "2026-12-10",
          "yhat": 5,
          "baseline": 3.29,
          "lower": 2.76,
          "upper": 7.24
        },
        {
          "date": "2026-12-11",
          "yhat": 5,
          "baseline": 3.29,
          "lower": 2.76,
          "upper": 7.24
        },
        {
          "date": "2026-12-12",
          "yhat": 3.75,
          "baseline": 3.29,
          "lower": 1.51,
          "upper": 5.99
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 2.24
        },
        {
          "date": "2026-12-14",
          "yhat": 4.5,
          "baseline": 3.29,
          "lower": 2.26,
          "upper": 6.74
        }
      ]
    },
    {
      "branch_id": "BR-ALM-01",
      "specialty": "pediatrics",
      "avg_daily_28d": 12.79,
      "last_7d_mean": 12.14,
      "residual_std": 5.21,
      "weekday_means": {
        "1": 13.25,
        "2": 17.75,
        "3": 17.5,
        "4": 17.5,
        "5": 11.75,
        "6": 11.75
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 17.75,
          "baseline": 12.14,
          "lower": 11.08,
          "upper": 24.42
        },
        {
          "date": "2026-12-09",
          "yhat": 17.5,
          "baseline": 12.14,
          "lower": 10.83,
          "upper": 24.17
        },
        {
          "date": "2026-12-10",
          "yhat": 17.5,
          "baseline": 12.14,
          "lower": 10.83,
          "upper": 24.17
        },
        {
          "date": "2026-12-11",
          "yhat": 11.75,
          "baseline": 12.14,
          "lower": 5.08,
          "upper": 18.42
        },
        {
          "date": "2026-12-12",
          "yhat": 11.75,
          "baseline": 12.14,
          "lower": 5.08,
          "upper": 18.42
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 6.67
        },
        {
          "date": "2026-12-14",
          "yhat": 13.25,
          "baseline": 12.14,
          "lower": 6.58,
          "upper": 19.92
        }
      ]
    },
    {
      "branch_id": "BR-ALM-01",
      "specialty": "therapy",
      "avg_daily_28d": 15.43,
      "last_7d_mean": 16.14,
      "residual_std": 2.777,
      "weekday_means": {
        "1": 19.75,
        "2": 19.5,
        "3": 19,
        "4": 21.5,
        "5": 20.5,
        "6": 7.75
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 19.5,
          "baseline": 16.14,
          "lower": 15.95,
          "upper": 23.05
        },
        {
          "date": "2026-12-09",
          "yhat": 19,
          "baseline": 16.14,
          "lower": 15.45,
          "upper": 22.55
        },
        {
          "date": "2026-12-10",
          "yhat": 21.5,
          "baseline": 16.14,
          "lower": 17.95,
          "upper": 25.05
        },
        {
          "date": "2026-12-11",
          "yhat": 20.5,
          "baseline": 16.14,
          "lower": 16.95,
          "upper": 24.05
        },
        {
          "date": "2026-12-12",
          "yhat": 7.75,
          "baseline": 16.14,
          "lower": 4.2,
          "upper": 11.3
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 3.55
        },
        {
          "date": "2026-12-14",
          "yhat": 19.75,
          "baseline": 16.14,
          "lower": 16.2,
          "upper": 23.3
        }
      ]
    },
    {
      "branch_id": "BR-ALM-02",
      "specialty": "cardiology",
      "avg_daily_28d": 4.71,
      "last_7d_mean": 5.29,
      "residual_std": 1.483,
      "weekday_means": {
        "1": 7.25,
        "2": 7.5,
        "3": 7,
        "4": 5.5,
        "5": 5.75,
        "6": 0
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 7.5,
          "baseline": 5.29,
          "lower": 5.6,
          "upper": 9.4
        },
        {
          "date": "2026-12-09",
          "yhat": 7,
          "baseline": 5.29,
          "lower": 5.1,
          "upper": 8.9
        },
        {
          "date": "2026-12-10",
          "yhat": 5.5,
          "baseline": 5.29,
          "lower": 3.6,
          "upper": 7.4
        },
        {
          "date": "2026-12-11",
          "yhat": 5.75,
          "baseline": 5.29,
          "lower": 3.85,
          "upper": 7.65
        },
        {
          "date": "2026-12-12",
          "yhat": 0,
          "baseline": 5.29,
          "lower": 0,
          "upper": 1.9
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.9
        },
        {
          "date": "2026-12-14",
          "yhat": 7.25,
          "baseline": 5.29,
          "lower": 5.35,
          "upper": 9.15
        }
      ]
    },
    {
      "branch_id": "BR-ALM-02",
      "specialty": "dermatology",
      "avg_daily_28d": 5.07,
      "last_7d_mean": 5.29,
      "residual_std": 2.352,
      "weekday_means": {
        "1": 8,
        "2": 6.5,
        "3": 6.75,
        "4": 7.75,
        "5": 6.5,
        "6": 0
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 6.5,
          "baseline": 5.29,
          "lower": 3.49,
          "upper": 9.51
        },
        {
          "date": "2026-12-09",
          "yhat": 6.75,
          "baseline": 5.29,
          "lower": 3.74,
          "upper": 9.76
        },
        {
          "date": "2026-12-10",
          "yhat": 7.75,
          "baseline": 5.29,
          "lower": 4.74,
          "upper": 10.76
        },
        {
          "date": "2026-12-11",
          "yhat": 6.5,
          "baseline": 5.29,
          "lower": 3.49,
          "upper": 9.51
        },
        {
          "date": "2026-12-12",
          "yhat": 0,
          "baseline": 5.29,
          "lower": 0,
          "upper": 3.01
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 3.01
        },
        {
          "date": "2026-12-14",
          "yhat": 8,
          "baseline": 5.29,
          "lower": 4.99,
          "upper": 11.01
        }
      ]
    },
    {
      "branch_id": "BR-ALM-02",
      "specialty": "neurology",
      "avg_daily_28d": 3.5,
      "last_7d_mean": 3.57,
      "residual_std": 1.222,
      "weekday_means": {
        "1": 4.5,
        "2": 3.5,
        "3": 3.75,
        "4": 4.5,
        "5": 5,
        "6": 3.25
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 3.5,
          "baseline": 3.57,
          "lower": 1.94,
          "upper": 5.06
        },
        {
          "date": "2026-12-09",
          "yhat": 3.75,
          "baseline": 3.57,
          "lower": 2.19,
          "upper": 5.31
        },
        {
          "date": "2026-12-10",
          "yhat": 4.5,
          "baseline": 3.57,
          "lower": 2.94,
          "upper": 6.06
        },
        {
          "date": "2026-12-11",
          "yhat": 5,
          "baseline": 3.57,
          "lower": 3.44,
          "upper": 6.56
        },
        {
          "date": "2026-12-12",
          "yhat": 3.25,
          "baseline": 3.57,
          "lower": 1.69,
          "upper": 4.81
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.56
        },
        {
          "date": "2026-12-14",
          "yhat": 4.5,
          "baseline": 3.57,
          "lower": 2.94,
          "upper": 6.06
        }
      ]
    },
    {
      "branch_id": "BR-ALM-02",
      "specialty": "pediatrics",
      "avg_daily_28d": 12.79,
      "last_7d_mean": 13.57,
      "residual_std": 2.199,
      "weekday_means": {
        "1": 17.5,
        "2": 14.25,
        "3": 16.5,
        "4": 13.5,
        "5": 15.75,
        "6": 12
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 14.25,
          "baseline": 13.57,
          "lower": 11.44,
          "upper": 17.06
        },
        {
          "date": "2026-12-09",
          "yhat": 16.5,
          "baseline": 13.57,
          "lower": 13.69,
          "upper": 19.31
        },
        {
          "date": "2026-12-10",
          "yhat": 13.5,
          "baseline": 13.57,
          "lower": 10.69,
          "upper": 16.31
        },
        {
          "date": "2026-12-11",
          "yhat": 15.75,
          "baseline": 13.57,
          "lower": 12.94,
          "upper": 18.56
        },
        {
          "date": "2026-12-12",
          "yhat": 12,
          "baseline": 13.57,
          "lower": 9.19,
          "upper": 14.81
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 2.81
        },
        {
          "date": "2026-12-14",
          "yhat": 17.5,
          "baseline": 13.57,
          "lower": 14.69,
          "upper": 20.31
        }
      ]
    },
    {
      "branch_id": "BR-ALM-02",
      "specialty": "therapy",
      "avg_daily_28d": 15.54,
      "last_7d_mean": 16.14,
      "residual_std": 1.538,
      "weekday_means": {
        "1": 20.25,
        "2": 20.5,
        "3": 19.75,
        "4": 21.5,
        "5": 21,
        "6": 5.75
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 20.5,
          "baseline": 16.14,
          "lower": 18.53,
          "upper": 22.47
        },
        {
          "date": "2026-12-09",
          "yhat": 19.75,
          "baseline": 16.14,
          "lower": 17.78,
          "upper": 21.72
        },
        {
          "date": "2026-12-10",
          "yhat": 21.5,
          "baseline": 16.14,
          "lower": 19.53,
          "upper": 23.47
        },
        {
          "date": "2026-12-11",
          "yhat": 21,
          "baseline": 16.14,
          "lower": 19.03,
          "upper": 22.97
        },
        {
          "date": "2026-12-12",
          "yhat": 5.75,
          "baseline": 16.14,
          "lower": 3.78,
          "upper": 7.72
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.97
        },
        {
          "date": "2026-12-14",
          "yhat": 20.25,
          "baseline": 16.14,
          "lower": 18.28,
          "upper": 22.22
        }
      ]
    },
    {
      "branch_id": "BR-AST-01",
      "specialty": "cardiology",
      "avg_daily_28d": 4.86,
      "last_7d_mean": 4.71,
      "residual_std": 0.864,
      "weekday_means": {
        "1": 6.75,
        "2": 6,
        "3": 5.25,
        "4": 5.75,
        "5": 5.75,
        "6": 4.5
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 6,
          "baseline": 4.71,
          "lower": 4.89,
          "upper": 7.11
        },
        {
          "date": "2026-12-09",
          "yhat": 5.25,
          "baseline": 4.71,
          "lower": 4.14,
          "upper": 6.36
        },
        {
          "date": "2026-12-10",
          "yhat": 5.75,
          "baseline": 4.71,
          "lower": 4.64,
          "upper": 6.86
        },
        {
          "date": "2026-12-11",
          "yhat": 5.75,
          "baseline": 4.71,
          "lower": 4.64,
          "upper": 6.86
        },
        {
          "date": "2026-12-12",
          "yhat": 4.5,
          "baseline": 4.71,
          "lower": 3.39,
          "upper": 5.61
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.11
        },
        {
          "date": "2026-12-14",
          "yhat": 6.75,
          "baseline": 4.71,
          "lower": 5.64,
          "upper": 7.86
        }
      ]
    },
    {
      "branch_id": "BR-AST-01",
      "specialty": "dermatology",
      "avg_daily_28d": 5.61,
      "last_7d_mean": 5.57,
      "residual_std": 1.224,
      "weekday_means": {
        "1": 7.75,
        "2": 6.5,
        "3": 7.5,
        "4": 6,
        "5": 6.75,
        "6": 4.75
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 6.5,
          "baseline": 5.57,
          "lower": 4.93,
          "upper": 8.07
        },
        {
          "date": "2026-12-09",
          "yhat": 7.5,
          "baseline": 5.57,
          "lower": 5.93,
          "upper": 9.07
        },
        {
          "date": "2026-12-10",
          "yhat": 6,
          "baseline": 5.57,
          "lower": 4.43,
          "upper": 7.57
        },
        {
          "date": "2026-12-11",
          "yhat": 6.75,
          "baseline": 5.57,
          "lower": 5.18,
          "upper": 8.32
        },
        {
          "date": "2026-12-12",
          "yhat": 4.75,
          "baseline": 5.57,
          "lower": 3.18,
          "upper": 6.32
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.57
        },
        {
          "date": "2026-12-14",
          "yhat": 7.75,
          "baseline": 5.57,
          "lower": 6.18,
          "upper": 9.32
        }
      ]
    },
    {
      "branch_id": "BR-AST-01",
      "specialty": "endocrinology",
      "avg_daily_28d": 4.36,
      "last_7d_mean": 4.71,
      "residual_std": 1.236,
      "weekday_means": {
        "1": 6,
        "2": 6.25,
        "3": 7.25,
        "4": 7,
        "5": 4,
        "6": 0
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 6.25,
          "baseline": 4.71,
          "lower": 4.67,
          "upper": 7.83
        },
        {
          "date": "2026-12-09",
          "yhat": 7.25,
          "baseline": 4.71,
          "lower": 5.67,
          "upper": 8.83
        },
        {
          "date": "2026-12-10",
          "yhat": 7,
          "baseline": 4.71,
          "lower": 5.42,
          "upper": 8.58
        },
        {
          "date": "2026-12-11",
          "yhat": 4,
          "baseline": 4.71,
          "lower": 2.42,
          "upper": 5.58
        },
        {
          "date": "2026-12-12",
          "yhat": 0,
          "baseline": 4.71,
          "lower": 0,
          "upper": 1.58
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.58
        },
        {
          "date": "2026-12-14",
          "yhat": 6,
          "baseline": 4.71,
          "lower": 4.42,
          "upper": 7.58
        }
      ]
    },
    {
      "branch_id": "BR-AST-01",
      "specialty": "neurology",
      "avg_daily_28d": 6.57,
      "last_7d_mean": 6.57,
      "residual_std": 0.968,
      "weekday_means": {
        "1": 8,
        "2": 7.75,
        "3": 8,
        "4": 8.25,
        "5": 7.75,
        "6": 6.25
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 7.75,
          "baseline": 6.57,
          "lower": 6.51,
          "upper": 8.99
        },
        {
          "date": "2026-12-09",
          "yhat": 8,
          "baseline": 6.57,
          "lower": 6.76,
          "upper": 9.24
        },
        {
          "date": "2026-12-10",
          "yhat": 8.25,
          "baseline": 6.57,
          "lower": 7.01,
          "upper": 9.49
        },
        {
          "date": "2026-12-11",
          "yhat": 7.75,
          "baseline": 6.57,
          "lower": 6.51,
          "upper": 8.99
        },
        {
          "date": "2026-12-12",
          "yhat": 6.25,
          "baseline": 6.57,
          "lower": 5.01,
          "upper": 7.49
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.24
        },
        {
          "date": "2026-12-14",
          "yhat": 8,
          "baseline": 6.57,
          "lower": 6.76,
          "upper": 9.24
        }
      ]
    },
    {
      "branch_id": "BR-AST-01",
      "specialty": "pediatrics",
      "avg_daily_28d": 8.04,
      "last_7d_mean": 7.86,
      "residual_std": 1.063,
      "weekday_means": {
        "1": 12.75,
        "2": 11.75,
        "3": 11.25,
        "4": 11.25,
        "5": 9.25,
        "6": 0
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 11.75,
          "baseline": 7.86,
          "lower": 10.39,
          "upper": 13.11
        },
        {
          "date": "2026-12-09",
          "yhat": 11.25,
          "baseline": 7.86,
          "lower": 9.89,
          "upper": 12.61
        },
        {
          "date": "2026-12-10",
          "yhat": 11.25,
          "baseline": 7.86,
          "lower": 9.89,
          "upper": 12.61
        },
        {
          "date": "2026-12-11",
          "yhat": 9.25,
          "baseline": 7.86,
          "lower": 7.89,
          "upper": 10.61
        },
        {
          "date": "2026-12-12",
          "yhat": 0,
          "baseline": 7.86,
          "lower": 0,
          "upper": 1.36
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.36
        },
        {
          "date": "2026-12-14",
          "yhat": 12.75,
          "baseline": 7.86,
          "lower": 11.39,
          "upper": 14.11
        }
      ]
    },
    {
      "branch_id": "BR-AST-01",
      "specialty": "therapy",
      "avg_daily_28d": 9.57,
      "last_7d_mean": 9.71,
      "residual_std": 1.254,
      "weekday_means": {
        "1": 14,
        "2": 13.75,
        "3": 12.75,
        "4": 13.5,
        "5": 13,
        "6": 0
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 13.75,
          "baseline": 9.71,
          "lower": 12.15,
          "upper": 15.35
        },
        {
          "date": "2026-12-09",
          "yhat": 12.75,
          "baseline": 9.71,
          "lower": 11.15,
          "upper": 14.35
        },
        {
          "date": "2026-12-10",
          "yhat": 13.5,
          "baseline": 9.71,
          "lower": 11.9,
          "upper": 15.1
        },
        {
          "date": "2026-12-11",
          "yhat": 13,
          "baseline": 9.71,
          "lower": 11.4,
          "upper": 14.6
        },
        {
          "date": "2026-12-12",
          "yhat": 0,
          "baseline": 9.71,
          "lower": 0,
          "upper": 1.6
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.6
        },
        {
          "date": "2026-12-14",
          "yhat": 14,
          "baseline": 9.71,
          "lower": 12.4,
          "upper": 15.6
        }
      ]
    },
    {
      "branch_id": "BR-SHY-01",
      "specialty": "cardiology",
      "avg_daily_28d": 4.61,
      "last_7d_mean": 4.86,
      "residual_std": 0.908,
      "weekday_means": {
        "1": 7,
        "2": 6,
        "3": 6.75,
        "4": 6,
        "5": 6.5,
        "6": 0
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 6,
          "baseline": 4.86,
          "lower": 4.84,
          "upper": 7.16
        },
        {
          "date": "2026-12-09",
          "yhat": 6.75,
          "baseline": 4.86,
          "lower": 5.59,
          "upper": 7.91
        },
        {
          "date": "2026-12-10",
          "yhat": 6,
          "baseline": 4.86,
          "lower": 4.84,
          "upper": 7.16
        },
        {
          "date": "2026-12-11",
          "yhat": 6.5,
          "baseline": 4.86,
          "lower": 5.34,
          "upper": 7.66
        },
        {
          "date": "2026-12-12",
          "yhat": 0,
          "baseline": 4.86,
          "lower": 0,
          "upper": 1.16
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.16
        },
        {
          "date": "2026-12-14",
          "yhat": 7,
          "baseline": 4.86,
          "lower": 5.84,
          "upper": 8.16
        }
      ]
    },
    {
      "branch_id": "BR-SHY-01",
      "specialty": "dermatology",
      "avg_daily_28d": 4.43,
      "last_7d_mean": 4.29,
      "residual_std": 1.215,
      "weekday_means": {
        "1": 6,
        "2": 6,
        "3": 4,
        "4": 6,
        "5": 6,
        "6": 3
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 6,
          "baseline": 4.29,
          "lower": 4.45,
          "upper": 7.55
        },
        {
          "date": "2026-12-09",
          "yhat": 4,
          "baseline": 4.29,
          "lower": 2.45,
          "upper": 5.55
        },
        {
          "date": "2026-12-10",
          "yhat": 6,
          "baseline": 4.29,
          "lower": 4.45,
          "upper": 7.55
        },
        {
          "date": "2026-12-11",
          "yhat": 6,
          "baseline": 4.29,
          "lower": 4.45,
          "upper": 7.55
        },
        {
          "date": "2026-12-12",
          "yhat": 3,
          "baseline": 4.29,
          "lower": 1.45,
          "upper": 4.55
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 1.55
        },
        {
          "date": "2026-12-14",
          "yhat": 6,
          "baseline": 4.29,
          "lower": 4.45,
          "upper": 7.55
        }
      ]
    },
    {
      "branch_id": "BR-SHY-01",
      "specialty": "pediatrics",
      "avg_daily_28d": 11.79,
      "last_7d_mean": 11.86,
      "residual_std": 2.091,
      "weekday_means": {
        "1": 16.75,
        "2": 12,
        "3": 15.75,
        "4": 15.25,
        "5": 12.5,
        "6": 10.25
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 12,
          "baseline": 11.86,
          "lower": 9.32,
          "upper": 14.68
        },
        {
          "date": "2026-12-09",
          "yhat": 15.75,
          "baseline": 11.86,
          "lower": 13.07,
          "upper": 18.43
        },
        {
          "date": "2026-12-10",
          "yhat": 15.25,
          "baseline": 11.86,
          "lower": 12.57,
          "upper": 17.93
        },
        {
          "date": "2026-12-11",
          "yhat": 12.5,
          "baseline": 11.86,
          "lower": 9.82,
          "upper": 15.18
        },
        {
          "date": "2026-12-12",
          "yhat": 10.25,
          "baseline": 11.86,
          "lower": 7.57,
          "upper": 12.93
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 2.68
        },
        {
          "date": "2026-12-14",
          "yhat": 16.75,
          "baseline": 11.86,
          "lower": 14.07,
          "upper": 19.43
        }
      ]
    },
    {
      "branch_id": "BR-SHY-01",
      "specialty": "therapy",
      "avg_daily_28d": 14.71,
      "last_7d_mean": 16.14,
      "residual_std": 2.17,
      "weekday_means": {
        "1": 18,
        "2": 19.5,
        "3": 20.5,
        "4": 19.75,
        "5": 19.75,
        "6": 5.5
      },
      "forecast": [
        {
          "date": "2026-12-08",
          "yhat": 19.5,
          "baseline": 16.14,
          "lower": 16.72,
          "upper": 22.28
        },
        {
          "date": "2026-12-09",
          "yhat": 20.5,
          "baseline": 16.14,
          "lower": 17.72,
          "upper": 23.28
        },
        {
          "date": "2026-12-10",
          "yhat": 19.75,
          "baseline": 16.14,
          "lower": 16.97,
          "upper": 22.53
        },
        {
          "date": "2026-12-11",
          "yhat": 19.75,
          "baseline": 16.14,
          "lower": 16.97,
          "upper": 22.53
        },
        {
          "date": "2026-12-12",
          "yhat": 5.5,
          "baseline": 16.14,
          "lower": 2.72,
          "upper": 8.28
        },
        {
          "date": "2026-12-13",
          "yhat": 0,
          "baseline": 0,
          "lower": 0,
          "upper": 2.78
        },
        {
          "date": "2026-12-14",
          "yhat": 18,
          "baseline": 16.14,
          "lower": 15.22,
          "upper": 20.78
        }
      ]
    }
  ],
  "network": {
    "dates": [
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
      "2026-12-14"
    ],
    "yhat_totals": [
      214.75,
      220,
      222.5,
      207.5,
      78.5,
      0,
      222.75
    ],
    "baseline_totals": [
      169.29,
      169.29,
      169.29,
      169.29,
      169.29,
      0,
      169.29
    ]
  },
  "reproduce": {
    "command": "python -m medflow_ml.train_demand",
    "seed": 42
  },
  "limitations": [
    "Горизонт ограничен 7 днями: на более длинных горизонтах ошибка растёт.",
    "Праздники и кампании не моделируются.",
    "Воскресенье — нерабочий день сети, прогноз фиксирован 0."
  ]
};
export const ARTIFACTS_GENERATED_AT = "2026-12-08T09:00:38.779Z";
