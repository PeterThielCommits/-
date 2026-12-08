import { describe, expect, it } from 'vitest';
import { SEARCH_ACTIONS, SEARCH_SCREENS, type SearchItem } from '../src/core/search';

/**
 * Каталог поиска — это часть контракта палитры ⌘K: если здесь появится дубликат id или
 * битая ссылка, пользователь получит неработающий пункт. Проверяем инварианты каталога.
 */

const ALL: SearchItem[] = [...SEARCH_ACTIONS, ...SEARCH_SCREENS];

describe('каталог поиска', () => {
  it('не содержит дубликатов идентификаторов', () => {
    const ids = ALL.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('все ссылки абсолютные и внутренние (или CSV-экспорт)', () => {
    for (const item of ALL) {
      expect(item.href.startsWith('/')).toBe(true);
      expect(item.href.startsWith('//')).toBe(false);
    }
  });

  it('у каждого пункта есть заголовок, подпись и ключевые слова', () => {
    for (const item of ALL) {
      expect(item.title.length).toBeGreaterThan(2);
      expect(item.subtitle.length).toBeGreaterThan(2);
      expect((item.keywords ?? '').length).toBeGreaterThan(2);
    }
  });

  it('экраны ведут на реальные маршруты приложения', () => {
    const routes = ['/', '/appointments', '/forecast', '/capacity', '/plan', '/intelligence', '/demand', '/patient', '/recommendations', '/outreach', '/simulator', '/report', '/audit', '/model', '/docs'];
    for (const screen of SEARCH_SCREENS) {
      expect(routes).toContain(screen.href);
    }
  });

  it('в каталоге есть все ключевые сценарии демо', () => {
    const hrefs = ALL.map((item) => item.href);
    expect(hrefs).toContain('/simulator');
    expect(hrefs).toContain('/report');
    expect(hrefs).toContain('/audit');
    expect(hrefs.some((href) => href.startsWith('/api/v1/export'))).toBe(true);
  });
});
