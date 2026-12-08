# База данных

| Что | Где |
|---|---|
| Каноническая схема (DDL) | [`migrations/001_init.sql`](migrations/001_init.sql) — 12 таблиц, CHECK-констрейнты, 18 индексов |
| Загрузка детерминированного датасета | [`apps/web/src/lib/db/seed.ts`](../apps/web/src/lib/db/seed.ts) |
| CLI сида | `cd apps/web && npm run seed` / `npm run seed:reset` |
| Генератор данных | [`apps/web/src/data/generator.ts`](../apps/web/src/data/generator.ts) (seed=42) |
| Экспорт CSV | `npm run generate:data` → [`data/synthetic`](../data/synthetic) |
| Словарь данных | [`docs/data-dictionary.md`](../docs/data-dictionary.md) |

## Драйверы

| Драйвер | Когда | Как включить |
|---|---|---|
| **PGlite** (Postgres-WASM) | демо и разработка, ноль установки | по умолчанию, данные в `apps/web/.pgdata` |
| **PostgreSQL 16** | прод, Supabase, docker compose | `MEDFLOW_DB_DRIVER=postgres DATABASE_URL=postgresql://…` |

Оба варианта исполняют **один и тот же** `001_init.sql`: файл написан идемпотентно
(`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`), поэтому применяется на каждом старте
и безопасен для уже существующих баз.

## Схема и инварианты

* 12 таблиц: `branches`, `specialties`, `rooms`, `doctors`, `shifts`, `patients`, `appointments`,
  `slots`, `waitlist`, `recommendations`, `audit_events`, `outreach_tasks`, `system_meta`.
* Проверки на уровне БД: статусы (`CHECK status IN …`), положительные длительности,
  `scheduled_end_at > scheduled_start_at`, **`booking_created_at <= scheduled_start_at`**.
* Индексы под реальные запросы: `(branch_id, scheduled_start_at)`, `(specialty, scheduled_start_at)`,
  `(doctor_id, scheduled_start_at)`, `(room_id, scheduled_start_at)`, `(start_at, status)`,
  `(status, created_at)` для очередей.
* `audit_events` — append-only: в API нет `UPDATE`/`DELETE`.
* `system_meta` хранит демо-часы (`demo_now`), версию датасета, seed и флаг ML.

## Первичная загрузка

```bash
createdb medflow                                   # или docker compose --profile db up db
psql "$DATABASE_URL" -f database/migrations/001_init.sql
cd apps/web && npm run generate:data && npm run seed
```

`seed` идемпотентен: повторный запуск не дублирует строки (проверка `system_meta.seeded_at`),
`seed:reset` пересоздаёт данные.

## Резервное копирование (для пилота)

```bash
pg_dump "$DATABASE_URL" --format=custom --file=medflow-$(date +%F).dump
```
