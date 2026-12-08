#!/usr/bin/env bash
# Dev server helper.
#
# `pkill -f "next dev"` is dangerous here: the pattern matches the shell that launches it
# (the whole command line contains "next dev"), so the agent's own command gets killed.
# This script resolves the PID that listens on :3000 instead.
#
# PGlite is a single-process embedded Postgres: two processes must never open `.pgdata`
# at the same time. That is why `recover` exists and why CLI scripts refuse to run while
# the dev server is up.

set -euo pipefail

PORT="${PORT:-3000}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG="${LOG:-/tmp/next-dev.log}"

port_is_open() {
  (exec 3<>"/dev/tcp/127.0.0.1/${PORT}") 2>/dev/null
}

# Resolves the PID that listens on :PORT. `ss -p` shows no PIDs in some sandboxes (no
# CAP_NET_ADMIN / hidepid), which used to make `stop` report "nothing listening" while the
# server kept running — and then `npm run seed` correctly refused to touch the busy database.
# Fallbacks: lsof → fuser → the Next.js server process itself.
pid_on_port() {
  local pid=""
  pid="$(ss -ltnp 2>/dev/null | grep -E "[:.]${PORT}[[:space:]]" | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true)"
  if [ -z "${pid}" ] && command -v lsof >/dev/null 2>&1; then
    pid="$(lsof -ti "tcp:${PORT}" -sTCP:LISTEN 2>/dev/null | head -1 || true)"
  fi
  if [ -z "${pid}" ] && command -v fuser >/dev/null 2>&1; then
    pid="$(fuser "${PORT}/tcp" 2>/dev/null | tr -s ' ' '\n' | grep -E '^[0-9]+$' | head -1 || true)"
  fi
  if [ -z "${pid}" ] && port_is_open; then
    # "[n]ext-server" cannot match its own command line, so the shell running this never matches itself.
    pid="$(pgrep -f '[n]ext-server' | head -1 || true)"
  fi
  echo "${pid}"
}

stop() {
  local pid
  pid="$(pid_on_port)"
  if [ -n "${pid}" ]; then
    kill "${pid}" 2>/dev/null || true
    for _ in $(seq 1 20); do
      [ -z "$(pid_on_port)" ] && break
      sleep 0.25
    done
    pid="$(pid_on_port)"
    [ -n "${pid}" ] && kill -9 "${pid}" 2>/dev/null || true
    echo "[devctl] stopped pid ${pid:-?} on :${PORT}"
  else
    echo "[devctl] nothing listening on :${PORT}"
  fi
}

start() {
  if [ -n "$(pid_on_port)" ]; then
    echo "[devctl] already running on :${PORT}"
    return 0
  fi
  cd "${ROOT}/../.." >/dev/null 2>&1 || true
  cd "${ROOT}"
  nohup npm run dev >"${LOG}" 2>&1 &
  echo "[devctl] starting dev server, log: ${LOG}"
}

wait_ready() {
  for _ in $(seq 1 60); do
    if curl -sf -m 5 "http://localhost:${PORT}/api/v1/health" >/dev/null 2>&1; then
      echo "[devctl] ready"
      return 0
    fi
    sleep 1
  done
  echo "[devctl] timed out waiting for the server" >&2
  tail -20 "${LOG}" >&2 || true
  return 1
}

# Восстановление после повреждения встроенной БД. Данные детерминированы (seed=42),
# поэтому удаление `.pgdata` ничего не теряет: при первом запросе база засеется заново.
recover() {
  stop
  rm -rf "${ROOT}/.pgdata"
  echo "[devctl] .pgdata удалён — база будет создана и засеяна заново"
  start
  wait_ready
}

case "${1:-}" in
  stop) stop ;;
  start) start && wait_ready ;;
  restart) stop; start; wait_ready ;;
  recover) recover ;;
  status) echo "pid: $(pid_on_port)" ;;
  *)
    echo "usage: $0 {start|stop|restart|recover|status}" >&2
    exit 2
    ;;
esac
