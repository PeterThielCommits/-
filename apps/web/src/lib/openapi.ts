/**
 * OpenAPI 3.1 description of the public `/api/v1` surface.
 *
 * The spec is generated from a single source of truth so the docs page, the JSON file
 * (`/api/v1/openapi.json`) and the integration contract in `docs/api-contract.md` cannot drift.
 */

export const API_VERSION = '1.0.0';

const envelope = (dataSchema: Record<string, unknown>) => ({
  type: 'object',
  required: ['data'],
  properties: {
    data: dataSchema,
    meta: {
      type: 'object',
      properties: {
        api_version: { type: 'string', example: 'v1' },
        generated_at: { type: 'string', format: 'date-time' },
        demo_now: { type: 'string', example: '2026-12-07T11:00:00+05:00' },
        dataset_version: { type: 'string' },
        ml_enabled: { type: 'boolean' },
      },
    },
  },
});

const errorEnvelope = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string', example: 'validation_error' },
        message: { type: 'string', example: 'Параметр page должен быть ≥ 1' },
        details: { nullable: true },
      },
    },
  },
};

const pageParams = [
  { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 }, description: 'Номер страницы' },
  {
    name: 'pageSize',
    in: 'query',
    schema: { type: 'integer', minimum: 1, maximum: 200, default: 25 },
    description: 'Размер страницы (серверная пагинация обязательна)',
  },
];

const filterParams = [
  { name: 'branch', in: 'query', schema: { type: 'string' }, description: 'ID филиала, например BR-ALM-01' },
  { name: 'specialty', in: 'query', schema: { type: 'string' }, description: 'Код специальности, например therapy' },
  { name: 'from', in: 'query', schema: { type: 'string', format: 'date' }, description: 'Начало периода (YYYY-MM-DD)' },
  { name: 'to', in: 'query', schema: { type: 'string', format: 'date' }, description: 'Конец периода (YYYY-MM-DD)' },
];

const roleHeader = {
  name: 'x-medflow-role',
  in: 'header',
  schema: { type: 'string', enum: ['ops_director', 'branch_manager', 'coordinator', 'tech_admin'] },
  description: 'Демо-роль для проверки RBAC. Без заголовка используется координатор.',
};

const jsonBody = (schema: Record<string, unknown>, description = 'Тело запроса') => ({
  required: true,
  description,
  content: { 'application/json': { schema } },
});

function responses(okSchema: Record<string, unknown>, status = '200') {
  return {
    [status]: {
      description: 'Успех',
      content: { 'application/json': { schema: envelope(okSchema) } },
    },
    '400': {
      description: 'Некорректный запрос',
      content: { 'application/json': { schema: errorEnvelope } },
    },
    '403': {
      description: 'Недостаточно прав (RBAC)',
      content: { 'application/json': { schema: errorEnvelope } },
    },
    '404': {
      description: 'Объект не найден',
      content: { 'application/json': { schema: errorEnvelope } },
    },
    '409': {
      description: 'Конфликт состояния (повторное решение, занятый слот)',
      content: { 'application/json': { schema: errorEnvelope } },
    },
    '503': {
      description: 'Сервис деградирован (БД или ML недоступны)',
      content: { 'application/json': { schema: errorEnvelope } },
    },
  };
}

const recommendationSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', example: 'REC-20261207154804-01' },
    status: { type: 'string', enum: ['pending', 'accepted', 'rejected', 'expired'] },
    score: { type: 'number' },
    rationale: { type: 'string' },
    constraints_checked: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          label: { type: 'string' },
          passed: { type: 'boolean' },
          detail: { type: 'string' },
        },
      },
    },
    expected_effect: {
      type: 'object',
      properties: {
        delta_pp: { type: 'number' },
        utilization_before: { type: 'number' },
        utilization_after: { type: 'number' },
        slot_minutes: { type: 'integer' },
      },
    },
    slot: { type: 'object' },
    candidate: { type: 'object' },
  },
};

export function buildOpenApiSpec(baseUrl = 'http://localhost:3000') {
  return {
    openapi: '3.1.0',
    info: {
      title: 'MEDFLOW INTELLIGENCE API',
      version: API_VERSION,
      description:
        'Операционная платформа управления амбулаторным потоком. Все данные синтетические. ' +
        'Конверт ответа: `{ data, meta }`. Ошибки: `{ error: { code, message, details } }`. ' +
        'Параметры фильтрации `branch/specialty/from/to` применяются к каждому агрегату.',
      contact: { name: 'MEDFLOW team' },
      license: { name: 'Hackathon prototype — internal use' },
    },
    servers: [{ url: `${baseUrl}/api/v1` }],
    tags: [
      { name: 'system', description: 'Health-check, метаданные, OpenAPI' },
      { name: 'dashboard', description: 'Операционный дашборд' },
      { name: 'appointments', description: 'Записи и риск неявки' },
      { name: 'forecast', description: 'Прогноз спроса' },
      { name: 'capacity', description: 'Мощности и слоты' },
      { name: 'recommendations', description: 'Движок рекомендаций и решения человека' },
      { name: 'outreach', description: 'Обзвон пациентов' },
      { name: 'audit', description: 'Журнал аудита' },
      { name: 'model', description: 'Паспорт модели и качество данных' },
      { name: 'admin', description: 'Служебные операции демо-стенда' },
      { name: 'intelligence', description: 'Тепловая карта, отклонения (robust z-score), лента рекомендаций' },
      { name: 'demand', description: 'Неудовлетворённый спрос' },
      { name: 'patient', description: 'Демо-канал пациента и очередь запросов сотрудника' },
    ],
    paths: {
      '/health': {
        get: {
          tags: ['system'],
          summary: 'Состояние сервиса, БД и ML-артефактов',
          responses: responses({
            type: 'object',
            properties: {
              status: { type: 'string', enum: ['ok', 'degraded'] },
              database: { type: 'object' },
              ml: { type: 'object' },
              rows: { type: 'object' },
            },
          }),
        },
      },
      '/meta': {
        get: {
          tags: ['system'],
          summary: 'Справочники и паспорт сервиса: филиалы, специальности, роли, лимиты',
          responses: responses({ type: 'object' }),
        },
      },
      '/openapi.json': {
        get: {
          tags: ['system'],
          summary: 'Эта спецификация в формате OpenAPI 3.1',
          responses: responses({ type: 'object' }),
        },
      },
      '/dashboard/summary': {
        get: {
          tags: ['dashboard'],
          summary: 'KPI, динамика, загрузка, очередь и риск-обзор за период',
          parameters: [...filterParams, { name: 'period', in: 'query', schema: { type: 'string', enum: ['today', '7d', '30d', '90d', 'custom'] } }],
          responses: responses({
            type: 'object',
            properties: {
              kpis: { type: 'object' },
              daily: { type: 'array' },
              branches: { type: 'array' },
              specialties: { type: 'array' },
              risk_overview: { type: 'object' },
            },
          }),
        },
      },
      '/appointments': {
        get: {
          tags: ['appointments'],
          summary: 'Реестр записей с серверной пагинацией, фильтрами и риском',
          parameters: [
            ...filterParams,
            ...pageParams,
            { name: 'scope', in: 'query', schema: { type: 'string', enum: ['upcoming', 'history', 'all'], default: 'all' } },
            { name: 'risk', in: 'query', schema: { type: 'string', enum: ['low', 'medium', 'high', 'all'] } },
            { name: 'status', in: 'query', schema: { type: 'string' } },
            { name: 'sort', in: 'query', schema: { type: 'string', enum: ['start_asc', 'start_desc', 'risk_desc', 'risk_asc'] } },
            { name: 'q', in: 'query', schema: { type: 'string' }, description: 'Поиск по ID записи или пациенту' },
          ],
          responses: responses({
            type: 'object',
            properties: {
              items: { type: 'array' },
              pagination: {
                type: 'object',
                properties: {
                  page: { type: 'integer' },
                  pageSize: { type: 'integer' },
                  total: { type: 'integer' },
                  pages: { type: 'integer' },
                },
              },
              summary: { type: 'object' },
            },
          }),
        },
      },
      '/appointments/{id}': {
        get: {
          tags: ['appointments'],
          summary: 'Карточка записи с историей пациента',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: responses({ type: 'object' }),
        },
      },
      '/appointments/{id}/risk': {
        get: {
          tags: ['appointments'],
          summary: 'Риск неявки: вероятность, категория, объясняющие факторы',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: responses({
            type: 'object',
            properties: {
              available: { type: 'boolean' },
              probability: { type: 'number', minimum: 0, maximum: 1 },
              level: { type: 'string', enum: ['low', 'medium', 'high'] },
              threshold: { type: 'number' },
              factors: { type: 'array' },
              model_version: { type: 'string' },
              inference_ms: { type: 'number' },
            },
          }),
        },
      },
      '/forecasts/demand': {
        get: {
          tags: ['forecast'],
          summary: 'Прогноз спроса на 7 дней против сезонного baseline',
          parameters: [
            ...filterParams,
            { name: 'group', in: 'query', schema: { type: 'string', enum: ['branch', 'specialty'] }, description: 'Разрез детализации' },
          ],
          responses: responses({
            type: 'object',
            properties: {
              forecast: { type: 'array' },
              history: { type: 'array' },
              metrics: { type: 'object' },
              accuracy: { type: 'object' },
              breakdown: { type: 'array' },
            },
          }),
        },
      },
      '/capacity': {
        get: {
          tags: ['capacity'],
          summary: 'Загрузка врачей, кабинетов, специальностей и свободные слоты',
          parameters: filterParams,
          responses: responses({
            type: 'object',
            properties: {
              days: { type: 'array', items: { type: 'string' } },
              heatmap: { type: 'array' },
              rooms: { type: 'array' },
              free_windows: { type: 'array' },
              by_specialty: { type: 'array' },
              summary: { type: 'object' },
            },
          }),
        },
      },
      '/recommendations': {
        get: {
          tags: ['recommendations'],
          summary: 'Список рекомендаций с проверкой ограничений и эффектом',
          parameters: [
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['pending', 'accepted', 'rejected', 'expired', 'all'], default: 'pending' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100, default: 60 } },
          ],
          responses: responses({
            type: 'object',
            properties: {
              items: { type: 'array', items: recommendationSchema },
              counts: { type: 'object' },
              stats: { type: 'object' },
            },
          }),
        },
      },
      '/recommendations/generate': {
        post: {
          tags: ['recommendations'],
          summary: 'Сформировать пачку предложений (ничего не меняет в расписании)',
          parameters: [roleHeader],
          requestBody: jsonBody({
            type: 'object',
            properties: {
              limit: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
              branch: { type: 'string' },
              specialty: { type: 'string' },
            },
          }),
          responses: responses({
            type: 'object',
            properties: {
              created: { type: 'integer' },
              scanned: { type: 'object' },
              items: { type: 'array', items: recommendationSchema },
            },
          }, '201'),
        },
      },
      '/recommendations/{id}/decision': {
        post: {
          tags: ['recommendations'],
          summary: 'Подтвердить или отклонить рекомендацию (создаёт запись и событие аудита)',
          parameters: [roleHeader, { name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonBody({
            type: 'object',
            required: ['action', 'reason_code'],
            properties: {
              action: { type: 'string', enum: ['accept', 'reject'] },
              reason_code: { type: 'string', example: 'confirmed_by_phone' },
              reason: { type: 'string', maxLength: 400 },
            },
          }),
          responses: responses({
            type: 'object',
            properties: {
              status: { type: 'string' },
              appointment_id: { type: 'string' },
              audit_event_id: { type: 'string' },
              message: { type: 'string' },
            },
          }),
        },
      },
      '/recommendations/summary': {
        post: {
          tags: ['recommendations'],
          summary: 'Короткая сводка для руководителя по текущей очереди',
          requestBody: jsonBody({ type: 'object' }, 'Пустое тело'),
          responses: responses({
            type: 'object',
            properties: {
              summary: { type: 'string' },
              source: { type: 'string', enum: ['deterministic'] },
            },
          }),
        },
      },
      '/outreach': {
        get: {
          tags: ['outreach'],
          summary: 'Приоритизированный список обзвона и задачи',
          parameters: [...filterParams, { name: 'unconfirmed', in: 'query', schema: { type: 'boolean' } }],
          responses: responses({ type: 'object' }),
        },
        post: {
          tags: ['outreach'],
          summary: 'Создать задачи на обзвон',
          parameters: [roleHeader],
          requestBody: jsonBody({
            type: 'object',
            required: ['appointment_ids'],
            properties: { appointment_ids: { type: 'array', items: { type: 'string' }, maxItems: 100 } },
          }),
          responses: responses({ type: 'object' }, '201'),
        },
        patch: {
          tags: ['outreach'],
          summary: 'Закрыть задачу обзвона с результатом звонка',
          parameters: [roleHeader],
          requestBody: jsonBody({
            type: 'object',
            required: ['task_id', 'status'],
            properties: {
              task_id: { type: 'string' },
              status: { type: 'string', enum: ['done', 'skipped'] },
              outcome: { type: 'string', enum: ['confirmed', 'no_answer', 'refused'] },
              note: { type: 'string', maxLength: 400 },
            },
          }),
          responses: responses({ type: 'object' }),
        },
      },
      '/audit': {
        get: {
          tags: ['audit'],
          summary: 'Неизменяемый журнал решений',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 200, default: 100 } },
            { name: 'action', in: 'query', schema: { type: 'string' } },
            { name: 'role', in: 'query', schema: { type: 'string' } },
          ],
          responses: responses({
            type: 'object',
            properties: { items: { type: 'array' }, stats: { type: 'object' }, total: { type: 'integer' } },
          }),
        },
      },
      '/model/metrics': {
        get: {
          tags: ['model'],
          summary: 'Метрики ML, калибровка, срезы, протокол валидации, качество данных',
          responses: responses({ type: 'object' }),
        },
      },
      '/data-quality': {
        get: {
          tags: ['model'],
          summary: 'Живые проверки целостности данных',
          responses: responses({ type: 'object' }),
        },
      },
      '/waitlist': {
        get: {
          tags: ['recommendations'],
          summary: 'Лист ожидания с приоритетами FIFO',
          responses: responses({ type: 'object' }),
        },
      },
      '/export': {
        get: {
          tags: ['data'],
          summary: 'Полная выгрузка среза в CSV (не только текущая страница)',
          description:
            'Возвращает файл text/csv (UTF-8 BOM, разделитель «;», CRLF) с Content-Disposition. ' +
            'Заголовки X-Export-Rows и X-Export-Columns позволяют проверить объём без разбора CSV.',
          parameters: [
            {
              name: 'entity',
              in: 'query',
              required: false,
              description: 'Что выгружаем',
              schema: { type: 'string', enum: ['appointments', 'waitlist', 'recommendations', 'audit'], default: 'appointments' },
            },
            ...filterParams,
          ],
          responses: {
            200: {
              description: 'CSV-файл (UTF-8 BOM, разделитель «;», перенос CRLF)',
              content: { 'text/csv': { schema: { type: 'string' } } },
            },
            400: {
              description: 'Неизвестный entity или некорректные фильтры',
              content: { 'application/json': { schema: errorEnvelope } },
            },
          },
        },
      },
      '/search': {
        get: {
          tags: ['navigation'],
          summary: 'Единый поиск по платформе (питает командную палитру ⌘K)',
          description:
            'Ищет экраны, действия, записи, заявки листа ожидания, рекомендации, филиалы и ' +
            'специальности. Пустой q отдаёт «быстрый переход». Каждый результат содержит готовую ссылку.',
          parameters: [
            {
              name: 'q',
              in: 'query',
              required: false,
              description: 'Строка поиска (номер записи, пациента, заявки, название экрана)',
              schema: { type: 'string', maxLength: 64 },
            },
          ],
          responses: responses({ type: 'object' }),
        },
      },
      '/simulate': {
        post: {
          tags: ['decisions'],
          summary: 'Симулятор сценариев: что если охватить напоминанием N % записей',
          description:
            'Детерминированный расчёт ожидаемого потока теми же коэффициентами модели, что и прогноз ' +
            'неявки. Ничего не меняет в базе. Возвращает базовый и планируемый сценарий по дням, ' +
            'эффект в визитах и минутах, обслуживание листа ожидания и риск перегрузки.',
          parameters: [...filterParams],
          requestBody: jsonBody(
            {
              type: 'object',
              properties: {
                reminders_pct: { type: 'integer', minimum: 0, maximum: 100, default: 0 },
                overbooking_pct: { type: 'integer', minimum: 0, maximum: 20, default: 0 },
                extra_shifts: { type: 'integer', minimum: 0, maximum: 10, default: 0 },
                target: { type: 'string', enum: ['high_risk', 'unconfirmed'], default: 'high_risk' },
              },
            },
            'Пустое тело = базовый сценарий',
          ),
          responses: responses({ type: 'object' }),
        },
      },
      '/simulate/whatif': {
        post: {
          tags: ['decisions'],
          summary: 'Сценарная модель мощности: BEFORE / AFTER',
          description:
            'Рычаги: рабочее время, число записей, доля неявок, восстановление слотов, ресурсы (кабинеты), цена визита. ' +
            'Мощность = min(врачи, кабинеты), овербукинг не допускается, восстановление ограничено листом ожидания. ' +
            'Цена — допущение руководителя. Ничего не меняет в базе; ответ содержит допущения и предупреждения.',
          parameters: [...filterParams],
          requestBody: jsonBody(
            {
              type: 'object',
              properties: {
                work_time_pct: { type: 'number', minimum: -30, maximum: 30, default: 0 },
                appointments_pct: { type: 'number', minimum: -30, maximum: 50, default: 0 },
                no_show_pct: { type: 'number', minimum: 0, maximum: 60, description: 'По умолчанию — фактическая доля за 28 дней' },
                recovery_pct: { type: 'number', minimum: 0, maximum: 100, default: 0 },
                resources_pct: { type: 'number', minimum: -30, maximum: 50, default: 0 },
                price_per_visit: { type: 'number', minimum: 0, maximum: 1000000 },
              },
            },
            'Пустое тело = базовый сценарий',
          ),
          responses: responses({ type: 'object' }),
        },
      },
      '/intelligence/heatmap': {
        get: {
          tags: ['intelligence'],
          summary: 'Тепловая карта загрузки «день недели × час»',
          description:
            'Нагрузка и мощность в одних единицах (врачебные минуты). Режимы: actual — состоявшиеся визиты за 28 дней; ' +
            'planned — записи на 7 дней; forecast — прогноз спроса на 7 дней. Режимы не смешиваются.',
          parameters: [{ name: 'mode', in: 'query', required: false, schema: { type: 'string', enum: ['actual', 'planned', 'forecast'], default: 'planned' } }, ...filterParams],
          responses: responses({ type: 'object' }),
        },
      },
      '/intelligence/anomalies': {
        get: {
          tags: ['intelligence'],
          summary: 'Отклонения по robust z-score (медиана/MAD) за последние 14 дней',
          description:
            'Объём записей (к тому же дню недели), доля отмен и неявок (к 28 предыдущим дням). Обработаны MAD = 0, малая выборка и отсутствие данных; ' +
            'каждое отклонение содержит числовое обоснование.',
          parameters: [...filterParams],
          responses: responses({ type: 'object' }),
        },
      },
      '/intelligence/assistant': {
        get: {
          tags: ['intelligence'],
          summary: 'Лента управленческих рекомендаций (детерминированная, без LLM)',
          description: 'Проблема, данные, объяснение, действие, ожидаемый эффект и ограничения для каждой карточки.',
          parameters: [...filterParams],
          responses: responses({ type: 'object' }),
        },
      },
      '/unmet-demand': {
        get: {
          tags: ['demand'],
          summary: 'Зарегистрированный неудовлетворённый спрос против свободной мощности',
          description: 'Только зарегистрированные обращения — нижняя граница спроса. Для каждого — вердикт: дефицит мощности, разрыв процесса или альтернатива.',
          parameters: [{ name: 'status', in: 'query', required: false, schema: { type: 'string', enum: ['open', 'converted', 'withdrawn', 'all'] } }, ...filterParams],
          responses: responses({ type: 'object' }),
        },
        post: {
          tags: ['demand'],
          summary: 'Зарегистрировать обращение (с защитой от дублей)',
          parameters: [roleHeader],
          requestBody: jsonBody({
            type: 'object',
            required: ['patient_ref', 'specialty', 'branch_id', 'preferred_period', 'preferred_from', 'preferred_to', 'required_duration_minutes', 'reason_code', 'accepts_alternative'],
            properties: {
              patient_ref: { type: 'string', example: 'PAT-00458' },
              specialty: { type: 'string', example: 'therapy' },
              branch_id: { type: 'string', nullable: true },
              preferred_period: { type: 'string', enum: ['morning', 'afternoon', 'any'] },
              preferred_from: { type: 'string', example: '2026-12-09' },
              preferred_to: { type: 'string', example: '2026-12-11' },
              required_duration_minutes: { type: 'integer', minimum: 10, maximum: 120 },
              reason_code: { type: 'string', example: 'no_free_slot' },
              accepts_alternative: { type: 'boolean' },
            },
          }),
          responses: responses({ type: 'object' }, '201'),
        },
      },
      '/unmet-demand/{id}/convert': {
        post: {
          tags: ['demand'],
          summary: 'Перевести обращение в лист ожидания (FIFO сохраняется)',
          parameters: [roleHeader, { name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: responses({ type: 'object' }),
        },
      },
      '/unmet-demand/{id}/withdraw': {
        post: {
          tags: ['demand'],
          summary: 'Пациент отозвал обращение',
          parameters: [roleHeader, { name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: responses({ type: 'object' }),
        },
      },
      '/patient/samples': {
        get: { tags: ['patient'], summary: 'Синтетические пациенты для быстрого входа в демо-канал', responses: responses({ type: 'object' }) },
      },
      '/patient/{ref}': {
        get: {
          tags: ['patient'],
          summary: 'Пациентский канал: визиты, предложения, лист ожидания',
          parameters: [{ name: 'ref', in: 'path', required: true, schema: { type: 'string', example: 'PAT-00122' } }],
          responses: responses({ type: 'object' }),
        },
      },
      '/patient/appointments/{id}/confirm': {
        post: {
          tags: ['patient'],
          summary: 'Пациент подтверждает визит (идемпотентно)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonBody({ type: 'object', required: ['patient_ref'], properties: { patient_ref: { type: 'string' } } }),
          responses: responses({ type: 'object' }),
        },
      },
      '/patient/appointments/{id}/request': {
        post: {
          tags: ['patient'],
          summary: 'Запрос отмены или переноса (расписание не меняется до решения сотрудника)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonBody({
            type: 'object',
            required: ['patient_ref', 'type'],
            properties: { patient_ref: { type: 'string' }, type: { type: 'string', enum: ['cancel', 'reschedule'] }, note: { type: 'string', maxLength: 300 } },
          }),
          responses: responses({ type: 'object' }, '201'),
        },
      },
      '/patient/offers/{id}': {
        post: {
          tags: ['patient'],
          summary: 'Пациент принимает или отклоняет предложенный слот (согласие)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonBody({
            type: 'object',
            required: ['patient_ref', 'answer'],
            properties: { patient_ref: { type: 'string' }, answer: { type: 'string', enum: ['accept', 'decline'] } },
          }),
          responses: responses({ type: 'object' }),
        },
      },
      '/patient-requests': {
        get: {
          tags: ['patient'],
          summary: 'Очередь запросов пациентов для сотрудника',
          parameters: [roleHeader, { name: 'status', in: 'query', required: false, schema: { type: 'string', enum: ['pending', 'approved', 'declined', 'all'] } }],
          responses: responses({ type: 'object' }),
        },
      },
      '/patient-requests/{id}/decision': {
        post: {
          tags: ['patient'],
          summary: 'Применить или отклонить запрос пациента (отмена освобождает слот и запускает поиск кандидата)',
          parameters: [roleHeader, { name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: jsonBody({ type: 'object', required: ['action'], properties: { action: { type: 'string', enum: ['approve', 'decline'] }, note: { type: 'string' } } }),
          responses: responses({ type: 'object' }),
        },
      },
      '/plan/capacity': {
        get: {
          tags: ['decisions'],
          summary: 'План смен: спрос в минутах против мощности на 7 дней',
          description:
            'Сводит прогноз спроса с реальными сменами и открытыми слотами. Две оси дефицита: ' +
            'минуты врачей (нужны смены) и свободные слоты (нужно открыть окна под запись). ' +
            'Возвращает разбивку по дням и специальностям, допущения и ограничения.',
          parameters: [
            {
              name: 'days',
              in: 'query',
              required: false,
              description: 'Горизонт плана; поддерживается только 7 дней (иное значение → 400)',
              schema: { type: 'integer', enum: [7], default: 7 },
            },
            ...filterParams,
          ],
          responses: responses({ type: 'object' }),
        },
      },
      '/report/weekly': {
        get: {
          tags: ['report'],
          summary: 'Операционный отчёт недели для руководителя (данные для печати/PDF)',
          description:
            'Поток за 7 дней, риск неявок, прогноз спроса, решения по рекомендациям, качество данных, ' +
            'паспорт модели и список действий. Текст «главное за неделю» — детерминированный суммаризатор.',
          parameters: [...filterParams],
          responses: responses({ type: 'object' }),
        },
      },
      '/admin/seed': {
        post: {
          tags: ['admin'],
          summary: 'Перегенерация синтетического датасета (идемпотентно, seed=42)',
          parameters: [roleHeader],
          requestBody: jsonBody({ type: 'object', properties: { force: { type: 'boolean' } } }, 'Пустое тело'),
          responses: responses({ type: 'object' }),
        },
      },
      '/admin/ml': {
        post: {
          tags: ['admin'],
          summary: 'Включить/отключить ML для демонстрации graceful degradation',
          parameters: [roleHeader],
          requestBody: jsonBody({
            type: 'object',
            required: ['enabled'],
            properties: { enabled: { type: 'boolean' } },
          }),
          responses: responses({ type: 'object' }),
        },
      },
    },
  } as const;
}

export type ApiSpec = ReturnType<typeof buildOpenApiSpec>;
