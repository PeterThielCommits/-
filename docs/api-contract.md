# API-контракт `/api/v1`

Машиночитаемая версия: **`GET /api/v1/openapi.json`** (OpenAPI 3.1, 25 путей).
Живая документация с кнопкой «Выполнить»: **`/docs`** в приложении.
Обе страницы строятся из одного источника — `src/lib/openapi.ts`, поэтому контракт не дрейфует.

---

## 1. Общие правила

### 1.1 Базовый URL

```
http://localhost:3000/api/v1
```

### 1.2 Конверт успешного ответа

```json
{
  "data": { "...": "полезная нагрузка" },
  "meta": {
    "api_version": "v1",
    "generated_at": "2026-12-07T06:05:12.345Z",
    "demo_now": "2026-12-07T11:00:00+05:00",
    "dataset_version": "synthetic-2026.12.07-v1-seed42",
    "ml_enabled": true
  }
}
```

`meta.demo_now` — «сейчас» с точки зрения платформы (замороженные демо-часы). Все расчёты
используют именно его, поэтому ответы воспроизводимы.

### 1.3 Конверт ошибки

```json
{
  "error": {
    "code": "validation_error",
    "message": "Некорректный параметр «page»: Number must be greater than or equal to 1",
    "details": { "fieldErrors": { "page": ["..."] } }
  }
}
```

| HTTP | `code` | Когда |
|---|---|---|
| 400 | `validation_error` | параметр вне диапазона, неизвестное значение enum |
| 403 | `forbidden` | роль не имеет права на действие |
| 404 | `not_found` | объект не найден |
| 409 | `already_decided`, `slot_unavailable`, `task_not_open` | конфликт состояния |
| 422 | `invalid_body`, `not_predictable`, `reason_required` | тело не прошло валидацию / исход уже известен |
| 500 | `internal_error` | непойманная ошибка (детали — в логах сервера) |
| 503 | `database_not_ready` | БД инициализируется / недоступна |

Для ML-деградации **ошибки нет**: `GET /appointments/{id}/risk` возвращает `200` с
`available: false` и `reason`, чтобы интерфейс показал состояние «Прогноз недоступен» вместо
технической ошибки.

### 1.4 Демо-RBAC

Заголовок `x-medflow-role`:

| Роль | Права |
|---|---|
| `ops_director` | `view.network`, `view.branch`, `view.recommendations`, `decide.recommendation`, `outreach.create` |
| `branch_manager` | `view.branch`, `view.recommendations`, `decide.recommendation`, `outreach.create` |
| `coordinator` (по умолчанию) | `view.branch`, `view.recommendations`, `decide.recommendation`, `outreach.create` |
| `tech_admin` | `view.network`, `view.branch`, `view.recommendations`, `admin.seed`, `admin.reset` |

`tech_admin` **не может** подтверждать рекомендации — это проверяется в демо (403).

### 1.5 Фильтры

Общие параметры для всех аналитических эндпоинтов:

| Параметр | Тип | Значение |
|---|---|---|
| `branch` | string | `BR-ALM-01`, `BR-ALM-02`, `BR-AST-01`, `BR-SHY-01` |
| `specialty` | string | `therapy`, `cardiology`, `pediatrics`, `dermatology`, `neurology`, `endocrinology` |
| `from` | date | начало периода, `YYYY-MM-DD` |
| `to` | date | конец периода включительно |

Некорректные значения не игнорируются молча: `parseFilters` добавляет предупреждение в
`data.warnings`, а невалидные enum в `/appointments` дают `400`.

### 1.6 Производительность

| Эндпоинт | Цель | Факт (2 vCPU, dev) |
|---|---|---|
| `/dashboard/summary` | ≤ 3 с | 0.13–0.58 с |
| прочие GET | P95 ≤ 1 с | 0.02–0.5 с |
| `/forecasts/demand`, `/recommendations/generate` | ≤ 10 с | ≤ 0.45 с |
| `/data-quality` | — | ~1.0 с |

---

## 2. Эндпоинты

### 2.1 `GET /health`

```json
{ "data": {
  "status": "ok",
  "database": { "ok": true, "dialect": "pglite", "rows": { "appointments": 17307, "...": 0 } },
  "ml": { "enabled": true, "noshow_artifact": true, "demand_artifact": true },
  "dataset": { "version": "synthetic-2026.12.07-v1-seed42", "seed": 42, "demo_now": "2026-12-07T11:00:00+05:00" }
}}
```

`status` = `ok` | `degraded` (БД жива, но ML/артефакт недоступен).

### 2.2 `GET /meta`

Справочники: платформа, дефолтные фильтры, пороги риска, филиалы, специальности, роли, причины
решений. Используется UI для подписей — ничего не хардкодится в компонентах.

### 2.3 `GET /dashboard/summary?branch=&specialty=&from=&to=`

```json
{ "data": {
  "kpis": [{ "key": "appointments", "label": "Записи", "value": 17307, "numerator": 17307,
             "denominator": null, "unit": "count", "display": "17 307", "status": "neutral",
             "trend": { "previous": 16881, "delta": 426, "direction": "up" },
             "formula": "count(*) по appointments за период", "period_from": "2026-11-08",
             "period_to": "2026-12-07", "hint": "..." }],
  "daily": [{ "date": "2026-11-08", "booked": 210, "attended": 165, "no_show": 41 }],
  "branches": [{ "grp": "BR-ALM-01", "total": 5012, "no_show": 1010, "utilization": 0.64,
                 "booked_minutes": 60120, "available_minutes": 93900 }],
  "specialties": [{ "grp": "therapy", "utilization": 0.71, "no_show_rate": 0.18 }],
  "risk_overview": { "model_available": true, "high": 62, "medium": 180, "low": 812,
                     "high_risk_minutes": 1240, "potential_recoverable_minutes": 310,
                     "unconfirmed_share": 0.41, "scanned": 1054 },
  "brief": [{ "id": "risk", "priority": "high", "headline": "62 записи с высоким риском неявки",
              "detail": "...", "metric": "−1 240 мин", "href": "/appointments?risk=high" }],
  "alerts": [{ "id": "overload", "severity": "critical", "title": "Алматы-Центр перегружен",
               "description": "...", "href": "/capacity", "action_label": "Открыть мощности" }],
  "warnings": []
}}
```

**Проверка KPI жюри:** `numerator / denominator` и `formula` объясняют число без чтения кода.

### 2.4 `GET /appointments`

| Параметр | Значения | По умолчанию |
|---|---|---|
| `page`, `pageSize` | 1…10000, 1…200 | 1, 25 |
| `scope` | `upcoming` \| `history` \| `all` | `all` |
| `risk` | `low` \| `medium` \| `high` \| `all` | `all` |
| `status` | `scheduled` \| `attended` \| `no_show` \| `cancelled` \| `all` | `all` |
| `sort` | `start_asc` \| `start_desc` \| `risk_desc` \| `risk_asc` | `start_asc` |
| `q` | поиск по `appointment_id` / `patient_ref` (≤ 64) | — |

```json
{ "data": {
  "items": [{
    "appointment_id": "APT-014015", "patient_ref": "PAT-00489",
    "branch_name": "MedLine Алматы-Центр", "specialty_name": "Терапия",
    "doctor_name": "Врач 02 · Терапия", "room_id": "RM-ALM1-02",
    "scheduled_start_at": "2026-12-08T04:00:00.000Z", "duration_minutes": 20,
    "status": "scheduled", "status_label": "Запланирована", "lead_time_days": 9,
    "risk": { "probability": 0.88, "level": "high", "threshold": 0.18,
              "factors": [{ "label": "История визитов пациента", "detail": "...", "contribution": 0.57, "direction": "increase" }],
              "model_version": "noshow-lr-v1.0.0" }
  }],
  "pagination": { "page": 1, "page_size": 25, "total": 1185, "pages": 48 },
  "summary": { "total": 1185, "scheduled": 1185, "attended": 0, "no_show": 0, "cancelled": 0, "high_risk": 62 },
  "ml_available": true, "warnings": []
}}
```

### 2.5 `GET /appointments/{id}`

`{ appointment, risk, patient_history: {attended,no_shows,cancellations,last_visit}, day_load }`.

### 2.6 `GET /appointments/{id}/risk`

```json
{ "data": {
  "appointment_id": "APT-014015", "available": true,
  "probability": 0.885, "logit": 2.04, "level": "high", "level_label": "Высокий риск",
  "threshold": 0.18, "base_rate": 0.2017,
  "model_version": "noshow-lr-v1.0.0", "trained_at": "2026-12-07T16:11:39+00:00",
  "computed_at": "2026-12-07T06:10:00.000Z", "inference_ms": 0.42,
  "contributions": [{ "name": "num:confirmed", "group": "confirmation", "value": 0, "contribution": 0, "direction": "neutral" }],
  "factors": [{ "group": "history", "label": "История визитов пациента",
                "detail": "Неявок: 3, отмен: 1, историческая посещаемость 25%",
                "contribution": 0.57, "direction": "increase" }],
  "action_simulation": { "label": "Напоминание + подтверждение", "probability": 0.74, "delta_pp": -14.5, "description": "..." },
  "disclaimer": "Прогноз носит вероятностный характер …"
}}
```

* `probability ∈ [0,1]` всегда; сумма `contributions + intercept` = `logit` (точное объяснение).
* `factors` — **не меньше двух**, человеческим языком, с направлением влияния.
* Не будущие записи → `422 not_predictable` (исход известен, прогнозировать нельзя).
* ML выключен → `200 {available:false, probability:null, reason:"ml_disabled"}`.

### 2.7 `GET /forecasts/demand?branch=&specialty=&group=branch|specialty`

```json
{ "data": {
  "meta": { "model_version": "demand-v1.0.0", "method": "seasonal_naive_weekday",
            "method_label": "Сезонный наивный (среднее по дню недели за 4 недели)",
            "horizon_days": 7, "beats_baseline": true, "degraded": false, "stale": false },
  "metrics": { "selected": { "wape": 0.1428, "mae": 1.1463 },
               "baseline": { "wape": 0.4863, "mae": 3.9033 },
               "improvement_pp": 34.4,
               "comparison": [ { "method": "moving_average_7", "role": "baseline", "...": 0 } ] },
  "history": [{ "date": "2026-11-23", "actual": 215 }],
  "forecast": [{ "date": "2026-12-08", "weekday": 2, "yhat": 214.8, "baseline": 169.3,
                 "lower": 168.7, "upper": 260.8, "free_slots": 146, "capacity_gap": 68.8 }],
  "accuracy": { "from": "2026-11-24", "to": "2026-12-07", "by_date": [ { "date": "...", "actual": 211, "seasonal_naive_weekday": 218.25 } ] },
  "breakdown_group": "specialty",
  "breakdown": [{ "key": "therapy", "label": "Терапия", "forecast_total": 386.8, "share": 0.33, "residual_std": 3.1 }],
  "totals": { "forecast": 1166.1, "baseline": 1015.8, "lower": 905.9, "upper": 1488.6, "history_avg": 198.1 },
  "warnings": [], "limitations": ["Горизонт ограничен 7 днями …"]
}}
```

### 2.8 `GET /capacity?branch=&specialty=`

```json
{ "data": {
  "meta": { "from": "2026-12-07", "to": "2026-12-14" },
  "days": ["2026-12-07", "…"],
  "heatmap": [{ "day": "2026-12-08", "doctor_id": "DOC-ALM1-03", "doctor_name": "Врач 03 · Кардиология",
                "specialty_name": "Кардиология", "branch_id": "BR-ALM-01",
                "available_minutes": 360, "booked_minutes": 285, "utilization": 0.79 }],
  "rooms": [{ "room_id": "RM-ALM1-01", "available_minutes": 1920, "booked_minutes": 1590, "utilization": 0.83 }],
  "free_windows": [{ "slot_id": "SLT-000002", "date": "2026-12-07", "start_at": "…", "duration_minutes": 30,
                     "doctor_name": "…", "specialty_name": "Терапия", "room_id": "RM-ALM1-01" }],
  "by_specialty": [{ "specialty": "cardiology", "utilization": 0.65, "free_slots": 99 }],
  "summary": { "available_minutes": 59100, "booked_minutes": 35520, "utilization": 0.60,
               "free_slots": 914, "blocked_slots": 46, "overbooked_days": 0, "underbooked_days": 1 },
  "warnings": []
}}
```

Загрузка = `booked_minutes / available_minutes` (минуты смен и записей), а не «число записей».

### 2.9 `GET /recommendations?status=pending|accepted|rejected|expired|all&limit=`

```json
{ "data": {
  "items": [{
    "id": "REC-20261207154804-01", "status": "pending", "score": 0.937,
    "created_at": "…", "decided_at": null, "appointment_id": null,
    "model_version": "noshow-lr-v1.0.0",
    "rationale": "Заявка WL-0008 ожидает 22 дн. Предложен слот …",
    "constraints_checked": [{ "code": "status_free", "label": "Слот свободен", "passed": true, "detail": "…" }],
    "expected_effect": { "delta_pp": 6.25, "slot_minutes": 30, "waiting_days": 22,
                         "available_minutes": 480, "booked_minutes_before": 200,
                         "utilization_before": 0.4167, "utilization_after": 0.4792 },
    "risk_context": { "day": "2026-12-08", "scanned": 32, "high_risk_appointments": 8 },
    "slot": { "slot_id": "SLT-000576", "start_at": "…", "duration_minutes": 30,
              "branch_name": "MedLine Шымкент-Плаза", "specialty_name": "Педиатрия",
              "doctor_name": "Врач 04 · Педиатрия", "room_id": "RM-SHY1-03" },
    "candidate": { "entry_id": "WL-0008", "patient_ref": "PAT-02157", "waiting_days": 22,
                   "urgency": "high", "required_duration_minutes": 20, "preferred_window": "any" }
  }],
  "counts": { "returned": 4, "pending": 4, "accepted": 2, "rejected": 0, "expired": 0, "total": 6 },
  "stats": { "accepted_effect": { "appointments": 2, "added_minutes": 60, "avg_delta_pp": 9.5 } }
}}
```

### 2.10 `POST /recommendations/generate`

Тело: `{ "limit": 1…20, "branch"?: string, "specialty"?: string }` · Требует `view.recommendations`.

Ответ `200/201`:

```json
{ "data": { "created": 4,
            "scanned": { "slots": 764, "waitlist": 44 },
            "items": [ "…как в списке…" ] } }
```

**Гарантия:** в БД не меняется ничего, кроме новых строк `recommendations` (AT-08).

### 2.11 `POST /recommendations/{id}/decision`

Тело:

```json
{ "action": "accept" | "reject",
  "reason_code": "confirmed_by_phone",       // обязателен
  "reason": "Пациент подтвердил время" }     // ≤ 400 символов
```

| Ответ | Значение |
|---|---|
| `200 {status, appointment_id, audit_event_id, message, expected_effect}` | решение применено |
| `403 forbidden` | роль без `decide.recommendation` |
| `409 already_decided` | рекомендацию уже решили |
| `409 slot_unavailable` | слот заняли между генерацией и решением |
| `422 reason_required` | причина не указана |

### 2.12 `POST /recommendations/summary`

`200 { summary, generated_at, source: "deterministic", inputs, disclaimer }` — сводка для
руководителя по текущей очереди. Внешние LLM не вызываются (офлайн-демо, воспроизводимость).

### 2.13 `GET /outreach?branch=&specialty=&unconfirmed=true&limit=`

```json
{ "data": {
  "items": [{ "appointment_id": "APT-015912", "patient_ref": "PAT-00080",
              "probability": 0.936, "level": "high", "top_factor": "История визитов пациента: …",
              "suggested_action": "Позвонить и подтвердить время приёма",
              "expected_probability_after": 0.744, "confirmation_status": "unconfirmed",
              "reminder_sent": false, "lead_time_days": 22 }],
  "scanned": 1088, "model_available": true,
  "tasks": [{ "id": "TSK-…", "status": "open", "priority": "high", "reason": "…" }]
}}
```

### 2.14 `POST /outreach` · `PATCH /outreach`

* `POST { appointment_ids: string[] }` → `201 { created, skipped, ids }`
* `PATCH { task_id, status: "done"|"skipped", outcome?: "confirmed"|"no_answer"|"refused", note? }`
  → `200 { id, status, audit_event_id, appointment_confirmed }`

`outcome: "confirmed"` пишет подтверждение в запись — риск пересчитывается сразу (видно в UI).

### 2.15 `GET /audit?limit=&action=&role=`

```json
{ "data": {
  "items": [{ "id": "AUD-…", "created_at": "…", "actor_role": "coordinator",
              "actor_label": "Координатор расписания", "action": "accept",
              "action_label": "Подтверждение рекомендации", "reason_code": "confirmed_by_phone",
              "reason_label": "пациент подтвердил по телефону", "entity_type": "recommendation",
              "entity_id": "REC-…", "payload": { "appointment_id": "APT-…" } }],
  "stats": { "accept": 2, "generate": 1, "outreach_done": 1 },
  "total": 4
}}
```

Операций изменения/удаления нет — журнал append-only.

### 2.16 `GET /model/metrics`

Паспорт модели: `metrics.test|validation|baseline_prior_test`, `comparison`, `calibration`,
`pr_curve`, `slices.branch|specialty`, `features` (коэффициенты), `split`, `leakage_guard`,
`parity`, `threshold_selection`, `reproduce`, `notes`, плюс `demand` и `quality`.

### 2.17 `GET /data-quality`

10 живых проверок: `booking_before_visit`, `positive_duration`, `enum_values`,
`doctor_conflicts`, `room_conflicts`, `free_slot_integrity`, `patient_conflicts`,
`referential_integrity`, `stale_recommendations`, `waitlist_servable`.

### 2.18 `GET /waitlist`

Активные заявки с приоритетом FIFO, требуемой длительностью и статусом (`active|offered|scheduled`).

### 2.19 `GET /export?entity=appointments|waitlist|recommendations|audit`

Полная выгрузка среза (не только текущая страница) — файлом `text/csv`:

```
Content-Type: text/csv; charset=utf-8
Content-Disposition: attachment; filename="medflow-appointments_network_all_2026-12-01_2026-12-07_20261207.csv"
X-Export-Rows: 1186
X-Export-Columns: 16
```

* UTF-8 c BOM, разделитель `;`, перенос CRLF — Excel открывает кириллицу без «кракозябр».
* Лимит 20 000 строк на выгрузку; фильтры `branch`, `specialty`, `from`, `to` учитываются.
* Неизвестный `entity` → `400 validation_error` с перечнем допустимых значений.
* В UI это кнопка «CSV среза» на экране записей (кнопка «CSV страницы» отдаёт текущую страницу).


### 2.20 `GET /search?q=`

Единый поиск по платформе — источник данных для палитры **⌘K**.

```json
{
  "query": "APT-0140",
  "total": 6,
  "took_ms": 22.1,
  "groups": [
    { "type": "appointment", "label": "Записи", "items": [{ "id": "appointment:APT-0140", "title": "APT-0140", "subtitle": "PAT-01022 · 08.12 09:20 · Врач 03", "href": "/appointments?q=APT-0140" }] }
  ]
}
```

* Ранжирование: точное совпадение → префикс → подстрока; не более 6 результатов на группу.
* Группы: `appointment`, `waitlist`, `recommendation`, `branch`, `specialty`, `screen`, `action`.
* Пустой `q` возвращает «быстрый переход» (экраны + действия) — палитра открывается мгновенно.
* Каждый элемент содержит готовый `href`, поэтому UI не строит ссылки сам.

### 2.21 `POST /simulate`

Симулятор сценариев. **Только чтение** — ни одна таблица не меняется (проверяется AT-13).

```json
// запрос
{ "reminders_pct": 60, "target": "high_risk", "overbooking_pct": 0, "extra_shifts": 0 }
```

| Поле | Допустимо | По умолчанию |
|---|---|---|
| `reminders_pct` | 0…100 | 0 |
| `target` | `high_risk` \| `unconfirmed` | `high_risk` |
| `overbooking_pct` | 0…20 | 0 |
| `extra_shifts` | 0…10 | 0 |

Ответ: `meta` (версия модели, горизонт 7 дней, филиал/специальность), `population`
(сколько записей оценено, сколько попало в целевую группу), `baseline` и `scenario`
(ожидаемые визиты, неявки, минуты неявок, загрузка, свободные минуты, обслуживание листа
ожидания, дни перегрузки), `delta` (визиты, %, сэкономленные минуты, п.п. загрузки), `days[]`
по каждому дню, `assumptions[]`, `warnings[]`, `disclaimer`.

Значение вне диапазона → `400 validation_error` (а не «тихое» обрезание). Если ML отключена,
ответ содержит `model_available: false` и предупреждение вместо вероятностей.

### 2.22 `GET /report/weekly`

Операционный отчёт недели для руководителя — данные для `/report` и печати в PDF.

* `meta` — период (7 дней до демо-даты), горизонт прогноза, версия датасета, ML вкл/выкл;
* `headline[]` — четыре главные цифры с пояснением, как они посчитаны;
* `week` — поток, неявки, занятые/доступные минуты, лист ожидания;
* `risk` — оценённые записи, высокий/средний риск, минуты под угрозой, топ-5 записей;
* `forecast` — визиты, baseline, WAPE модели и baseline, пиковый/минимальный день;
* `decisions` — ожидают/подтверждено/отклонено, конверсия, добавленные минуты;
* `quality`, `model` — качество данных и паспорт модели (PR-AUC, ROC-AUC, ECE, порог, паритет);
* `actions[]` — что сделать на следующей неделе (сформировано по данным, со ссылками);
* `sources[]`, `disclaimer` — прозрачность происхождения цифр.

### 2.23 `GET /plan/capacity?days=7`

План смен: прогноз спроса в минутах против реальной мощности.

* `days` — поддерживается только `7`; любое другое значение → `400 validation_error`
  (а не «тихое» округление горизонта).
* `days[]` — прогноз визитов, спрос в минутах, доступные и занятые минуты, свободные слоты,
  `slot_gap` (сколько визитов некуда поставить), `shifts_needed`, `status` (`ok|tight|deficit`).
* `specialties[]` — где именно не хватает мощности: визиты, средняя длительность, спрос,
  мощность, запас/дефицит в минутах.
* `summary` — `demand_visits`, `demand_minutes`, `capacity_minutes`, `gap_minutes`,
  `coverage_pct`, `slots_needed`, `slot_deficit_days`, `extra_shifts`, `waitlist_fillable`.
* `assumptions[]` — длительность визита, размер смены (480 мин), распределение спроса.
* `limitations[]` — что расчёт не учитывает (отпуска, праздники, переток между специальностями).

`simulate` дополнительно отдаёт `delta.interval` — коридор P10–P90 прироста визитов
(парный бутстрэп, 300 итераций, seed 42). При нулевом покрытии интервал строго нулевой.

### 2.24 Заголовки, лимиты и паспорт сервиса

Каждый ответ (страницы и API) содержит:

```
x-request-id: 99f35905-46eb-4eb8-9c95-c8de334ffea6
x-content-type-options: nosniff
referrer-policy: strict-origin-when-cross-origin
permissions-policy: camera=(), microphone=(), geolocation=()
strict-transport-security: max-age=31536000; includeSubDomains   # только production
```

Переданный клиентом `x-request-id` сохраняется (трассировка через прокси), иначе генерируется UUID.

Изменяющие запросы к `/simulate`, `/recommendations/**`, `/outreach/**`, `/admin/**`
ограничены **30 запросами в минуту** на клиента и семейство маршрутов (скользящее окно):

```
x-ratelimit-limit: 30
x-ratelimit-remaining: 27
x-ratelimit-reset: 1765176000
```

При превышении — `429 rate_limited` с `retry-after` и тем же конвертом ошибки:

```json
{ "error": { "code": "rate_limited", "message": "Слишком много изменяющих запросов. Повторите через 12 с.",
             "request_id": "…", "retry_after_seconds": 12 } }
```

Чтение не лимитируется: дашборд остаётся доступным даже во время «шторма» мутаций.

`GET /meta` дополнительно отдаёт блок `service` — «паспорт сервиса» для интеграторов:
`documented_paths` (считается из живого OpenAPI-спека), `tags`, `languages`, `exports`,
`read_only_routes`, `request_id_header` и правило `rate_limit`.

### 2.25 Служебные (только `tech_admin` / `ops_director`)

| Метод | Эндпоинт | Назначение |
|---|---|---|
| `POST` | `/admin/seed` `{force?: boolean}` | перегенерация датасета (идемпотентно) |
| `POST` | `/admin/ml` `{enabled: boolean}` | включить/отключить ML для демонстрации деградации |

### 2.26 Кеширование

Тяжёлые агрегаты (`/data-quality`, 10 SQL-проверок) кешируются не более чем на **2 секунды**
(`src/lib/cache.ts`, жёсткий предел TTL — 3 с). Любая мутация (решение по рекомендации, обзвон,
перегенерация данных, переключение ML) сбрасывает кеш, поэтому после действия координатор сразу
видит актуальное состояние.

---

## 3. Пример полного сценария (curl)

```bash
BASE=http://localhost:3000/api/v1
H='content-type: application/json'
ROLE='x-medflow-role: coordinator'

# 1. KPI сети
curl -s "$BASE/dashboard/summary" | jq '.data.kpis[0] | {key,value,numerator,denominator}'

# 2. Риск конкретной записи
APPT=$(curl -s "$BASE/appointments?scope=upcoming&risk=high&pageSize=1" | jq -r '.data.items[0].appointment_id')
curl -s "$BASE/appointments/$APPT/risk" | jq '{p:.data.probability, level:.data.level, factors:[.data.factors[].label]}'

# 3. Прогноз на 7 дней
curl -s "$BASE/forecasts/demand" | jq '{wape:.data.metrics.selected.wape, days:[.data.forecast[].yhat]}'

# 4. Сгенерировать предложения (БД не меняется)
curl -s -X POST -H "$H" -H "$ROLE" -d '{"limit":3}' "$BASE/recommendations/generate" \
  | jq '.data.created, [.data.items[].constraints_checked | map(select(.passed)) | length]'

# 5. Подтвердить первое
REC=$(curl -s "$BASE/recommendations?status=pending" | jq -r '.data.items[0].id')
curl -s -X POST -H "$H" -H "$ROLE" \
  -d '{"action":"accept","reason_code":"confirmed_by_phone","reason":"Пациент подтвердил"}' \
  "$BASE/recommendations/$REC/decision" | jq '{status:.data.status, appt:.data.appointment_id, audit:.data.audit_event_id}'

# 6. Проверить аудит
curl -s "$BASE/audit?limit=5" | jq '[.data.items[] | {action, actor:.actor_label, reason:.reason_label}]'
```
