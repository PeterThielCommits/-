"""Паритет «TypeScript-движок ↔ эталонная спецификация».

Запуск::

    python services/optimizer/parity_check.py

Читает `services/optimizer/fixtures.json` (снят с продакшен-кода скриптом
`apps/web/scripts/export-optimizer-fixtures.ts`), пересчитывает проверки ограничений и score
независимой реализацией из `reference.py` и сравнивает.

Допуски: набор проверок — точное совпадение, score — 1e-9 (обе реализации округляют до 4 знаков,
так что фактическая разница должна быть ровно 0), дни ожидания — точное совпадение.

Возвращает код 1 при любом расхождении, чтобы это можно было включить в CI/`verify.sh`.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from reference import (  # noqa: E402
    Slot,
    WaitlistEntry,
    evaluate,
    score,
    waiting_days,
)

FIXTURES = Path(__file__).parent / "fixtures.json"
SCORE_TOLERANCE = 1e-9


def main() -> int:
    if not FIXTURES.exists():
        print(f"[parity] нет {FIXTURES}; сначала выполните `npx tsx scripts/export-optimizer-fixtures.ts`")
        return 2

    data = json.loads(FIXTURES.read_text(encoding="utf-8"))
    # busy: [doctor_id, room_id, patient_ref, start_ms, end_ms] — компактный формат фикстур.
    busy = data["busy"]
    doctor_busy: dict[str, list[tuple[int, int]]] = {}
    room_busy: dict[str, list[tuple[int, int]]] = {}
    patient_busy: dict[str, list[tuple[int, int]]] = {}
    for doctor_id, room_id, patient_ref, start_ms, end_ms in busy:
        interval = (start_ms, end_ms)
        doctor_busy.setdefault(doctor_id, []).append(interval)
        room_busy.setdefault(room_id, []).append(interval)
        patient_busy.setdefault(patient_ref, []).append(interval)

    mismatches: list[str] = []
    max_score_diff = 0.0

    for index, case in enumerate(data["cases"]):
        payload = case["input"]
        expected = case["expected"]
        slot = Slot(**payload["slot"])
        entry = WaitlistEntry(**payload["entry"])
        demo_now_ms = payload["demo_now_ms"]

        checks = evaluate(
            slot,
            entry,
            doctor_busy=doctor_busy.get(slot.doctor_id, ()),
            room_busy=room_busy.get(slot.room_id, ()),
            patient_busy=patient_busy.get(entry.patient_ref, ()),
            demo_now_ms=demo_now_ms,
        )
        eligible = all(checks.values())
        days = waiting_days(entry, demo_now_ms)
        value, components = score(slot, entry, demo_now_ms, days)
        diff = abs(value - expected["score"])
        max_score_diff = max(max_score_diff, diff)

        if checks != expected["checks"]:
            mismatches.append(f"case {index} ({entry.entry_id}↔{slot.slot_id}): проверки {checks} ≠ {expected['checks']}")
        if eligible != expected["eligible"]:
            mismatches.append(f"case {index}: допуск {eligible} ≠ {expected['eligible']}")
        if diff > SCORE_TOLERANCE:
            mismatches.append(f"case {index}: score {value} ≠ {expected['score']} (Δ={diff:.3e})")
        if days != expected["waiting_days"]:
            mismatches.append(f"case {index}: дни ожидания {days} ≠ {expected['waiting_days']}")
        for key, component in components.items():
            if abs(component - expected["components"][key]) > SCORE_TOLERANCE:
                mismatches.append(f"case {index}: компонент {key} {component} ≠ {expected['components'][key]}")

    total = len(data["cases"])
    eligible_count = sum(1 for case in data["cases"] if case["expected"]["eligible"])
    print(f"[parity] спецификация: {data['spec_version']} · кейсов: {total} (допустимых {eligible_count})")
    print(f"[parity] интервалов занятости: {len(busy)}")
    print(f"[parity] max |Δscore| = {max_score_diff:.3e} (допуск {SCORE_TOLERANCE:.0e})")

    if mismatches:
        print(f"[parity] РАСХОЖДЕНИЙ: {len(mismatches)}")
        for line in mismatches[:15]:
            print("  ✗", line)
        return 1

    print("[parity] OK — TypeScript-движок и эталонная спецификация совпадают")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
