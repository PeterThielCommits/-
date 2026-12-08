import { parseFilters } from '@/core/filters';
import { exportWithContext, parseExportEntity } from '@/core/export';
import { getClinicContext } from '@/core/context';
import { ApiError, apiMeta } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/export?entity=appointments|waitlist|recommendations|audit&branch=&specialty=&from=&to=
 *
 * Полная выгрузка текущего среза в CSV (не только текущая страница). Отдаётся файлом с
 * `Content-Disposition: attachment`, поэтому работает и как ссылка «Скачать CSV» в UI.
 * Заголовки `X-Export-Rows` / `X-Export-Columns` позволяют проверить выгрузку без парсинга CSV.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const entity = parseExportEntity(url.searchParams.get('entity'));
    if (!entity) {
      throw new ApiError(
        'validation_error',
        'Неизвестный тип выгрузки. Допустимо: appointments, waitlist, recommendations, audit.',
        400,
        { allowed: ['appointments', 'waitlist', 'recommendations', 'audit'] },
      );
    }
    const ctx = await getClinicContext();
    const filters = parseFilters(url.searchParams, ctx);
    const result = await exportWithContext(entity, filters);
    const api = await apiMeta();

    return new Response(result.csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${result.filename}"`,
        'cache-control': 'no-store',
        'x-export-rows': String(result.rows),
        'x-export-columns': String(result.columns.length),
        'x-export-entity': result.entity,
        'x-api-version': api.api_version,
        'x-dataset-version': api.dataset_version,
      },
    });
  } catch (error) {
    const apiError =
      error instanceof ApiError
        ? error
        : new ApiError('internal_error', 'Не удалось сформировать выгрузку.', 500);
    return new Response(
      JSON.stringify({ error: { code: apiError.code, message: apiError.message, details: apiError.details } }),
      { status: apiError.status, headers: { 'content-type': 'application/json; charset=utf-8' } },
    );
  }
}
