COMPOSE ?= docker compose

.DEFAULT_GOAL := help

.PHONY: help build up down restart logs ps shell-backend shell-frontend \
        backend-logs frontend-logs clean rebuild health test-synthesize \
        dev-backend dev-frontend

help: ## Show available targets
	@awk 'BEGIN {FS = ":.*##"; printf "Targets:\n"} /^[a-zA-Z_-]+:.*##/ \
		{ printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

build: ## Build both container images
	$(COMPOSE) build

up: ## Start the stack in the background
	$(COMPOSE) up -d
	@echo "Frontend: http://localhost:10002"
	@echo "Backend:  http://localhost:10001/docs"

up-fg: ## Start the stack in the foreground (Ctrl-C to stop)
	$(COMPOSE) up

down: ## Stop and remove containers
	$(COMPOSE) down

restart: ## Restart all services
	$(COMPOSE) restart

rebuild: ## Rebuild images and restart from scratch
	$(COMPOSE) down
	$(COMPOSE) build --no-cache
	$(COMPOSE) up -d

logs: ## Tail logs from all services
	$(COMPOSE) logs -f --tail=100

backend-logs: ## Tail backend logs
	$(COMPOSE) logs -f --tail=100 backend

frontend-logs: ## Tail frontend logs
	$(COMPOSE) logs -f --tail=100 frontend

ps: ## Show running containers
	$(COMPOSE) ps

shell-backend: ## Open a shell in the backend container
	$(COMPOSE) exec backend bash

shell-frontend: ## Open a shell in the frontend container
	$(COMPOSE) exec frontend sh

health: ## Hit the backend health endpoint
	curl -fsS http://localhost:10001/api/health && echo

test-synthesize: ## Smoke-test the synthesize endpoint (writes /tmp/test.wav)
	curl -fsS -X POST http://localhost:10001/api/synthesize \
		-H 'Content-Type: application/json' \
		-d '{"text":"Hello from make.","voice":"en","format":"wav","rate":175,"pitch":50,"volume":100,"ssml":false,"annotations":[]}' \
		-o /tmp/test.wav
	@echo "Wrote /tmp/test.wav ($$(stat -c%s /tmp/test.wav) bytes)"

dev-backend: ## Run backend locally without Docker (needs espeak-ng + ffmpeg installed)
	cd backend && uvicorn app.main:app --reload --host 0.0.0.0 --port 10001

dev-frontend: ## Run frontend locally without Docker
	cd frontend && VITE_API_URL=http://localhost:10001 npm run dev -- --port 10002

clean: ## Stop and remove containers, networks, and images for this project
	$(COMPOSE) down --rmi local --volumes --remove-orphans
