# Словарь данных

Схема: [`database/migrations/001_init.sql`](../database/migrations/001_init.sql) — 12 таблиц,
канонический PostgreSQL, исполняется идемпотентно на каждом старте (PGlite или внешний Postgres).
Датасет: [`data/synthetic`](../data/synthetic), `synthetic-2026.12.07-v1-seed42`.
Тот же файл служит источником `apps/web/src/lib/db/schema.generated.ts` (генерируется
`npm run sync:artifacts`), поэтому SQL в коде и миграция не расходятся.

## Общие соглашения

| Правило | Значение |
|---|---|
| Часовой пояс | клиника работает в **Asia/Almaty (UTC+5)**; все инстанты — `timestamptz` |
| Идентификаторы | читаемые текстовые ключи (`APT-014015`), чтобы журнал аудита был понятен без join'ов |
| ПДн | **нет** ФИО, ИИН, телефонов, адресов, диагнозов; пациент — `PAT-01234` |
| Демо-время | `2026-12-07T11:00+05:00`, хранится в `system_meta.demo_now` |
| Nullable | `numeric(4,3)` для ставок, `jsonb` для снимков контекста |
| Удаление | записей не удаляем: отмена — это `status='cancelled'` (история сохраняется) |

## ER-обзор

```
branches 1─┬─* rooms ─────┐
           ├─* doctors ───┤
           ├─* shifts ────┼──* appointments *── patients
           └─* slots ─────┘         │
                                    └─* outreach_tasks
specialties 1─* doctors / appointments / slots / waitlist
waitlist 1─* recommendations *─1 slots
recommendations 1─* audit_events (entity_type='recommendation')
```

## Таблицы

### `branches` — филиалы сети (4)

| Поле | Тип | Ограничения | Описание |
|---|---|---|---|
| `branch_id` | text | PK | `BR-ALM-01` |
| `name_ru` / `name_kz` | text | NOT NULL | «MedLine Алматы-Центр» / казахское название |
| `city` | text | NOT NULL | Алматы, Астана, Шымкент |
| `city_zone` | text | NOT NULL | `utc+5` |
| `active` | boolean | DEFAULT true | закрытие филиала без удаления истории |

### `specialties` — специальности (6)

| Поле | Тип | Ограничения | Описание |
|---|---|---|---|
| `specialty` | text | PK | `therapy`, `cardiology`, `pediatrics`, `dermatology`, `neurology`, `endocrinology` |
| `name_ru` / `name_kz` | text | NOT NULL | подписи в UI |
| `default_duration_minutes` | integer | NOT NULL | 15/20/30 — базовая длительность |
| `active` | boolean | DEFAULT true | |

### `rooms` — кабинеты (18)

| Поле | Тип | Описание |
|---|---|---|
| `room_id` | text PK | `RM-ALM1-02` |
| `branch_id` | text FK → `branches` | принадлежность |
| `room_type` | text | `consulting`, `procedure`, `diagnostic` |
| `floor` | integer | этаж (влияет на логистику, не на модель) |

### `doctors` — врачи (24)

| Поле | Тип | Описание |
|---|---|---|
| `doctor_id` | text PK | `DOC-ALM1-03` |
| `branch_id`, `specialty` | text FK | филиал и специальность |
| `display_name_ru` / `display_name_kz` | text | **обезличенные** подписи («Врач 03 · Кардиология») |
| `room_id` | text FK | основной кабинет |
| `shift_template` | text | `day`, `morning`, `evening` |

### `shifts` — смены (1 948)

| Поле | Тип | Ограничения | Описание |
|---|---|---|---|
| `shift_id` | text PK | | `SH-ALM1-01-20261207` |
| `branch_id`, `doctor_id`, `room_id` | text FK | NOT NULL | кто, где, когда |
| `day` | date | NOT NULL | локальная дата смены |
| `starts_at`, `ends_at` | timestamptz | `ends_at > starts_at` | интервал смены |
| `availability_status` | text | | `available` / `partial` (смена сокращена) |
| `capacity_minutes` | integer | `> 0` | длительность смены в минутах |

### `patients` — пациенты (2 600)

| Поле | Тип | Описание |
|---|---|---|
| `patient_ref` | text PK | `PAT-02157` — **непрозрачная ссылка**, не ПДн |
| `segment` | text | `new`, `regular`, `high_risk` (лате­нтный сегмент генератора) |
| `registered_at` | timestamptz | дата первой регистрации |

> `patient_ref` **никогда** не используется как признак модели и не влияет на скор рекомендации
> (доказательство: типы `WaitlistLike`/`SlotLike` в `core/optimizer.ts` и тест
> «score не зависит от patient_ref»).

### `appointments` — записи (17 307)

| Поле | Тип | Ограничения | Описание |
|---|---|---|---|
| `appointment_id` | text PK | | `APT-014015` |
| `branch_id`, `doctor_id`, `room_id`, `specialty` | text FK | NOT NULL | контекст визита |
| `patient_ref` | text | NOT NULL | ссылка на пациента |
| `booking_created_at` | timestamptz | `<= scheduled_start_at` | **момент записи** (CHECK `appointments_booking_before_visit`) |
| `scheduled_start_at`, `scheduled_end_at` | timestamptz | `end > start` | окно визита |
| `duration_minutes` | integer | `> 0` | длительность |
| `status` | text | `scheduled\|attended\|no_show\|cancelled` | исход (для будущих — `scheduled`) |
| `booking_channel` | text | `app\|web\|reception` | канал записи |
| `appointment_type` | text | `first_visit\|follow_up` | **выводится из истории на момент записи** |
| `lead_time_days` | integer | ≥ 0 | дней между записью и визитом |
| `previous_no_shows` | integer | DEFAULT 0 | неявки пациента **до** этой записи |
| `previous_cancellations` | integer | DEFAULT 0 | отмены до этой записи |
| `previous_visits` | integer | DEFAULT 0 | завершённые визиты до этой записи |
| `historical_attendance_rate` | numeric(4,3) | 0…1 | доля приходов до этой записи |
| `reminder_sent` | boolean | DEFAULT false | напоминание отправлено |
| `confirmation_status` | text | `unconfirmed\|confirmed\|declined` | подтверждение пациентом |
| `is_new_patient` | boolean | DEFAULT false | первый визит в сеть |
| `slot_id` | text | nullable | слот, из которого пришла запись |
| `outcome_recorded_at` | timestamptz | nullable | когда зафиксирован исход (**запрещён в модели**) |
| `created_by` | text | DEFAULT `synthetic` | происхождение записи (`synthetic` / `recommendation`) |

**Ключевые инварианты**

1. `booking_created_at <= scheduled_start_at` — нельзя записаться «назад во времени».
   Именно это ограничение ловит попытку писать в БД реальные (а не демо-) часы.
2. Нет пересечений у одного врача/кабинета/пациента (проверяется `/data-quality`, в том числе
   между «соседними» визитами с буфером ≥ 15 минут у врача).
3. Исторические поля — снимок **на момент записи**, поэтому не содержат информацию о будущем.
4. `status='scheduled'` только для визитов позже `demo_now`.

### `slots` — слоты (4 125; 1 751 свободных)

| Поле | Тип | Ограничения | Описание |
|---|---|---|---|
| `slot_id` | text PK | | `SLT-000576` |
| `branch_id`, `doctor_id`, `room_id`, `specialty`, `shift_id` | text FK | NOT NULL | контекст слота |
| `start_at`, `end_at` | timestamptz | `end > start` | окно слота внутри смены |
| `duration_minutes` | integer | `> 0` | длительность |
| `status` | text | `free\|booked\|blocked` | состояние |
| `appointment_id` | text | nullable | заполнено при `booked` |

Слот = атомарная единица мощности. Движок рекомендаций предлагает **только** `status='free'`
и только в будущем; при подтверждении слот переходит в `booked` в той же транзакции.

### `waitlist` — лист ожидания (44 активных)

| Поле | Тип | Ограничения | Описание |
|---|---|---|---|
| `entry_id` | text PK | | `WL-0008` |
| `patient_ref` | text | NOT NULL | кто ждёт |
| `branch_id`, `specialty` | text FK | NOT NULL | куда и к кому |
| `required_duration_minutes` | integer | `> 0` | сколько нужно (влияет на ограничение `duration_fits`) |
| `created_at` | timestamptz | NOT NULL | **основа FIFO-приоритета** |
| `preferred_window` | text | `any\|morning\|afternoon\|evening` | мягкое предпочтение (влияет на score, не на допуск) |
| `preferred_doctor_id` | text | nullable | мягкое предпочтение |
| `urgency` | text | `low\|medium\|high` | срочность от направления |
| `status` | text | `active\|offered\|fulfilled\|expired` | жизненный цикл |
| `source` | text | `referral\|discharge\|self` | откуда заявка |
| `note` | text | nullable | свободный комментарий координатора |

### `recommendations` — предложения (генерируются, решаются человеком)

| Поле | Тип | Описание |
|---|---|---|
| `id` | text PK | `REC-20261207154804-01` (время + ранг в пакете) |
| `slot_id`, `waitlist_entry_id` | text | предложенная пара (**уникальна в pending-наборе**) |
| `score` | numeric(6,4) | 0…1, прозрачная формула FIFO + срочность + предпочтения |
| `rank` | integer | порядок в пакете |
| `constraints_checked` | jsonb | массив `{code,label,passed,detail}` — 9 проверок |
| `rationale` | text | человеческое объяснение предложения |
| `expected_effect` | jsonb | `delta_pp`, минуты, загрузка до/после, дни ожидания |
| `risk_context` | jsonb | сколько записей дня в зоне риска |
| `status` | text | `pending\|accepted\|rejected\|expired` |
| `model_version` | text | версия модели, использованной для эффекта |
| `batch_id` | text | пакет генерации (для аналитики) |
| `created_at`, `decided_at` | timestamptz | время создания и решения |
| `appointment_id` | text | заполняется **только** при `accept` |

**Правило состояния:** до `accept` ни `appointments`, ни `slots`, ни `waitlist` не меняются
(AT-08). `accept` идемпотентен по состоянию: повторный запрос → `409 already_decided`.

### `audit_events` — журнал аудита (append-only)

| Поле | Тип | Описание |
|---|---|---|
| `id` | text PK | `AUD-…` |
| `recommendation_id` | text | связь с объектом решения |
| `entity_type` / `entity_id` | text | `recommendation` / `REC-…`, `outreach_task` / `TSK-…` |
| `actor_role` | text | роль из RBAC (`coordinator`, `branch_manager`, …) |
| `action` | text | `generate\|accept\|reject\|outreach_create\|outreach_done\|seed\|ml_toggle` |
| `reason_code` / `reason` | text | машинный код + свободный текст |
| `payload` | jsonb | снимок контекста (слот, заявка, созданная запись) |
| `created_at` | timestamptz | когда |

В API **нет** `UPDATE`/`DELETE` для этой таблицы — журнал неизменяем по конструкции.

### `outreach_tasks` — задачи обзвона

| Поле | Тип | Описание |
|---|---|---|
| `id` | text PK | `TSK-…` |
| `appointment_id`, `patient_ref`, `branch_id` | text | контекст звонка |
| `channel` | text | `call` (по умолчанию) |
| `priority` | text | `high\|medium\|low` (из риска) |
| `reason` | text | почему звоним («высокий риск, не подтверждён») |
| `status` | text | `open\|done\|skipped` |
| `created_at`, `completed_at` | timestamptz | |
| `created_by` | text | роль |

### `system_meta` — служебные значения

| Ключ | Пример | Назначение |
|---|---|---|
| `demo_now` | `2026-12-07T11:00:00+05:00` | замороженные демо-часы (источник времени для домена) |
| `dataset_version` | `synthetic-2026.12.07-v1-seed42` | версия датасета |
| `seed` | `42` | seed генератора |
| `ml_enabled` | `true` | флаг деградации ML |
| `seeded_at` | ISO | когда загружен датасет |
| `bootstrap_lock` | ISO | защита от параллельного сидирования |

---

## Проверки целостности (`GET /api/v1/data-quality`)

| Код | Что проверяет | Текущий статус |
|---|---|---|
| `booking_before_visit` | нет записей «задним числом» | pass |
| `positive_duration` | длительности > 0, конец > начало | pass |
| `enum_values` | статусы и каналы в допустимых множествах | pass |
| `doctor_conflicts` | нет пересечений у врача (с буфером) | pass |
| `room_conflicts` | нет пересечений у кабинета | pass |
| `free_slot_integrity` | свободный слот не занят и не пересекается с записью | pass |
| `patient_conflicts` | нет двух одновременных визитов пациента | pass |
| `referential_integrity` | все FK ссылаются на существующие строки | pass |
| `stale_recommendations` | нет pending-рекомендаций на прошедшие слоты | pass |
| `waitlist_servable` | для каждой активной заявки есть подходящий слот | pass |

Итог: `{total_checks: 10, passed: 10, warnings: 0, failed: 0, rows_scanned: 23 382, status: "healthy"}`.

## Как пересоздать данные

```bash
cd apps/web
npm run generate:data    # CSV + meta.json (seed=42, детерминированно)
npm run seed:reset       # очистить БД и залить заново
```

`npm run seed` идемпотентен: повторный вызов не создаёт дублей (тест AT-01), а `force:true`
пересоздаёт датасет с тем же результатом.
