/**
 * Защита от одновременного доступа к встроенной БД.
 *
 * PGlite — это Postgres, скомпилированный в WASM и работающий **в процессе** приложения:
 * каталог `.pgdata` не рассчитан на два открывающих его процесса. Если запустить CLI-скрипт
 * (`npm run seed`, экспорт фикстур) при работающем dev-сервере, каталог будет повреждён и
 * приложение начнёт отвечать `PGlite failed to initialize properly`.
 *
 * Поэтому все скрипты, обращающиеся к БД напрямую, сначала проверяют, не занят ли порт
 * приложения, и просят остановить сервер (`bash scripts/devctl.sh stop`).
 * Обойти проверку можно только осознанно: `MEDFLOW_ALLOW_CONCURRENT_DB=1` (например, когда
 * DATABASE_URL указывает на внешний PostgreSQL — тогда ограничение не действует).
 */

const PORT = Number(process.env.PORT ?? 3000);
const HEALTH_URL = process.env.MEDFLOW_HEALTH_URL ?? `http://localhost:${PORT}/api/v1/health`;

export async function assertNoDevServer(): Promise<void> {
  if (process.env.MEDFLOW_ALLOW_CONCURRENT_DB === '1') return;
  // Внешний PostgreSQL выдерживает параллельные подключения — проверка не нужна.
  if (process.env.DATABASE_URL && process.env.MEDFLOW_DB_DRIVER === 'postgres') return;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  let busy = false;
  try {
    const response = await fetch(HEALTH_URL, { signal: controller.signal });
    busy = response.ok || response.status < 500;
  } catch {
    busy = false;
  } finally {
    clearTimeout(timer);
  }

  if (!busy) return;

  console.error(
    [
      '',
      '[db] Отказано: приложение уже использует встроенную БД (PGlite).',
      '     PGlite — однопроцессный: второй процесс повредит .pgdata.',
      '',
      '     Остановите сервер и повторите:',
      '       bash scripts/devctl.sh stop',
      '       npm run <команда>',
      '',
      '     Если .pgdata уже повреждён (health отвечает 500 «PGlite failed to initialize»):',
      '       bash scripts/devctl.sh recover    # пересоздаст БД из детерминированного датасета',
      '',
    ].join('\n'),
  );
  process.exit(1);
}
