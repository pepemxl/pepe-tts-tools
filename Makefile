COMPOSE ?= docker compose

# Run the backend (and `exec` commands) as you, so files it writes under
# LOCAL_DATA/ are owned by your user instead of root.
APP_UID ?= $(shell id -u)
APP_GID ?= $(shell id -g)
export APP_UID APP_GID
AS_USER = --user $(APP_UID):$(APP_GID)

.DEFAULT_GOAL := help

.PHONY: help build up down restart logs ps shell-backend shell-frontend \
        backend-logs frontend-logs clean rebuild health test-synthesize \
        test-synthesize-es dev-backend dev-frontend list-voices download-voice \
        upload-ref list-refs delete-ref test-clone \
        process-assets process-asset list-assets init-local-data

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

test-synthesize: ## Smoke-test piper en_US synthesis (writes /tmp/test.wav)
	curl -fsS -X POST http://localhost:10001/api/synthesize \
		-H 'Content-Type: application/json' \
		-d '{"text":"Hello from make.","engine":"piper","voice":"en_US-amy-medium","format":"wav","rate":175,"pitch":50,"volume":100,"ssml":false,"annotations":[]}' \
		-o /tmp/test.wav
	@echo "Wrote /tmp/test.wav ($$(stat -c%s /tmp/test.wav) bytes)"

test-synthesize-es: ## Smoke-test piper es_MX synthesis (writes /tmp/test-es.wav)
	curl -fsS -X POST http://localhost:10001/api/synthesize \
		-H 'Content-Type: application/json' \
		-d '{"text":"Hola, esto es una prueba en español mexicano.","engine":"piper","voice":"es_MX-ald-medium","format":"wav","rate":175,"pitch":50,"volume":100,"ssml":false,"annotations":[]}' \
		-o /tmp/test-es.wav
	@echo "Wrote /tmp/test-es.wav ($$(stat -c%s /tmp/test-es.wav) bytes)"

list-voices: ## List all available voices (both engines)
	curl -fsS http://localhost:10001/api/voices | python3 -m json.tool

download-voice: ## Download a Piper voice into the running backend container. Usage: make download-voice VOICE=es/es_AR/daniela/high
	@test -n "$(VOICE)" || (echo "usage: make download-voice VOICE=<lang>/<lang_country>/<voice>/<quality>"; exit 2)
	$(COMPOSE) exec backend /app/scripts/download_voice.sh $(VOICE)
	$(COMPOSE) restart backend

upload-ref: ## Upload a reference voice clip for XTTS. Usage: make upload-ref NAME=my-voice FILE=sample.wav
	@test -n "$(NAME)" -a -n "$(FILE)" || (echo "usage: make upload-ref NAME=<slug> FILE=<path>"; exit 2)
	curl -fsS -F name=$(NAME) -F file=@$(FILE) http://localhost:10001/api/voice-refs && echo

list-refs: ## List uploaded XTTS reference clips
	curl -fsS http://localhost:10001/api/voice-refs | python3 -m json.tool

delete-ref: ## Delete a reference clip. Usage: make delete-ref NAME=my-voice
	@test -n "$(NAME)" || (echo "usage: make delete-ref NAME=<slug>"; exit 2)
	curl -fsS -X DELETE http://localhost:10001/api/voice-refs/$(NAME) && echo

test-clone: ## Smoke-test XTTS cloning. Usage: make test-clone NAME=my-voice
	@test -n "$(NAME)" || (echo "usage: make test-clone NAME=<slug>"; exit 2)
	curl -fsS -X POST http://localhost:10001/api/synthesize \
		-H 'Content-Type: application/json' \
		-d '{"text":"Hola, esta es una prueba de clonación de voz.","engine":"coqui","voice":"$(NAME)","language":"es","format":"wav","rate":175,"pitch":50,"volume":100,"ssml":false,"annotations":[]}' \
		-o /tmp/test-clone.wav
	@echo "Wrote /tmp/test-clone.wav ($$(stat -c%s /tmp/test-clone.wav) bytes)"

init-local-data: ## Create LOCAL_DATA/{assets,output/assets} and copy example assets
	mkdir -p LOCAL_DATA/assets LOCAL_DATA/output/assets
	cp -n examples/spanish-words.json LOCAL_DATA/assets/ 2>/dev/null || true
	cp -n examples/spanish-dict.csv  LOCAL_DATA/assets/ 2>/dev/null || true
	@echo "LOCAL_DATA/assets/ is ready. Drop your .json/.csv files in there and run 'make process-assets'."

list-assets: ## List asset files visible to the batch processor
	curl -fsS http://localhost:10001/api/batch/assets | python3 -m json.tool

process-assets: ## Process every asset file under LOCAL_DATA/assets
	$(COMPOSE) exec $(AS_USER) backend python -m app.batch

process-asset: ## Process a single asset. Usage: make process-asset NAME=spanish-words.json
	@test -n "$(NAME)" || (echo "usage: make process-asset NAME=<filename-under-LOCAL_DATA/assets>"; exit 2)
	$(COMPOSE) exec $(AS_USER) backend python -m app.batch $(NAME)

dev-backend: ## Run backend locally without Docker (needs espeak-ng + ffmpeg + piper voices)
	cd backend && VOICES_DIR=./voices uvicorn app.main:app --reload --host 0.0.0.0 --port 10001

dev-frontend: ## Run frontend locally without Docker
	cd frontend && VITE_API_URL=http://localhost:10001 npm run dev -- --port 10002

clean: ## Stop and remove containers, networks, and images for this project
	$(COMPOSE) down --rmi local --volumes --remove-orphans
