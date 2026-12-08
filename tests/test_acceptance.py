"""Приёмочные тесты MEDFLOW INTELLIGENCE (AT-01 … AT-18).

Каждый тест соответствует пункту приёмочного сценария из ТЗ. Тесты работают через публичный
HTTP API — то есть проверяют ровно то, что видит жюри, а не внутренние функции.

Запуск::

    # 1) поднять приложение (в отдельном терминале)
    cd apps/web && npm run dev

    # 2) прогнать тесты
    .venv/bin/python -m pytest tests/test_acceptance.py -v

Переменные окружения:
    BASE_URL   — по умолчанию http://localhost:3000
    SKIP_SEED  — "1", чтобы не перегенерировать данные (AT-01 пропускается)
"""

from __future__ import annotations

import os
import time
from typing import Any

import pytest
import requests

BASE_URL = os.environ.get("BASE_URL", "http://localhost:3000").rstrip("/")
API = f"{BASE_URL}/api/v1"
TIMEOUT = 120

ROLE_HEADER = "x-medflow-role"
COORDINATOR = {"x-medflow-role": "coordinator"}
TECH_ADMIN = {"x-medflow-role": "tech_admin"}


# --------------------------------------------------------------------------- helpers ---
def get(path: str, *, params: dict[str, Any] | None = None, headers: dict[str, str] | None = None):
    response = requests.get(f"{API}{path}", params=params, headers=headers or {}, timeout=TIMEOUT)
    return response


def post(path: str, *, json: Any = None, headers: dict[str, str] | None = None):
    response = requests.post(f"{API}{path}", json=json, headers=headers or {}, timeout=TIMEOUT)
    return response


def payload(response: requests.Response) -> Any:
    body = response.json()
    assert "data" in body, f"нет конверта data: {body}"
    return body["data"]


def api_get(path: str, **kwargs) -> Any:
    response = get(path, **kwargs)
    assert response.status_code == 200, f"{path} → {response.status_code}: {response.text[:300]}"
    return payload(response)


@pytest.fixture(scope="session", autouse=True)
def wait_for_service():
    deadline = time.time() + 90
    while time.time() < deadline:
        try:
            response = requests.get(f"{API}/health", timeout=5)
            if response.status_code == 200:
                return
        except requests.RequestException:
            pass
        time.sleep(1)
    pytest.exit(f"Сервис недоступен по адресу {BASE_URL} — запустите `npm run dev`", returncode=1)


@pytest.fixture()
def ml_enabled():
    """Всегда возвращает ML в исходное состояние, даже если тест упал."""
    yield
    post("/admin/ml", json={"enabled": True}, headers=TECH_ADMIN)


def free_slots_count() -> int:
    return int(api_get("/capacity")["summary"]["free_slots"])


def appointments_total() -> int:
    return int(api_get("/appointments", params={"pageSize": 1})["pagination"]["total"])


# ----------------------------------------------------------------------------- tests ---
def test_at01_seed_is_idempotent():
    """AT-01: сид идемпотентен и детерминирован (seed=42)."""
    if os.environ.get("SKIP_SEED") == "1":
        pytest.skip("SKIP_SEED=1")

    # Перегенерация данных — право технического администратора (см. RBAC).
    first = post("/admin/seed", json={"force": True}, headers=TECH_ADMIN)
    assert first.status_code == 200, first.text[:300]
    first_data = payload(first)

    second = post("/admin/seed", json={"force": True}, headers=TECH_ADMIN)
    assert second.status_code == 200, second.text[:300]
    second_data = payload(second)

    assert first_data["rows"] == second_data["rows"], "повторный сид изменил количество строк"
    # Роль без права admin.seed не должна перегенерировать данные.
    forbidden = post("/admin/seed", json={"force": True}, headers=COORDINATOR)
    assert forbidden.status_code == 403, "RBAC не защищает перегенерацию данных"
    assert second_data["dataset_version"].endswith("seed42")
    assert second_data["rows"]["appointments"] > 5_000
    assert second_data["rows"]["branches"] >= 3


def test_at02_branch_filter_recalculates_kpis():
    """AT-02: фильтр филиала пересчитывает все KPI, значения не захардкожены."""
    network = api_get("/dashboard/summary")
    branch_id = network["branches"][0]["grp"]
    scoped = api_get("/dashboard/summary", params={"branch": branch_id})

    assert scoped["filters"]["branch"] == branch_id

    def kpi(block, key):
        return next(item for item in block["kpis"] if item["key"] == key)

    network_total = kpi(network, "appointments")["value"]
    scoped_total = kpi(scoped, "appointments")["value"]
    assert scoped_total < network_total, "KPI не изменился после фильтра филиала"

    # Каждый KPI обязан нести числитель/знаменатель/период — иначе его нельзя проверить.
    for item in scoped["kpis"]:
        assert "numerator" in item and "denominator" in item and item["period_from"]

    branch_sum = sum(row["total"] for row in network["branches"])
    assert abs(branch_sum - network_total) <= max(5, network_total * 0.01), "сумма по филиалам ≠ сети"


def test_at03_no_show_payload_is_complete():
    """AT-03: прогноз неявки отдаёт вероятность, категорию, ≥2 фактора и версию модели."""
    listing = api_get("/appointments", params={"scope": "upcoming", "pageSize": 5})
    assert listing["items"], "нет будущих записей"
    appointment = listing["items"][0]

    risk = api_get(f"/appointments/{appointment['appointment_id']}/risk")
    assert risk["available"] is True
    assert 0.0 <= risk["probability"] <= 1.0
    assert risk["level"] in {"low", "medium", "high"}
    assert len(risk["factors"]) >= 2
    assert risk["model_version"]
    assert risk["trained_at"]
    assert risk["inference_ms"] >= 0
    for factor in risk["factors"]:
        assert factor["label"] and factor["detail"]
        assert factor["direction"] in {"increase", "decrease"}

    # Завершённый визит прогнозировать нельзя (иначе это утечка исхода).
    history = api_get("/appointments", params={"scope": "history", "pageSize": 1})["items"]
    if history:
        response = get(f"/appointments/{history[0]['appointment_id']}/risk")
        assert response.status_code == 422


def test_at04_no_leakage_in_features():
    """AT-04: матрица признаков не содержит пост-фактум полей, сплит строго временной."""
    metrics = api_get("/model/metrics")
    noshow = metrics["noshow"]

    guard = noshow["leakage_guard"]
    assert guard["status"] == "pass"
    forbidden = set(guard["forbidden_columns"])
    feature_sources = {feature["source"] for feature in noshow["features"]}
    assert not (forbidden & feature_sources), f"утечка: {forbidden & feature_sources}"

    present = set(guard["present_in_matrix"])
    assert not (present & {"status", "outcome_recorded_at", "appointment_id", "patient_ref"})

    split = noshow["split"]
    assert split["strategy"].startswith("strict chronological")
    assert split["train"]["to"] < split["validation"]["from"] <= split["validation"]["to"] < split["test"]["from"]

    assert noshow["dataset"]["seed"] == 42
    assert noshow["threshold_selection"]["rule"] == "max F1 on validation set"


def test_at05_forecast_horizon_and_baseline():
    """AT-05: 7 календарных дней, честный baseline, WAPE/MAE на бэктесте."""
    forecast = api_get("/forecasts/demand")
    points = forecast["forecast"]

    assert len(points) == 7
    dates = [point["date"] for point in points]
    assert len(set(dates)) == 7

    assert forecast["metrics"]["selected"]["wape"] > 0
    assert forecast["metrics"]["baseline"]["wape"] > 0
    assert forecast["metrics"]["selected"]["wape"] < forecast["metrics"]["baseline"]["wape"]
    assert forecast["meta"]["beats_baseline"] is True

    assert forecast["history"], "нет фактической истории рядом с прогнозом"
    assert max(point["date"] for point in forecast["history"]) < min(dates)

    for point in points:
        assert point["lower"] <= point["yhat"] <= point["upper"]

    # Разрез по специальностям доступен отдельно (требование «филиал + специальность»).
    by_specialty = api_get("/forecasts/demand", params={"group": "specialty"})
    assert by_specialty["breakdown_group"] == "specialty"
    assert len(by_specialty["breakdown"]) >= 5


def test_at06_slot_eligibility_constraints():
    """AT-06: все предложения проходят 6 жёстких ограничений + проверки конфликтов."""
    generated = post("/recommendations/generate", json={"limit": 3}, headers=COORDINATOR)
    assert generated.status_code in (200, 201), generated.text[:300]
    items = payload(generated)["items"]
    if not items:
        pytest.skip("нет пар «заявка ↔ слот» при текущих данных")

    required = {
        "specialty_match",
        "branch_match",
        "in_future",
        "duration_fits",
        "within_shift",
        "no_doctor_conflict",
        "no_room_conflict",
        "no_patient_conflict",
        "status_free",
    }
    for item in items:
        checks = {check["code"]: check["passed"] for check in item["constraints_checked"]}
        assert required <= set(checks), f"нет проверки: {required - set(checks)}"
        assert all(checks[code] for code in required), f"не пройдены ограничения: {item['id']} {checks}"
        assert item["slot"]["specialty"] == item["candidate"]["specialty"] if "specialty" in item["candidate"] else True
        assert item["expected_effect"]["delta_pp"] > 0


def test_at07_no_conflicts_after_approval():
    """AT-07: подтверждение не создаёт пересечений у врача/кабинета/пациента."""
    pending = api_get("/recommendations", params={"status": "pending"})["items"]
    if not pending:
        post("/recommendations/generate", json={"limit": 3}, headers=COORDINATOR)
        pending = api_get("/recommendations", params={"status": "pending"})["items"]
    assert pending, "нет рекомендаций для проверки"
    target = pending[0]

    decided = post(
        f"/recommendations/{target['id']}/decision",
        json={"action": "accept", "reason_code": "confirmed_by_phone", "reason": "приёмочный тест"},
        headers=COORDINATOR,
    )
    assert decided.status_code == 200, decided.text[:300]
    created_id = payload(decided)["appointment_id"]

    created = api_get(f"/appointments/{created_id}")
    appointment = created["appointment"]

    same_day = api_get(
        "/appointments",
        params={
            "scope": "upcoming",
            "from": appointment["scheduled_start_at"][:10],
            "to": appointment["scheduled_start_at"][:10],
            "pageSize": 200,
        },
    )["items"]

    start, end = appointment["scheduled_start_at"], appointment["scheduled_end_at"]
    for other in same_day:
        if other["appointment_id"] == created_id or other["status"] == "cancelled":
            continue
        overlap = other["scheduled_start_at"] < end and start < other["scheduled_end_at"]
        if not overlap:
            continue
        assert other["doctor_id"] != appointment["doctor_id"], "конфликт врача"
        assert other["room_id"] != appointment["room_id"], "конфликт кабинета"
        assert other["patient_ref"] != appointment["patient_ref"], "двойная запись пациента"

    quality = api_get("/data-quality")
    assert quality["summary"]["failed"] == 0


def test_at08_no_mutation_before_approval():
    """AT-08: генерация рекомендаций ничего не меняет в расписании."""
    before_total = appointments_total()
    before_slots = free_slots_count()
    before_recommendations = api_get("/recommendations", params={"status": "all"})["counts"]

    post("/recommendations/generate", json={"limit": 4}, headers=COORDINATOR)

    assert appointments_total() == before_total, "генерация создала записи"
    assert free_slots_count() == before_slots, "генерация изменила занятость слотов"

    after = api_get("/recommendations", params={"status": "all"})["counts"]
    assert after["accepted"] == before_recommendations["accepted"]
    assert after["pending"] >= 0


def test_at09_audit_trail_is_written():
    """AT-09: каждое решение попадает в неизменяемый журнал аудита."""
    pending = api_get("/recommendations", params={"status": "pending"})["items"]
    if not pending:
        post("/recommendations/generate", json={"limit": 2}, headers=COORDINATOR)
        pending = api_get("/recommendations", params={"status": "pending"})["items"]
    if not pending:
        pytest.skip("нет рекомендаций для отклонения")
    target = pending[-1]

    response = post(
        f"/recommendations/{target['id']}/decision",
        json={"action": "reject", "reason_code": "unreachable", "reason": "приёмочный тест: не дозвонились"},
        headers=COORDINATOR,
    )
    assert response.status_code == 200, response.text[:300]
    audit_id = payload(response)["audit_event_id"]

    audit = api_get("/audit", params={"limit": 100})
    event = next((item for item in audit["items"] if item["id"] == audit_id), None)
    assert event is not None, "событие аудита не найдено"
    assert event["action"] == "reject"
    assert event["actor_role"] == "coordinator"
    assert event["entity_id"] == target["id"]
    assert event["reason_code"] == "unreachable"
    assert event["created_at"]

    # Повторное решение невозможно: состояние уже зафиксировано.
    again = post(
        f"/recommendations/{target['id']}/decision",
        json={"action": "accept", "reason_code": "confirmed_by_phone"},
        headers=COORDINATOR,
    )
    assert again.status_code == 409


def test_at10_ml_failure_fallback(ml_enabled):
    """AT-10: при отключённом ML интерфейс деградирует, а не выдумывает числа."""
    disabled = post("/admin/ml", json={"enabled": False}, headers=TECH_ADMIN)
    assert disabled.status_code == 200

    listing = api_get("/appointments", params={"scope": "upcoming", "pageSize": 1})
    if listing["items"]:
        risk = api_get(f"/appointments/{listing['items'][0]['appointment_id']}/risk")
        assert risk["available"] is False
        assert risk["probability"] is None
        assert risk["reason"] in {"ml_disabled", "artifact_missing", "inference_failed"}

    dashboard = api_get("/dashboard/summary")
    assert dashboard["risk_overview"]["model_available"] is False

    enabled = post("/admin/ml", json={"enabled": True}, headers=TECH_ADMIN)
    assert enabled.status_code == 200
    listing = api_get("/appointments", params={"scope": "upcoming", "pageSize": 1})
    if listing["items"]:
        risk = api_get(f"/appointments/{listing['items'][0]['appointment_id']}/risk")
        assert risk["available"] is True


def test_at11_ui_is_responsive_and_accessible():
    """AT-11: адаптивная вёрстка, состояния и текстовая подача статусов (не только цвет)."""
    home = requests.get(BASE_URL, timeout=TIMEOUT)
    assert home.status_code == 200
    html = home.text
    assert 'name="viewport"' in html
    assert "width=device-width" in html

    # В разметке присутствуют адаптивные классы и русская локаль.
    assert 'lang="ru"' in html
    assert any(token in html for token in ("md:", "lg:", "xl:"))

    # Экраны доступны и отдают 200 (6–7 обязательных экранов + API-контракт).
    for path in [
        "/",
        "/appointments",
        "/forecast",
        "/capacity",
        "/recommendations",
        "/outreach",
        "/audit",
        "/model",
        "/simulator",
        "/report",
    ]:
        response = requests.get(f"{BASE_URL}{path}", timeout=TIMEOUT)
        assert response.status_code == 200, f"{path} → {response.status_code}"


def test_at12_fresh_clone_setup_is_documented():
    """AT-12: репозиторий самодостаточен для запуска с нуля."""
    repo = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    required = [
        "README.md",
        ".env.example",
        ".gitignore",
        "docker-compose.yml",
        "docs/architecture.md",
        "docs/api-contract.md",
        "docs/ml-methodology.md",
        "docs/data-dictionary.md",
        "docs/demo-script.md",
        "database/migrations/001_init.sql",
        "apps/web/package.json",
        "apps/web/package-lock.json",
        "services/ml/artifacts/noshow_model.json",
        "services/ml/artifacts/demand_forecast.json",
        "tests/test_acceptance.py",
    ]
    missing = [path for path in required if not os.path.exists(os.path.join(repo, path))]
    assert not missing, f"не хватает файлов для чистого клонирования: {missing}"

    readme = open(os.path.join(repo, "README.md"), encoding="utf-8").read()
    for command in ("npm install", "npm run dev", "npm run seed"):
        assert command in readme, f"в README нет команды `{command}`"

    health = api_get("/health")
    assert health["dataset"]["seed"] == 42
    assert health["dataset"]["demo_now"].startswith("2026-12-07")


def test_at13_scenario_simulator_is_read_only():
    """AT-13: симулятор сценариев — только расчёт: данные не меняются, ввод валидируется."""
    before = api_get("/appointments", params={"page": 1, "pageSize": 1})["pagination"]["total"]

    base = api_get("/simulate", params={}) if False else None  # POST ниже: GET не поддерживается
    response = post("/simulate", json={})
    assert response.status_code == 200, response.text[:300]
    baseline = payload(response)
    assert len(baseline["days"]) == 7, "горизонт симулятора должен быть 7 дней"
    assert baseline["baseline"]["expected_attended"] + baseline["baseline"]["expected_no_show"] > 0
    assert baseline["meta"]["model_version"], "симулятор обязан указывать версию модели"

    scenario = payload(post("/simulate", json={"reminders_pct": 60, "target": "high_risk"}))
    assert scenario["delta"]["attended_visits"] >= 0
    assert scenario["delta"]["saved_minutes"] >= 0
    assert scenario["population"]["covered"] <= scenario["population"]["target_size"]
    assert scenario["delta"]["attended_pct"] >= 0

    after = api_get("/appointments", params={"page": 1, "pageSize": 1})["pagination"]["total"]
    assert after == before, "симулятор изменил данные"

    invalid = post("/simulate", json={"reminders_pct": 900})
    assert invalid.status_code == 400
    assert invalid.json()["error"]["code"] == "validation_error"


def test_at14_search_and_weekly_report_are_consistent():
    """AT-14: единый поиск находит записи, а отчёт недели согласован с дашбордом."""
    listing = api_get("/appointments", params={"scope": "upcoming", "pageSize": 1})["items"]
    if not listing:
        pytest.skip("нет записей для поиска")
    appointment_id = listing[0]["appointment_id"]

    found = api_get("/search", params={"q": appointment_id})
    assert found["total"] >= 1, "поиск не нашёл запись по номеру"
    assert all(item["href"].startswith("/") for group in found["groups"] for item in group["items"])

    quick = api_get("/search", params={"q": ""})
    assert quick["total"] >= 8, "пустой запрос должен давать быстрый переход"

    dashboard = api_get("/dashboard/summary")
    report = api_get("/report/weekly")
    appointments_kpi = next((kpi for kpi in dashboard["kpis"] if kpi["key"] == "appointments"), None)
    assert appointments_kpi is not None
    assert report["week"]["appointments"] == appointments_kpi["numerator"], "отчёт и дашборд расходятся"
    assert len(report["headline"]) == 4
    assert report["actions"], "отчёт обязан содержать действия на следующую неделю"
    assert report["model"]["version"], "отчёт обязан содержать паспорт модели"


def test_at15_shift_plan_matches_forecast():
    """AT-15: план смен согласован с прогнозом спроса и честно показывает дефицит."""
    plan = api_get("/plan/capacity")
    assert len(plan["days"]) == 7, "горизонт плана должен быть 7 дней"
    forecast = api_get("/forecasts/demand")

    planned_visits = sum(day["visits"] for day in plan["days"])
    assert abs(planned_visits - round(forecast["totals"]["forecast"])) <= 10, "план и прогноз расходятся"

    for day in plan["days"]:
        assert day["slot_gap"] >= 0
        assert day["status"] in {"ok", "tight", "deficit"}
        if day["status"] == "deficit":
            assert day["slot_gap"] > 0 or day["gap_minutes"] > 0
    assert plan["summary"]["slots_needed"] == sum(day["slot_gap"] for day in plan["days"])
    assert plan["meta"]["avg_duration_minutes"] > 0
    assert plan["assumptions"] and plan["limitations"]

    invalid = get("/plan/capacity", params={"days": 14})
    assert invalid.status_code == 400
    assert invalid.json()["error"]["code"] == "validation_error"


def test_at16_simulator_interval_is_honest():
    """AT-16: симулятор отдаёт коридор P10–P90, а без напоминаний прирост строго нулевой."""
    scenario = payload(post("/simulate", json={"reminders_pct": 60}))
    interval = scenario["delta"]["interval"]
    assert interval is not None
    assert interval["p10"] <= interval["p50"] <= interval["p90"]
    assert interval["p10"] >= 0
    assert interval["p90"] <= scenario["population"]["future_appointments"]
    assert abs(interval["mean"] - scenario["delta"]["attended_visits"]) <= 3, "коридор расходится с оценкой"

    baseline = payload(post("/simulate", json={}))
    assert baseline["delta"]["interval"]["p90"] == 0, "без напоминаний прирост обязан быть нулевым"
    assert baseline["delta"]["saved_minutes"] == 0


def test_at17_security_headers_and_request_ids():
    """AT-17: каждый ответ помечен request-id и защитными заголовками."""
    first = requests.get(BASE_URL, timeout=TIMEOUT)
    second = requests.get(f"{BASE_URL}/appointments", timeout=TIMEOUT)
    assert first.status_code == 200 and second.status_code == 200

    for response in (first, second):
        assert response.headers.get("x-request-id"), "нет x-request-id"
        assert response.headers.get("x-content-type-options") == "nosniff"
        assert response.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
        assert "camera=()" in (response.headers.get("permissions-policy") or "")

    assert first.headers["x-request-id"] != second.headers["x-request-id"], "request-id повторяется"

    # Свой идентификатор клиента уважается (трассировка через прокси).
    custom = requests.get(f"{BASE_URL}/api/v1/health", headers={"x-request-id": "trace-at-17"}, timeout=TIMEOUT)
    assert custom.status_code == 200
    assert custom.headers.get("x-request-id") == "trace-at-17"

    # Мутации отдают заголовки лимита, чтение — нет.
    write = post("/simulate", json={})
    assert write.status_code == 200
    assert write.headers.get("x-ratelimit-remaining") is not None
    assert write.headers.get("x-ratelimit-limit") == "30"
    read = get("/health")
    assert read.headers.get("x-ratelimit-remaining") is None


def test_at18_service_passport_is_consistent():
    """AT-18: «паспорт сервиса» не расходится с реальным OpenAPI и составом ролей."""
    meta = api_get("/meta")
    service = meta["service"]

    spec = api_get("/openapi.json")
    assert service["documented_paths"] == len(spec["paths"]), "meta и OpenAPI расходятся по числу маршрутов"
    assert service["documented_paths"] >= 25

    assert {role["code"] for role in meta["roles"]} == {"ops_director", "branch_manager", "coordinator", "tech_admin"}
    assert service["languages"] == ["ru", "kz"]
    assert "/simulate" in service["read_only_routes"]
    assert service["rate_limit"]["requests"] > 0
    assert service["rate_limit"]["window_seconds"] > 0
    assert "/docs" in service["docs"]
    assert meta["platform"]["dataset_version"]
