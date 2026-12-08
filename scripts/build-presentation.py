"""Генератор презентации MEDFLOW INTELLIGENCE (10 слайдов, 16:9).

Запуск::

    .venv/bin/python scripts/build-presentation.py

Результат: `presentation.pptx` в корне репозитория. Текст слайдов синхронизирован с
`docs/presentation.md`; правки вносим здесь (текст), а не в бинарном файле — так презентация
воспроизводима и её можно пересобрать на любой машине.
"""

from __future__ import annotations

from pathlib import Path

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Emu, Inches, Pt

OUT = Path(__file__).resolve().parent.parent / "presentation.pptx"

TEAL = RGBColor(0x0F, 0x76, 0x6E)
TEAL_DARK = RGBColor(0x11, 0x3A, 0x36)
TEAL_SOFT = RGBColor(0xCC, 0xF2, 0xEC)
INK = RGBColor(0x1F, 0x29, 0x37)
MUTED = RGBColor(0x5B, 0x6B, 0x7A)
LINE = RGBColor(0xDC, 0xE5, 0xE3)
AMBER = RGBColor(0xB4, 0x53, 0x09)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
CANVAS = RGBColor(0xF7, 0xFA, 0xF9)

FONT = "Segoe UI"
W, H = Inches(13.333), Inches(7.5)
MARGIN = Inches(0.85)
CONTENT_W = W - 2 * MARGIN

prs = Presentation()
prs.slide_width, prs.slide_height = W, H
BLANK = prs.slide_layouts[6]


# ----------------------------------------------------------------- helpers ----
def textbox(slide, left, top, width, height, *, anchor=MSO_ANCHOR.TOP):
    box = slide.shapes.add_textbox(left, top, width, height)
    frame = box.text_frame
    frame.word_wrap = True
    frame.vertical_anchor = anchor
    frame.margin_left = frame.margin_right = 0
    frame.margin_top = frame.margin_bottom = 0
    return frame


def para(frame, text, *, size=18, bold=False, color=INK, space_before=0, space_after=8,
         align=PP_ALIGN.LEFT, first=False, line=1.15, italic=False):
    p = frame.paragraphs[0] if first else frame.add_paragraph()
    p.alignment = align
    p.space_before = Pt(space_before)
    p.space_after = Pt(space_after)
    p.line_spacing = line
    run = p.add_run()
    run.text = text
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.italic = italic
    run.font.color.rgb = color
    run.font.name = FONT
    return p


def rect(slide, left, top, width, height, *, fill, line=None, radius=False, line_w=1):
    from pptx.enum.shapes import MSO_SHAPE

    shape = slide.shapes.add_shape(
        MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE, left, top, width, height
    )
    shape.fill.solid()
    shape.fill.fore_color.rgb = fill
    if line is None:
        shape.line.fill.background()
    else:
        shape.line.color.rgb = line
        shape.line.width = Pt(line_w)
    shape.shadow.inherit = False
    if radius:
        shape.adjustments[0] = 0.08
    return shape


def base_slide(index: int, kicker: str, title: str, *, dark=False):
    slide = prs.slides.add_slide(BLANK)
    rect(slide, 0, 0, W, H, fill=TEAL_DARK if dark else CANVAS)
    if not dark:
        rect(slide, 0, 0, Inches(0.09), H, fill=TEAL)

    frame = textbox(slide, MARGIN, Inches(0.52), CONTENT_W, Inches(0.4))
    para(frame, kicker.upper(), size=11.5, bold=True, color=TEAL if not dark else TEAL_SOFT, first=True,
         space_after=0)

    frame = textbox(slide, MARGIN, Inches(0.92), CONTENT_W, Inches(0.95))
    para(frame, title, size=33 if len(title) < 46 else 28, bold=True,
         color=WHITE if dark else TEAL_DARK, first=True, space_after=0, line=1.0)

    footer = textbox(slide, MARGIN, H - Inches(0.62), CONTENT_W, Inches(0.3))
    p = footer.paragraphs[0]
    p.alignment = PP_ALIGN.RIGHT
    run = p.add_run()
    run.text = f"MEDFLOW INTELLIGENCE  ·  {index:02d}"
    run.font.size = Pt(9.5)
    run.font.name = FONT
    run.font.color.rgb = MUTED if not dark else RGBColor(0x6E, 0x8E, 0x88)

    if not dark:
        rect(slide, MARGIN, Inches(1.86), Inches(1.1), Inches(0.045), fill=TEAL)
    return slide


def bullets(slide, items, *, left=MARGIN, top=Inches(2.15), width=CONTENT_W, size=17, gap=10,
            bullet_color=TEAL, color=INK):
    frame = textbox(slide, left, top, width, H - top - Inches(0.7))
    first = True
    for item in items:
        if isinstance(item, tuple):
            head, detail = item
        else:
            head, detail = item, None
        p = frame.paragraphs[0] if first else frame.add_paragraph()
        first = False
        p.space_before = Pt(0)
        p.space_after = Pt(gap)
        p.line_spacing = 1.2
        mark = p.add_run()
        mark.text = "— "
        mark.font.size = Pt(size)
        mark.font.bold = True
        mark.font.color.rgb = bullet_color
        mark.font.name = FONT
        head_run = p.add_run()
        head_run.text = head
        head_run.font.size = Pt(size)
        head_run.font.bold = True
        head_run.font.color.rgb = color
        head_run.font.name = FONT
        if detail:
            detail_run = p.add_run()
            detail_run.text = f" {detail}"
            detail_run.font.size = Pt(size - 1)
            detail_run.font.color.rgb = MUTED
            detail_run.font.name = FONT
    return frame


def table(slide, rows, *, left=MARGIN, top=Inches(2.15), width=CONTENT_W, col_widths=None,
          font=13, header=True, row_height=Inches(0.38)):
    shape = slide.shapes.add_table(len(rows), len(rows[0]), left, top, width, row_height * len(rows))
    tbl = shape.table
    if col_widths:
        total = sum(col_widths)
        for idx, share in enumerate(col_widths):
            tbl.columns[idx].width = Emu(int(width * share / total))
    for r, row in enumerate(rows):
        tbl.rows[r].height = row_height
        for c, value in enumerate(row):
            cell = tbl.cell(r, c)
            cell.margin_left = Inches(0.12)
            cell.margin_right = Inches(0.08)
            cell.margin_top = Inches(0.04)
            cell.margin_bottom = Inches(0.04)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            cell.fill.solid()
            if header and r == 0:
                cell.fill.fore_color.rgb = TEAL
            else:
                cell.fill.fore_color.rgb = WHITE if r % 2 else RGBColor(0xF1, 0xF7, 0xF6)
            frame = cell.text_frame
            frame.word_wrap = True
            p = frame.paragraphs[0]
            p.alignment = PP_ALIGN.LEFT
            run = p.add_run()
            run.text = str(value)
            run.font.size = Pt(font)
            run.font.name = FONT
            run.font.bold = bool(header and r == 0)
            run.font.color.rgb = WHITE if (header and r == 0) else INK
    return tbl


def stat_cards(slide, cards, *, top=Inches(2.2), height=Inches(1.5), gap=Inches(0.22)):
    width = int((CONTENT_W - gap * (len(cards) - 1)) / len(cards))
    for idx, (value, label, note) in enumerate(cards):
        left = MARGIN + idx * (width + gap)
        rect(slide, left, top, width, height, fill=WHITE, line=LINE, radius=True)
        rect(slide, left, top, Inches(0.05), height, fill=TEAL)
        frame = textbox(slide, left + Inches(0.22), top + Inches(0.2), width - Inches(0.4), height - Inches(0.3))
        para(frame, value, size=27, bold=True, color=TEAL, first=True, space_after=2, line=1.0)
        para(frame, label, size=12.5, bold=True, color=INK, space_after=1)
        if note:
            para(frame, note, size=10.5, color=MUTED, space_after=0)


def callout(slide, text, *, top, left=MARGIN, width=CONTENT_W, height=Inches(0.95),
            fill=TEAL_SOFT, color=TEAL_DARK, size=15, bold=False):
    rect(slide, left, top, width, height, fill=fill, radius=True)
    frame = textbox(slide, left + Inches(0.3), top + Inches(0.12), width - Inches(0.6), height - Inches(0.24),
                    anchor=MSO_ANCHOR.MIDDLE)
    para(frame, text, size=size, bold=bold, color=color, first=True, space_after=0, line=1.2)


def notes(slide, text):
    slide.notes_slide.notes_text_frame.text = text


# ------------------------------------------------------------------ 1. титул ----
slide = prs.slides.add_slide(BLANK)
rect(slide, 0, 0, W, H, fill=TEAL_DARK)
rect(slide, 0, 0, Inches(0.16), H, fill=TEAL)
frame = textbox(slide, MARGIN, Inches(1.5), Inches(9.6), Inches(0.5))
para(frame, "BAITEREK HACKATHON · HEALTHCARE CHALLENGE · 2026", size=12.5, bold=True,
     color=TEAL_SOFT, first=True, space_after=0)

frame = textbox(slide, MARGIN, Inches(1.95), Inches(10.4), Inches(2.0))
para(frame, "MEDFLOW\nINTELLIGENCE", size=54, bold=True, color=WHITE, first=True, space_after=0, line=0.95)

frame = textbox(slide, MARGIN, Inches(4.15), Inches(9.4), Inches(1.2))
para(frame, "Операционный автопилот для амбулаторной клиники —\nс человеком в контуре решения.",
     size=20, color=TEAL_SOFT, first=True, space_after=0, line=1.25)

rect(slide, MARGIN, Inches(5.55), Inches(3.6), Inches(0.045), fill=TEAL)
frame = textbox(slide, MARGIN, Inches(5.75), Inches(9.0), Inches(0.9))
para(frame, "17 307 записей · 4 филиала · 24 врача · 6 специальностей\n"
           "Синтетические данные, seed 42 · демо-часы 07.12.2026 11:00 (UTC+5)",
     size=12, color=RGBColor(0x9E, 0xC5, 0xBE), first=True, space_after=0, line=1.3)

frame = textbox(slide, W - Inches(4.3), Inches(5.55), Inches(3.45), Inches(1.1))
para(frame, "«Не ещё один дашборд.\nОтвет на вопрос: что делать сегодня.»", size=12.5, italic=True,
     color=TEAL_SOFT, first=True, space_after=0, line=1.3, align=PP_ALIGN.RIGHT)
notes(slide, "30 секунд: назвать проблему и обещание. Не пересказывать слайд, а сказать одну фразу: "
             "клиника теряет время не из-за дефицита пациентов, а из-за несоответствия расписания реальности.")

# ---------------------------------------------------------------- 2. проблема ----
slide = base_slide(2, "Проблема", "Расписание не соответствует реальности")
table(
    slide,
    [
        ["Что происходит", "Цена для клиники"],
        ["20 % записей не приходят", "Слот простаивает, врач ждёт, пациент не получил помощь"],
        ["915 свободных слотов при листе ожидания", "Пациенты ждут неделями, хотя окно есть сегодня"],
        ["Утилизация врачей 61 %", "Простой оплачивается, выручка не растёт"],
        ["Данные есть, решений нет", "Координатор вручную сверяет таблицы и звонит «на удачу»"],
    ],
    col_widths=[42, 58],
    font=14,
    row_height=Inches(0.5),
)
callout(slide, "BI показывает прошлое · CRM не знает про смены и кабинеты · "
               "«прогнозы» без объяснения не внедряются",
        top=Inches(4.85), height=Inches(0.75), fill=RGBColor(0xFD, 0xF3, 0xE7), color=AMBER)
frame = textbox(slide, MARGIN, Inches(5.85), CONTENT_W, Inches(0.9))
para(frame, "Проблема не в отсутствии данных, а в отсутствии решения, которому можно доверять "
            "и которое можно проверить.", size=15, color=MUTED, first=True, space_after=0, line=1.25)
notes(slide, "Подчеркнуть: цифры взяты из демо-датасета и пересчитываются на экране — это не оценка «на глаз».")

# ----------------------------------------------------------------- 3. решение ----
slide = base_slide(3, "Решение", "Три шага — каждый проверяемый")
steps = [
    ("1. Понять", "KPI из БД (числитель, знаменатель, период) · объяснимый риск неявки · "
                  "7-дневный прогноз спроса с WAPE"),
    ("2. Предложить", "Движок ищет пары «заявка ↔ слот», проверяя 9 ограничений расписания; "
                      "ранжирование FIFO, без чувствительных признаков"),
    ("3. Подтвердить", "Решение принимает человек · до подтверждения в БД ничего не меняется · "
                       "каждое действие — в неизменяемом аудите"),
]
top = Inches(2.15)
for idx, (head, body) in enumerate(steps):
    y = top + idx * Inches(1.34)
    rect(slide, MARGIN, y, CONTENT_W, Inches(1.2), fill=WHITE, line=LINE, radius=True)
    rect(slide, MARGIN, y, Inches(0.06), Inches(1.2), fill=TEAL)
    frame = textbox(slide, MARGIN + Inches(0.3), y + Inches(0.18), Inches(2.5), Inches(0.9))
    para(frame, head, size=18, bold=True, color=TEAL, first=True, space_after=0)
    frame = textbox(slide, MARGIN + Inches(2.85), y + Inches(0.16), CONTENT_W - Inches(3.2), Inches(0.95),
                    anchor=MSO_ANCHOR.MIDDLE)
    para(frame, body, size=14.5, color=INK, first=True, space_after=0, line=1.2)

callout(slide, "Гарантия: предложение физически исполнимо (врач · кабинет · смена · пациент) "
               "и обратимо до нажатия кнопки", top=Inches(6.18), height=Inches(0.6), size=13.5, bold=True)
notes(slide, "Смысл слайда: отличие не в модели, а в контуре решения и гарантиях.")

# ------------------------------------------------------------------- 4. демо ----
slide = base_slide(4, "Демо", "Что видит координатор")
stat_cards(
    slide,
    [
        ("1 185", "записей на 30 дней", "из 17 307 в базе"),
        ("159", "записей с высоким риском", "4 350 минут под угрозой"),
        ("14.3 %", "WAPE прогноза спроса", "baseline 48.6 %"),
        ("9 / 9", "ограничений пройдено", "у каждого предложения"),
    ],
    top=Inches(2.3),
)
bullets(
    slide,
    [
        ("Обзор.", "KPI с формулой и периодом, блок «Что делать сегодня», алерты по филиалам"),
        ("Риск записи.", "вероятность, категория, факторы с вкладами, эффект действия (−14.5 п.п.)"),
        ("Прогноз.", "история и прогноз разделены, воскресенье = 0, таблица «факт vs прогноз»"),
        ("Рекомендации.", "чек-лист 9 ограничений, эффект на загрузку, подтверждение с причиной"),
        ("Сценарии, план, отчёт.", "напомнить 60 % → +28 визитов [P10–P90: +22…+34]; план смен находит 338 визитов без окон"),
        ("Навигация.", "⌘K — единый поиск по записям и экранам, рабочие представления фильтров, гид из 6 шагов"),
    ],
    top=Inches(4.0),
    size=13.5,
    gap=7,
)
notes(slide, "Если демо не идёт вживую — показать эти четыре экрана как скриншоты и назвать одну цифру на каждом.")

# -------------------------------------------------------------------- 5. ML ----
slide = base_slide(5, "ML", "Честные метрики, а не «магия»")
table(
    slide,
    [
        ["Прогноз неявки · test, 2 509 записей", "Наша модель", "Baseline"],
        ["PR-AUC (основная метрика)", "0.432", "0.202 константа · 0.247 правило"],
        ["ROC-AUC · Precision / Recall", "0.734 · 0.339 / 0.662", "—"],
        ["Brier · ECE (калибровка)", "0.141 · 0.025", "—"],
        ["GradientBoosting-челленджер", "0.402 (не выбран)", "хуже и не объясним"],
    ],
    left=MARGIN,
    top=Inches(2.2),
    width=Inches(7.55),
    col_widths=[44, 24, 32],
    font=12.5,
    row_height=Inches(0.46),
)
table(
    slide,
    [
        ["Прогноз спроса · backtest 14 дней", "WAPE"],
        ["Сезонный наивный (выбран)", "14.3 %"],
        ["Скользящее среднее (baseline)", "48.6 %"],
        ["Градиентный бустинг", "16.8 %"],
    ],
    left=MARGIN + Inches(7.85),
    top=Inches(2.2),
    width=CONTENT_W - Inches(7.85),
    col_widths=[68, 32],
    font=12,
    row_height=Inches(0.46),
)
callout(slide, "Утечка исключена: строго хронологический сплит (train → validation → test), "
               "запрещены status, outcome_recorded_at, patient_ref; leakage_guard = pass",
        top=Inches(4.75), height=Inches(0.78), size=13)
callout(slide, "Паритет инференса Python ↔ TypeScript: max |Δ| = 9·10⁻¹³ при допуске 1·10⁻⁶ "
               "(200 реальных строк test-сплита)",
        top=Inches(5.65), height=Inches(0.72), size=13,
        fill=RGBColor(0xEC, 0xF7, 0xEF), color=RGBColor(0x14, 0x5A, 0x32))
notes(slide, "Ключ: мы сами показываем baseline и челленджер, а также свою ошибку на бэктесте. "
             "Порог 0.18 выбран на validation, на тесте не подбирался.")

# ------------------------------------------------------- 6. движок и FIFO ----
slide = base_slide(6, "Движок слотов", "Исполнимость и справедливость")
frame = textbox(slide, MARGIN, Inches(2.15), Inches(6.6), Inches(0.4))
para(frame, "9 проверок каждой пары", size=15, bold=True, color=TEAL, first=True, space_after=6)
checks = [
    "слот свободен", "слот в будущем", "специальность", "филиал",
    "длительность ≥", "внутри смены", "врач свободен", "кабинет свободен", "пациент свободен",
]
for idx, item in enumerate(checks):
    col, row = idx % 3, idx // 3
    x = MARGIN + col * Inches(2.25)
    y = Inches(2.55) + row * Inches(0.52)
    rect(slide, x, y, Inches(2.05), Inches(0.42), fill=WHITE, line=LINE, radius=True)
    frame = textbox(slide, x + Inches(0.14), y + Inches(0.03), Inches(1.8), Inches(0.36),
                    anchor=MSO_ANCHOR.MIDDLE)
    para(frame, f"✓ {item}", size=10.5, color=INK, first=True, space_after=0)

rect(slide, MARGIN + Inches(7.0), Inches(2.15), CONTENT_W - Inches(7.0), Inches(2.6),
     fill=WHITE, line=LINE, radius=True)
frame = textbox(slide, MARGIN + Inches(7.25), Inches(2.32), CONTENT_W - Inches(7.5), Inches(2.3))
para(frame, "Скоринг: прозрачный, детерминированный", size=14, bold=True, color=TEAL, first=True, space_after=6)
for label, weight in [
    ("FIFO — время ожидания", "0.45"),
    ("Совпадение окна «утро/день»", "0.25"),
    ("Срочность из направления", "0.02–0.10"),
    ("Предпочтение врача", "0.05–0.10"),
    ("Близость слота", "0.10"),
]:
    para(frame, f"{label}  —  {weight}", size=11.5, color=INK, space_after=2)

frame = textbox(slide, MARGIN, Inches(4.25), Inches(6.6), Inches(1.5))
para(frame, "Порядок работы", size=13, bold=True, color=TEAL, first=True, space_after=5)
para(frame, "1. Заявки листа ожидания сортируются FIFO (кто ждёт дольше).", size=11.5, color=INK, space_after=3)
para(frame, "2. Для каждой берётся первый полностью допустимый слот с лучшим score.", size=11.5, color=INK, space_after=3)
para(frame, "3. Выбранный слот изымается из пула — одна пара не может достаться двум заявкам.", size=11.5, color=INK, space_after=3)
para(frame, "Интервалы полуоткрытые: 12:00–12:20 и 12:20–12:40 не конфликтуют.", size=11, italic=True, color=MUTED, space_after=0)

callout(slide, "Никаких чувствительных признаков: пола, возраста, диагноза, платёжеспособности "
               "в скоринге нет — подмена patient_ref не меняет score (тест)",
        top=Inches(5.05), width=CONTENT_W - Inches(7.0), left=MARGIN + Inches(7.0),
        height=Inches(0.95), size=12)
callout(slide, "Паритет спецификации: независимая Python-реализация совпадает с продакшен-движком "
               "на 35 контрольных парах, max |Δscore| = 0",
        top=Inches(6.2), height=Inches(0.72), size=13,
        fill=RGBColor(0xEC, 0xF7, 0xEF), color=RGBColor(0x14, 0x5A, 0x32))
notes(slide, "Отметить: 6 ограничений из ТЗ + 3 защитных (конфликты). Справедливость — FIFO, "
             "а не «удобные» пациенты.")

# ------------------------------------------------------ 7. человек в контуре ----
slide = base_slide(7, "Человек в контуре", "Почему этому можно доверять")
flow = [
    ("Предложение", "БД не меняется"),
    ("Чек-лист", "9 ограничений ✓"),
    ("Причина", "справочник кодов"),
    ("Подтверждение", "транзакция + аудит"),
]
width = (CONTENT_W - Inches(0.45) * 3) / 4
for idx, (head, sub) in enumerate(flow):
    x = MARGIN + idx * (width + Inches(0.45))
    fill = TEAL if idx == 3 else WHITE
    color = WHITE if idx == 3 else INK
    rect(slide, x, Inches(2.2), width, Inches(1.15), fill=fill, line=None if idx == 3 else LINE, radius=True)
    frame = textbox(slide, x + Inches(0.18), Inches(2.38), width - Inches(0.36), Inches(0.85))
    para(frame, head, size=14.5, bold=True, color=color, first=True, space_after=2)
    para(frame, sub, size=10.5, color=TEAL_SOFT if idx == 3 else MUTED, space_after=0)
    if idx < 3:
        arrow = textbox(slide, x + width - Inches(0.02), Inches(2.6), Inches(0.5), Inches(0.4))
        para(arrow, "→", size=18, bold=True, color=TEAL, first=True, space_after=0)

bullets(
    slide,
    [
        ("До подтверждения — 0 изменений", "проверяется тестом AT-08 (число записей и свободных слотов)"),
        ("После — одна транзакция", "запись + слот + заявка + событие аудита; при гонке повторная проверка → 409"),
        ("Аудит append-only", "роль, причина, объект, снимок контекста; в API нет update/delete"),
        ("RBAC на мутациях", "технический администратор не может подтвердить решение (403)"),
        ("Деградация вместо выдумки", "ML выключен → «Прогноз недоступен», вероятности = null (AT-10)"),
    ],
    top=Inches(3.75),
    size=14.5,
    gap=9,
)
notes(slide, "Это главный слайд для вопросов «а если модель ошибётся» и «кто отвечает за решение».")

# ---------------------------------------------------------- 8. технологии ----
slide = base_slide(8, "Технологии", "Простота, которая держит нагрузку")
table(
    slide,
    [
        ["Слой", "Выбор", "Почему"],
        ["UI", "Next.js 14 (App Router), React 18, Tailwind, Recharts", "один деплой, доступность, русский/казахский"],
        ["API", "Route handlers + zod, OpenAPI 3.1", "строгая валидация, единый конверт, 25 путей"],
        ["Данные", "PostgreSQL / PGlite (WASM)", "настоящий SQL без установки на демо"],
        ["ML", "Python + scikit-learn → JSON-артефакт", "обучение офлайн, инференс в TS < 1 мс"],
        ["Контур", "middleware: request-id, защитные заголовки, лимит мутаций", "429 + Retry-After, чтение не блокируется"],
        ["Тесты", "vitest · pytest · собственный e2e", "64 + 18 + 101 проверка"],
    ],
    col_widths=[13, 42, 45],
    font=13,
    row_height=Inches(0.5),
)
stat_cards(
    slide,
    [
        ("0.13–0.58 с", "дашборд", "цель ≤ 3 с"),
        ("≤ 0.5 с", "API P95", "цель ≤ 1 с"),
        ("≤ 0.45 с", "прогноз и рекомендации", "цель ≤ 10 с"),
        ("< 1 мс", "инференс риска", "27 коэффициентов"),
    ],
    top=Inches(5.35),
    height=Inches(1.35),
)
notes(slide, "Подчеркнуть: 2 vCPU / 3 ГБ — всё измерено в этой среде, а не «на ноутбуке разработчика».")

# ------------------------------------------------------------ 9. внедрение ----
slide = base_slide(9, "Внедрение и эффект", "Путь от пилота до сети")
table(
    slide,
    [
        ["Шаг", "Срок", "Что делаем"],
        ["Пилот в филиале", "2 недели", "подключение МИС (CSV/API), обучение на своих данных, порог под клинику"],
        ["Расширение на сеть", "4–6 недель", "мультифилиальность, роли, SLA, мониторинг дрейфа"],
        ["Промышленная эксплуатация", "2–3 месяца", "PostgreSQL/HA, SSO, WORM-аудит, интеграция с обзвоном"],
    ],
    col_widths=[26, 15, 59],
    font=13,
    row_height=Inches(0.5),
)
callout(slide, "На данных демо: 159 записей высокого риска ≈ 4 350 минут (72 ч 30 мин). Возврат даже 25 % — "
               "~1 090 минут, которые можно отдать листу ожидания без новых смен.",
        top=Inches(4.15), height=Inches(0.8), size=13.5)
callout(slide, "Плюс 915 свободных слотов (353 часа), которые сейчас не предлагаются никому. "
               "Стоимость: один Node-процесс + PostgreSQL, GPU не нужен.",
        top=Inches(5.1), height=Inches(0.8), size=13.5,
        fill=RGBColor(0xEC, 0xF7, 0xEF), color=RGBColor(0x14, 0x5A, 0x32))
frame = textbox(slide, MARGIN, Inches(6.15), CONTENT_W, Inches(0.6))
para(frame, "Эффект указан как оценка на демо-данных, а не как обещание: финальные цифры даёт пилот.",
     size=11.5, italic=True, color=MUTED, first=True, space_after=0)
notes(slide, "Не обещать проценты. Сказать: это верхняя граница потенциала, измеренная на синтетике.")

# ------------------------------------------------- 10. ограничения и финал ----
slide = base_slide(10, "Честность", "Ограничения и следующий шаг", dark=True)
frame = textbox(slide, MARGIN, Inches(2.15), Inches(6.1), Inches(3.25))
para(frame, "Что мы не утверждаем", size=15, bold=True, color=TEAL_SOFT, first=True, space_after=10)
for item in [
    "Модель — статистическая оценка, а не медицинское заключение",
    "Отказ в помощи на её основе недопустим",
    "Горизонт спроса — 7 дней; праздники и кампании не моделируются",
    "Данные синтетические: качество на реальных данных проверит пилот",
    "Эффект обзвона оценён моделью, а не A/B-тестом",
]:
    para(frame, f"—  {item}", size=13.5, color=WHITE, space_after=8, line=1.2)

frame = textbox(slide, MARGIN + Inches(6.5), Inches(2.15), CONTENT_W - Inches(6.5), Inches(3.25))
para(frame, "Что дальше", size=15, bold=True, color=TEAL_SOFT, first=True, space_after=10)
for item in [
    "A/B-тест обзвона и uplift-модель",
    "Иерархический прогноз спроса по филиалам",
    "Материализованные витрины и read-replica",
    "SSO, WORM-аудит, интеграция с телефонией",
]:
    para(frame, f"—  {item}", size=13.5, color=WHITE, space_after=8, line=1.2)

rect(slide, MARGIN, Inches(5.65), CONTENT_W, Inches(0.02), fill=RGBColor(0x2C, 0x5A, 0x55))
frame = textbox(slide, MARGIN, Inches(5.85), CONTENT_W, Inches(1.1))
para(frame, "MEDFLOW не заменяет координатора — он делает его решения быстрыми, "
            "объяснимыми и проверяемыми.", size=19, bold=True, color=WHITE, first=True, space_after=6, line=1.2)
para(frame, "Репозиторий: README · docs/architecture.md · docs/api-contract.md · docs/ml-methodology.md · "
            "docs/demo-script.md", size=10.5, color=RGBColor(0x9E, 0xC5, 0xBE), space_after=0)
notes(slide, "Финал: назвать одну фразу и остановиться. Не пересказывать презентацию.")

prs.core_properties.title = "MEDFLOW INTELLIGENCE — операционный автопилот клиники"
prs.core_properties.author = "Команда MEDFLOW · Baiterek Hackathon 2026"
prs.core_properties.subject = "Smart Outpatient Operations Platform"
prs.core_properties.keywords = "healthcare, operations, ML, no-show, demand forecast, scheduling"

OUT.parent.mkdir(parents=True, exist_ok=True)
prs.save(OUT)
print(f"[pptx] {OUT} · слайдов: {len(prs.slides)} · {OUT.stat().st_size / 1024:.1f} kB")
