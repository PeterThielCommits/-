'use client';

/**
 * Гид по продукту: 6 шагов, каждый — «зачем это и что нажать».
 *
 * Зачем нужен в продукте, а не только в презентации: новый координатор входит в систему и за
 * минуту понимает, где риск, где рекомендации и почему ничего не меняется без подтверждения.
 * Запускается автоматически при первом визите (один раз), позже — кнопкой «Гид».
 */

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button, cn } from './ui';

const SEEN_KEY = 'medflow.tour.v2';

interface Step {
  title: string;
  body: string;
  note?: string;
  href?: string;
  action?: string;
}

const STEPS: Step[] = [
  {
    title: 'Данные и фильтры',
    body: 'Все цифры считаются из базы на вашем срезе: филиал, специальность, период. Фильтры живут в адресе страницы, поэтому ссылку на срез можно отправить коллеге, а «Представления» сохраняют частые наборы в один клик.',
    note: 'Дата и время на экране — демонстрационный срез, а не системные часы.',
    href: '/',
    action: 'Открыть обзор',
  },
  {
    title: 'Риск неявки с объяснением',
    body: 'Каждая будущая запись получает вероятность неявки и категорию. Факторы показаны человеческим языком: сколько было неявок, какой срок записи, отправлено ли напоминание. Сумма вкладов равна логиту — это точный расчёт, а не приближение.',
    note: 'Прогноз — только для приоритизации обзвона. Отказ в помощи на его основе недопустим.',
    href: '/appointments?scope=upcoming&risk=high',
    action: 'Показать рискованные записи',
  },
  {
    title: 'Прогноз спроса на 7 дней',
    body: 'История и прогноз разделены явно. Точность показана честно: WAPE выбранной модели против baseline на бэктесте, таблица «факт против прогноза» по дням.',
    href: '/forecast',
    action: 'Открыть прогноз',
  },
  {
    title: 'Рекомендации и человек в контуре',
    body: 'Движок подбирает пары «заявка листа ожидания ↔ свободный слот» и проверяет девять ограничений: специальность, филиал, длительность, смена, конфликты врача, кабинета и пациента. Пока вы не подтвердите — в расписании ничего не меняется.',
    note: 'Подтверждение требует причины и попадает в неизменяемый аудит.',
    href: '/recommendations',
    action: 'Открыть рекомендации',
  },
  {
    title: 'Сценарии недели',
    body: 'Песочница решений: охват напоминанием, перебронирование, дополнительные смены. Результат считается теми же коэффициентами модели, что и прогноз неявки, и подписан как оценка, а не гарантия.',
    href: '/simulator',
    action: 'Открыть симулятор',
  },
  {
    title: 'Прозрачность и аудит',
    body: 'Журнал фиксирует роль, причину, объект и контекст каждого решения. В API нет операций изменения или удаления. Если ML отключить, платформа честно покажет «Прогноз недоступен» вместо выдуманных чисел.',
    href: '/audit',
    action: 'Открыть журнал',
  },
];

export function DemoTour() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Автозапуск: только один раз в браузере и только если пользователь не отказался.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (window.localStorage.getItem(SEEN_KEY) === 'seen') return;
    } catch {
      return;
    }
    const timer = setTimeout(() => setOpen(true), 900);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
      if (event.key === 'ArrowRight') setStep((value) => Math.min(STEPS.length - 1, value + 1));
      if (event.key === 'ArrowLeft') setStep((value) => Math.max(0, value - 1));
    };
    document.addEventListener('keydown', onKey);
    const timer = setTimeout(() => dialogRef.current?.focus(), 30);
    return () => {
      document.removeEventListener('keydown', onKey);
      clearTimeout(timer);
    };
  }, [open]);

  const markSeen = () => {
    try {
      window.localStorage.setItem(SEEN_KEY, 'seen');
    } catch {
      /* игнорируем */
    }
  };

  const close = () => {
    setOpen(false);
    markSeen();
  };

  const current = STEPS[step];

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setStep(0);
          setOpen(true);
        }}
        className="rounded-lg border border-line bg-surface px-2 py-1.5 text-[11px] font-medium text-ink-soft hover:bg-slate-50"
        title="Короткий гид по продукту"
        aria-haspopup="dialog"
      >
        Гид
      </button>

      {open ? (
        <div className="fixed inset-0 z-[65] flex items-end justify-center bg-ink/30 px-3 pb-6 backdrop-blur-sm sm:items-center sm:pb-0">
          <button type="button" className="absolute inset-0 cursor-default" aria-label="Закрыть гид" onClick={close} tabIndex={-1} />
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="tour-title"
            tabIndex={-1}
            className="relative z-10 w-full max-w-lg rounded-xl border border-line bg-surface p-4 shadow-pop outline-none"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-brand-700">
                Гид · шаг {step + 1} из {STEPS.length}
              </p>
              <button
                type="button"
                onClick={close}
                className="rounded-md p-1 text-ink-muted hover:bg-slate-100"
                aria-label="Закрыть гид"
              >
                ×
              </button>
            </div>

            <h2 id="tour-title" className="mt-1.5 text-lg font-semibold tracking-tight text-ink">
              {current.title}
            </h2>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-muted">{current.body}</p>
            {current.note ? (
              <p className="mt-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-ink-soft">
                {current.note}
              </p>
            ) : null}

            <div className="mt-3 flex items-center gap-1.5" aria-hidden>
              {STEPS.map((item, index) => (
                <span
                  key={item.title}
                  className={cn(
                    'h-1.5 rounded-full transition-all',
                    index === step ? 'w-5 bg-brand-600' : index < step ? 'w-1.5 bg-brand-300' : 'w-1.5 bg-slate-200',
                  )}
                />
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {current.href ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    close();
                    router.push(current.href!);
                  }}
                >
                  {current.action ?? 'Перейти'}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setStep((value) => Math.max(0, value - 1))}
                disabled={step === 0}
              >
                Назад
              </Button>
              {step < STEPS.length - 1 ? (
                <Button variant="secondary" size="sm" onClick={() => setStep((value) => value + 1)}>
                  Далее
                </Button>
              ) : (
                <Button variant="success" size="sm" onClick={close}>
                  Понятно
                </Button>
              )}
              <Link
                href="/docs"
                onClick={close}
                className="ml-auto text-[10.5px] text-ink-faint underline-offset-2 hover:text-ink hover:underline"
              >
                API-контракт
              </Link>
            </div>

            <p className="mt-2 text-[10px] text-ink-faint">
              Гид больше не появится автоматически. Открыть снова — кнопка «Гид» в шапке.
            </p>
          </div>
        </div>
      ) : null}
    </>
  );
}
