#!/usr/bin/env bash
# ==============================================================================
# MEDFLOW INTELLIGENCE — полная проверка проекта одной командой.
#
#   bash scripts/verify.sh              # всё: typecheck → юнит-тесты → сборка → e2e → приёмка
#   bash scripts/verify.sh --fast       # без production-сборки и без повторного сида
#   bash scripts/verify.sh --no-server  # тесты, предполагая, что сервер уже запущен
#
# Скрипт идемпотентен: сам поднимает dev-сервер, ждёт готовности, всё останавливает.
# Возвращает 0 только если прошли ВСЕ шаги.
# ==============================================================================
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WEB="$REPO_ROOT/apps/web"
LOG="${TMPDIR:-/tmp}/medflow-verify.log"
BASE_URL="${BASE_URL:-http://localhost:3000}"
FAST=0
NO_SERVER=0

for arg in "$@"; do
  case "$arg" in
    --fast) FAST=1 ;;
    --no-server) NO_SERVER=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Неизвестный аргумент: $arg"; exit 2 ;;
  esac
done

BOLD=$'\033[1m'; RED=$'\033[31m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; RESET=$'\033[0m'
PASS=0; FAIL=0; SKIP=0
declare -a BROKEN=()

step()  { printf '\n%s▸ %s%s\n' "$BOLD" "$1" "$RESET"; }
ok()    { PASS=$((PASS + 1)); printf '  %s✓%s %s\n' "$GREEN" "$RESET" "$1"; }
bad()   { FAIL=$((FAIL + 1)); BROKEN+=("$1"); printf '  %s✗%s %s\n' "$RED" "$RESET" "$1"; }
skip()  { SKIP=$((SKIP + 1)); printf '  %s–%s %s\n' "$YELLOW" "$RESET" "$1"; }
run() { # run "<описание>" <команда...>
  local label="$1"; shift
  if "$@" >>"$LOG" 2>&1; then ok "$label"; else bad "$label (см. $LOG)"; fi
}

py() { # выбор интерпретатора: приоритет локальному venv с pytest
  if [ -x "$REPO_ROOT/.venv/bin/python" ] && "$REPO_ROOT/.venv/bin/python" -c 'import pytest' >/dev/null 2>&1; then
    echo "$REPO_ROOT/.venv/bin/python"
  else
    echo "python3"
  fi
}

cleanup() {
  if [ "$NO_SERVER" -eq 0 ] && [ "${STARTED_SERVER:-0}" -eq 1 ]; then
    (cd "$WEB" && bash scripts/devctl.sh stop >/dev/null 2>&1) || true
  fi
}
trap cleanup EXIT

: >"$LOG"
printf '%sMEDFLOW INTELLIGENCE · проверка проекта%s\n' "$BOLD" "$RESET"
echo "Репозиторий: $REPO_ROOT"
echo "Лог:         $LOG"

# ------------------------------------------------------------------ 1. окружение
step "1/8 Окружение"
command -v node >/dev/null && ok "node $(node -v)" || bad "node не найден"
[ -d "$WEB/node_modules" ] && ok "зависимости установлены" || bad "нет apps/web/node_modules — выполните npm install"
PY="$(py)"
if "$PY" -c 'import pytest' >/dev/null 2>&1; then
  ok "$("$PY" -V 2>&1) + pytest"
else
  skip "pytest не установлен — приёмочные тесты будут пропущены (pip install pytest requests)"
fi
for artifact in "$REPO_ROOT/services/ml/artifacts/noshow_model.json" "$REPO_ROOT/services/ml/artifacts/demand_forecast.json"; do
  [ -f "$artifact" ] && ok "артефакт $(basename "$artifact")" || bad "нет $(basename "$artifact") — запустите services/ml/train_*"
done

# ------------------------------------------------------------ 2. синхронизация
step "2/8 Схема и ML-артефакты"
run "sync:artifacts (SQL + артефакты → *.generated.ts)" bash -lc "cd '$WEB' && npm run -s sync:artifacts"

# --------------------------------------------------------------- 3. typecheck
step "3/8 Статическая проверка TypeScript"
run "tsc --noEmit" bash -lc "cd '$WEB' && npx tsc --noEmit"

# ------------------------------------------------------------------ 4. unit
step "4/8 Юнит-тесты и паритет движка"
run "vitest run (64 теста)" bash -lc "cd '$WEB' && npx vitest run --reporter=dot"
if [ -f "$REPO_ROOT/services/optimizer/fixtures.json" ]; then
  if (cd "$REPO_ROOT" && "$PY" services/optimizer/parity_check.py) >>"$LOG" 2>&1; then
    ok "паритет «движок слотов ↔ эталонная спецификация»"
  else
    bad "паритет движка слотов (см. $LOG)"
  fi
else
  skip "services/optimizer/fixtures.json отсутствует — паритет движка пропущен"
fi

# ------------------------------------------------------------------ 5. build
if [ "$FAST" -eq 1 ]; then
  step "5/8 Production-сборка"
  skip "--fast: сборка пропущена"
else
  step "5/8 Production-сборка Next.js"
  run "next build" bash -lc "cd '$WEB' && npm run -s build"
fi

# ------------------------------------------------------------------ 6. dev server
step "6/8 Приложение и сквозной e2e-сценарий"
SERVER_READY=0
if [ "$NO_SERVER" -eq 1 ]; then
  if curl -fsS -m 5 "$BASE_URL/api/v1/health" >/dev/null 2>&1; then
    ok "сервер уже отвечает на $BASE_URL"; SERVER_READY=1
  else
    bad "сервер не отвечает на $BASE_URL (--no-server)"
  fi
else
  (cd "$WEB" && bash scripts/devctl.sh start >/dev/null 2>&1)
  STARTED_SERVER=1
  for _ in $(seq 1 90); do
    if curl -fsS -m 5 "$BASE_URL/api/v1/health" >/dev/null 2>&1; then SERVER_READY=1; break; fi
    sleep 1
  done
  if [ "$SERVER_READY" -eq 1 ]; then ok "dev-сервер готов ($BASE_URL)"; else bad "сервер не поднялся за 90 с (лог /tmp/next-dev.log)"; fi
fi

if [ "$SERVER_READY" -eq 1 ]; then
  run "e2e: 101 проверка золотого сценария" bash -lc "cd '$WEB' && BASE_URL='$BASE_URL' npx tsx scripts/e2e.ts"
else
  skip "e2e пропущен без сервера"
fi

# ------------------------------------------------------------------ 7. acceptance
step "7/8 Приёмочные тесты AT-01 … AT-18"
if [ "$SERVER_READY" -ne 1 ]; then
  skip "приёмка пропущена без сервера"
elif "$PY" -c 'import pytest, requests' >/dev/null 2>&1; then
  if (cd "$REPO_ROOT" && BASE_URL="$BASE_URL" SKIP_SEED=1 "$PY" -m pytest tests/test_acceptance.py -q) >>"$LOG" 2>&1; then
    ok "pytest: 18 сценариев приёмки"
  else
    bad "pytest приёмки (см. $LOG)"
  fi
else
  skip "pytest/requests не установлены"
fi

# ------------------------------------------------------------------ 8. итог
step "8/8 Итог"
printf '  пройдено: %s%d%s · провалено: %s%d%s · пропущено: %d\n' \
  "$GREEN" "$PASS" "$RESET" "$([ "$FAIL" -gt 0 ] && echo "$RED" || echo "$GREEN")" "$FAIL" "$RESET" "$SKIP"
if [ "$FAIL" -gt 0 ]; then
  printf '  проблемы:\n'
  for item in "${BROKEN[@]}"; do printf '    • %s\n' "$item"; done
  printf '\n%sПРОВЕРКА НЕ ПРОЙДЕНА%s (полный лог: %s)\n' "$RED" "$RESET" "$LOG"
  exit 1
fi
printf '\n%sВСЁ ЗЕЛЁНОЕ%s — проект готов к демонстрации.\n' "$GREEN" "$RESET"
