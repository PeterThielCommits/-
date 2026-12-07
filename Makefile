# MEDFLOW INTELLIGENCE — короткие команды для жюри и для разработки.
# Всё, что здесь есть, — обёртки над npm-скриптами приложения.

SHELL := /bin/bash
WEB   := apps/web
PY    ?= $(shell [ -x .venv/bin/python ] && echo .venv/bin/python || echo python3)

.DEFAULT_GOAL := help
.PHONY: help install setup data sync seed dev build start stop test unit e2e acceptance verify clean

help: ## Показать список команд
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  \033[1m%-12s\033[0m %s\n", $$1, $$2}'

install: ## Установить зависимости (Node + Python)
	cd $(WEB) && npm install
	$(PY) -m pip install -r services/ml/requirements.txt pytest requests

setup: install data sync seed ## Полная первичная настройка с нуля
	@echo "Готово. Запустите: make dev"

data: ## Сгенерировать синтетический датасет (seed=42)
	cd $(WEB) && npm run generate:data

sync: ## Собрать SQL-схему и ML-артефакты в TypeScript
	cd $(WEB) && npm run sync:artifacts

seed: ## Загрузить датасет в БД (идемпотентно)
	cd $(WEB) && npm run seed

dev: ## Запустить приложение (http://localhost:3000)
	cd $(WEB) && npm run dev

build: ## Production-сборка
	cd $(WEB) && npm run build

start: ## Production-запуск после build
	cd $(WEB) && npm run start

stop: ## Остановить dev-сервер
	cd $(WEB) && bash scripts/devctl.sh stop

test: unit e2e acceptance ## Все тесты (нужен запущенный сервер для e2e/acceptance)

unit: ## 33 юнит-теста
	cd $(WEB) && npx vitest run

e2e: ## Сквозной HTTP-сценарий (53 проверки)
	cd $(WEB) && npx tsx scripts/e2e.ts

acceptance: ## Приёмочные тесты AT-01…AT-12 (pytest)
	$(PY) -m pytest tests/test_acceptance.py -v

verify: ## Полная проверка проекта одной командой
	bash scripts/verify.sh

clean: ## Удалить артефакты сборки и данные БД (данные восстанавливаются сидом)
	rm -rf $(WEB)/.next $(WEB)/.pgdata*
