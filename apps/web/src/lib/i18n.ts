/**
 * Lightweight RU/KZ localisation for the interface chrome.
 * Data labels (branch/doctor names) come from the database in both languages;
 * specialist terminology is translated here.
 */

export type Lang = 'ru' | 'kz';

type Dict = Record<string, string>;

const ru: Dict = {
  'app.tagline': 'Операционная платформа амбулаторной сети',
  'nav.overview': 'Обзор',
  'nav.appointments': 'Записи и риски',
  'nav.forecast': 'Прогноз на 7 дней',
  'nav.capacity': 'Мощность и слоты',
  'nav.recommendations': 'Рекомендации',
  'nav.outreach': 'Обзвон пациентов',
  'nav.audit': 'Журнал аудита',
  'nav.model': 'Статус модели',
  'nav.docs': 'API-контракт',
  'nav.simulator': 'Сценарии недели',
  'nav.plan': 'План смен',
  'nav.intelligence': 'Аналитика мощности',
  'nav.demand': 'Неудовлетворённый спрос',
  'nav.patient': 'Подтверждения пациентов',
  'nav.report': 'Отчёт недели',
  'nav.section.operations': 'Операции',
  'nav.section.decisions': 'Решения',
  'nav.section.governance': 'Управление и прозрачность',
  'common.branch': 'Филиал',
  'common.specialty': 'Специальность',
  'common.period': 'Период',
  'common.all': 'Все филиалы',
  'common.allSpecialties': 'Все специальности',
  'common.reset': 'Сбросить',
  'common.refresh': 'Обновить',
  'common.loading': 'Загрузка…',
  'common.risk': 'Риск неявки',
  'common.confirm': 'Подтвердить',
  'common.reject': 'Отклонить',
  'common.cancel': 'Отмена',
  'common.reason': 'Причина',
  'common.close': 'Закрыть',
  'common.role': 'Роль',
  'common.language': 'Язык',
  'common.demoSnapshot': 'Демо-срез',
  'common.syntheticData': 'Синтетические данные',
  'common.noPersonalData': 'Без персональных данных',
  'risk.unavailable': 'Прогноз недоступен',
  'risk.disclaimer':
    'Прогноз носит вероятностный характер. Он не является медицинским заключением и не может служить основанием для отказа в помощи.',
  'kpi.loading': 'Считаем показатели…',
  'apply': 'Применить',
  'period.7d': '7 дней',
  'period.14d': '14 дней',
  'period.30d': '30 дней',
  'period.all': 'Весь период',
};

const kz: Dict = {
  'app.tagline': 'Амбулаториялық желінің операциялық платформасы',
  'nav.overview': 'Шолу',
  'nav.appointments': 'Жазбалар мен тәуекел',
  'nav.forecast': '7 күндік болжам',
  'nav.capacity': 'Қуат және слоттар',
  'nav.recommendations': 'Ұсыныстар',
  'nav.outreach': 'Пациенттерге қоңырау',
  'nav.audit': 'Аудит журналы',
  'nav.model': 'Модель мәртебесі',
  'nav.simulator': 'Апта сценарийлері',
  'nav.plan': 'Ауысым жоспары',
  'nav.intelligence': 'Қуат талдауы',
  'nav.demand': 'Қанағаттандырылмаған сұраныс',
  'nav.patient': 'Пациент растаулары',
  'nav.report': 'Апталық есеп',
  'nav.docs': 'API-шарт',
  'nav.section.operations': 'Операциялар',
  'nav.section.decisions': 'Шешімдер',
  'nav.section.governance': 'Басқару және ашықтық',
  'common.branch': 'Филиал',
  'common.specialty': 'Мамандық',
  'common.period': 'Кезең',
  'common.all': 'Барлық филиалдар',
  'common.allSpecialties': 'Барлық мамандықтар',
  'common.reset': 'Тазарту',
  'common.refresh': 'Жаңарту',
  'common.loading': 'Жүктелуде…',
  'common.risk': 'Келмеу тәуекелі',
  'common.confirm': 'Растау',
  'common.reject': 'Қабылдамау',
  'common.cancel': 'Болдырмау',
  'common.reason': 'Себеп',
  'common.close': 'Жабу',
  'common.role': 'Рөл',
  'common.language': 'Тіл',
  'common.demoSnapshot': 'Демо-кесінді',
  'common.syntheticData': 'Синтетикалық деректер',
  'common.noPersonalData': 'Жеке деректер жоқ',
  'risk.unavailable': 'Болжам қолжетімсіз',
  'risk.disclaimer':
    'Болжам ықтималдық сипатта. Ол медициналық қорытынды емес және көмектен бас тартуға негіз бола алмайды.',
  'kpi.loading': 'Көрсеткіштер есептелуде…',
  'apply': 'Қолдану',
  'period.7d': '7 күн',
  'period.14d': '14 күн',
  'period.30d': '30 күн',
  'period.all': 'Барлық кезең',
};

const dictionaries: Record<Lang, Dict> = { ru, kz };

export const LANGUAGES: Array<{ code: Lang; label: string; short: string }> = [
  { code: 'ru', label: 'Русский', short: 'RU' },
  { code: 'kz', label: 'Қазақша', short: 'KZ' },
];

export function translate(lang: Lang, key: string, fallback?: string): string {
  return dictionaries[lang]?.[key] ?? ru[key] ?? fallback ?? key;
}
