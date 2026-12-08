"""Эталонная спецификация движка подбора слотов (Python).

Это независимая реализация правил, которые в продукте выполняет
`apps/web/src/core/optimizer.ts`. Смысл: спецификация ограничений и скоринга должна быть
читаемой вне TypeScript и проверяемой отдельно — в том числе на ревью у клиники.

Файл содержит ровно две вещи:

1. Девять проверок допуска (шесть жёстких ограничений ТЗ + три защитных).
2. Прозрачный score: FIFO (0.45) + совпадение окна (0.25) + срочность (0.02…0.10)
   + предпочтение врача (0.05…0.10) + близость слота (0.10).

Ни один вход не содержит пола, возраста, диагноза или иной чувствительной характеристики:
типы `Slot`/`WaitlistEntry` физически не позволяют их передать.

`python services/optimizer/parity_check.py` сверяет эту реализацию с фикстурами, снятыми
с продакшен-кода (35 пар: 30 допустимых + контрпримеры).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable

CHECKS: tuple[tuple[str, str], ...] = (
    ("status_free", "Слот свободен"),
    ("in_future", "Слот в будущем"),
    ("specialty_match", "Совпадение специальности"),
    ("branch_match", "Совпадение филиала"),
    ("duration_fits", "Длительность слота достаточна"),
    ("within_shift", "Слот внутри смены врача и окна кабинета"),
    ("no_doctor_conflict", "Нет конфликта у врача"),
    ("no_room_conflict", "Нет конфликта по кабинету"),
    ("no_patient_conflict", "У пациента нет записи на это время"),
)

HARD_CONSTRAINTS = {code for code, _ in CHECKS[:6]}


@dataclass(frozen=True)
class Slot:
    slot_id: str
    branch_id: str
    doctor_id: str
    room_id: str
    specialty: str
    start_ms: int
    end_ms: int
    duration_minutes: int
    status: str
    shift_start_ms: int
    shift_end_ms: int
    shift_status: str


@dataclass(frozen=True)
class WaitlistEntry:
    entry_id: str
    patient_ref: str
    branch_id: str
    specialty: str
    required_duration_minutes: int
    created_ms: int
    preferred_window: str
    preferred_doctor_id: str | None
    urgency: str


Interval = tuple[int, int]


def overlaps(a: Interval, b: Interval) -> bool:
    """Полуоткрытые интервалы: касание в точке конфликтом не считается."""
    return a[0] < b[1] and b[0] < a[1]


def any_overlap(interval: Interval, busy: Iterable[Interval]) -> Interval | None:
    for candidate in busy:
        if overlaps(interval, candidate):
            return candidate
    return None


def window_of(start_ms: int, offset_minutes: int = 300) -> str:
    """Локальное окно дня (UTC+5): до 13:00 — утро, иначе день."""
    hour = ((start_ms + offset_minutes * 60_000) // 3_600_000) % 24
    return "morning" if hour < 13 else "afternoon"


def evaluate(
    slot: Slot,
    entry: WaitlistEntry,
    *,
    doctor_busy: Iterable[Interval] = (),
    room_busy: Iterable[Interval] = (),
    patient_busy: Iterable[Interval] = (),
    demo_now_ms: int,
    require_same_branch: bool = True,
) -> dict[str, bool]:
    """Возвращает результат всех девяти проверок. Допуск = все девять True."""
    interval: Interval = (slot.start_ms, slot.end_ms)
    return {
        "status_free": slot.status == "free",
        "in_future": slot.start_ms > demo_now_ms,
        "specialty_match": slot.specialty == entry.specialty,
        "branch_match": (not require_same_branch) or slot.branch_id == entry.branch_id,
        "duration_fits": slot.duration_minutes >= entry.required_duration_minutes,
        "within_shift": (
            slot.shift_status != "blocked"
            and slot.start_ms >= slot.shift_start_ms
            and slot.end_ms <= slot.shift_end_ms
        ),
        "no_doctor_conflict": any_overlap(interval, doctor_busy) is None,
        "no_room_conflict": any_overlap(interval, room_busy) is None,
        "no_patient_conflict": any_overlap(interval, patient_busy) is None,
    }


def waiting_days(entry: WaitlistEntry, demo_now_ms: int) -> int:
    return max(0, (demo_now_ms - entry.created_ms) // 86_400_000)


def score(
    slot: Slot,
    entry: WaitlistEntry,
    demo_now_ms: int,
    wait_days: int,
) -> tuple[float, dict[str, float]]:
    """Прозрачный score ∈ [0,1]; сумма компонентов округляется до 4 знаков."""
    fifo = min(wait_days / 21, 1.0) * 0.45
    window_match = (
        0.25
        if entry.preferred_window == "any" or entry.preferred_window == window_of(slot.start_ms)
        else 0.0
    )
    urgency = {"high": 0.10, "medium": 0.06}.get(entry.urgency, 0.02)
    if entry.preferred_doctor_id:
        doctor = 0.10 if slot.doctor_id == entry.preferred_doctor_id else 0.0
    else:
        doctor = 0.05
    earliest = max(0.0, 1.0 - (slot.start_ms - demo_now_ms) / (7 * 86_400_000)) * 0.10

    components = {
        "waiting_fifo": round(fifo, 4),
        "preferred_window": round(window_match, 4),
        "urgency": round(urgency, 4),
        "preferred_doctor": round(doctor, 4),
        "earliest_slot": round(earliest, 4),
    }
    return round(sum(components.values()), 4), components


def rank_entries(entries: Iterable[WaitlistEntry], demo_now_ms: int) -> list[WaitlistEntry]:
    """FIFO: сначала тот, кто ждёт дольше. Детерминированный тай-брейк по entry_id."""
    return sorted(entries, key=lambda entry: (entry.created_ms, entry.entry_id))
