# API MEDFLOW INTELLIGENCE

API реализовано внутри `apps/web` (`src/app/api/v1/**` + `src/core/**`) и доступно по
`http://localhost:3000/api/v1`. Контракт: [`../docs/api-contract.md`](../docs/api-contract.md),
машиночитаемо — `GET /api/v1/openapi.json` (OpenAPI 3.1, 25 путей), интерактивно — `/docs`.

## Почему отдельного сервиса нет

| Причина | Следствие |
|---|---|
| Один запуск на демо (`npm run dev`) | меньше точек отказа, нет CORS и прокси |
| Доменная логика изолирована в `src/core/*` | код не знает про HTTP и Next.js |
| Роут-хендлеры тонкие (`route()` + `ok()`) | вынос в отдельный сервис — механическая операция |
| 2 vCPU / 3 ГБ в среде | один Node-процесс + Postgres дешевле, чем два сервиса |

В `docker-compose.yml` сервис `web` — это и есть API + UI.

## Что уже готово к выносу

* `src/lib/api.ts` — конверты `{data, meta}` / `{error}`, `ApiError`, RBAC (`resolveRole`,
  `requirePermission`), таймауты, единая обработка ошибок.
* `src/core/sql.ts` — параметризованные SQL-хелперы, диалект Postgres.
* `src/lib/db/index.ts` — интерфейс `DbClient` с двумя драйверами (PGlite / pg).
* Контракт описан один раз (`src/lib/openapi.ts`) и обслуживает и документацию, и `/docs`.

## Как вынести (порядок шагов)

1. Создать `apps/api` (Fastify/Express или NestJS), перенести `src/core`, `src/lib/db`,
   `src/lib/api.ts` как есть — они не зависят от React.
2. Заменить в UI `fetch('/api/v1/...')` на `NEXT_PUBLIC_API_URL` + `/api/v1/...`; клиент уже
   централизован (`src/lib/client.ts`, `useApi`).
3. Добавить CORS для домена UI и тот же `x-medflow-role` (в проде — JWT/OIDC).
4. Подключить внешний PostgreSQL (`DATABASE_URL`) и вынести чтение тяжёлых агрегатов
   в материализованные представления.
5. Перенести ML-инференс в сервис моделей, оставив артефакт и parity-тест как контракт.

На каждом шаге контракт (`docs/api-contract.md`, `openapi.json`) остаётся неизменным, поэтому
UI продолжает работать.
