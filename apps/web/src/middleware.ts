import { NextResponse, type NextRequest } from 'next/server';
import { SlidingWindowLimiter, WRITE_LIMIT, WRITE_WINDOW_MS } from './lib/rate-limit';

/**
 * Промышленный контур запросов: идентификатор запроса, защитные заголовки и лимит на мутации.
 *
 * Почему не строгий CSP и не X-Frame-Options: платформа демонстрирует приложение через
 * встроенное превью (iframe другого origin), а строгая политика кадров сломала бы демо.
 * Поэтому кадры разрешены осознанно, а всё остальное ужесточено; для боевого контура
 * добавляется CSP с nonce — это отмечено в README (§ Ограничения).
 *
 * Лимитер считает только запросы, меняющие состояние (POST/PATCH/PUT/DELETE) на маршрутах,
 * где это имеет смысл (симулятор, решения по рекомендациям, обзвон, админ). Чтение не
 * ограничивается: дашборд должен оставаться доступным даже во время «шторма» мутаций.
 */

const WRITE_PATTERNS: RegExp[] = [
  /^\/api\/v1\/simulate$/,
  /^\/api\/v1\/recommendations(\/.*)?$/,
  /^\/api\/v1\/outreach(\/.*)?$/,
  /^\/api\/v1\/admin(\/.*)?$/,
  // Пациентский канал открыт без входа (демо), поэтому его мутации обязаны быть под лимитом.
  /^\/api\/v1\/patient(\/.*)?$/,
  /^\/api\/v1\/patient-requests(\/.*)?$/,
  /^\/api\/v1\/unmet-demand(\/.*)?$/,
];

const limiter = new SlidingWindowLimiter(WRITE_LIMIT, WRITE_WINDOW_MS);

export function middleware(request: NextRequest) {
  const requestId =
    request.headers.get('x-request-id')?.slice(0, 64) || globalThis.crypto.randomUUID();
  const method = request.method.toUpperCase();
  const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const path = request.nextUrl.pathname;
  const matched = isWrite ? WRITE_PATTERNS.find((pattern) => pattern.test(path)) : undefined;
  const limited = Boolean(matched);

  const security: Record<string, string> = {
    'x-request-id': requestId,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    'x-dns-prefetch-control': 'off',
  };
  if (process.env.NODE_ENV === 'production') {
    security['strict-transport-security'] = 'max-age=31536000; includeSubDomains';
  }

  if (limited) {
    const forwarded = request.headers.get('x-forwarded-for') ?? request.headers.get('x-real-ip') ?? 'local';
    const client = forwarded.split(',')[0]!.trim() || 'local';
    // Ключ = клиент + семейство маршрутов: обзвон не съедает лимит симулятора,
    // а все решения по рекомендациям делят один честный лимит.
    const decision = limiter.consume(`${client}:${matched!.source}`, Date.now());

    const headers: Record<string, string> = {
      ...security,
      'x-ratelimit-limit': String(decision.limit),
      'x-ratelimit-remaining': String(decision.remaining),
      'x-ratelimit-reset': String(Math.ceil(decision.resetAtMs / 1000)),
    };

    if (!decision.allowed) {
      const retryAfter = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
      return NextResponse.json(
        {
          error: {
            code: 'rate_limited',
            message: `Слишком много изменяющих запросов. Повторите через ${retryAfter} с.`,
            request_id: requestId,
            retry_after_seconds: retryAfter,
          },
        },
        {
          status: 429,
          headers: { ...headers, 'retry-after': String(retryAfter), 'cache-control': 'no-store' },
        },
      );
    }

    const response = NextResponse.next();
    for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
    return response;
  }

  const response = NextResponse.next();
  for (const [key, value] of Object.entries(security)) response.headers.set(key, value);
  return response;
}

export const config = {
  // Статика Next и картинки не проходят через middleware — незачем тратить на них проверки.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
