.PHONY: build web server run dev-server dev-web test a11y e2e lint lint-go docker-up docker-down docker-logs

build: web server

web:
	cd web && npm ci && npm run build

server:
	go build -trimpath -o bin/penguin-karaoke ./cmd/server

run: build
	./bin/penguin-karaoke

# Two terminals: `make dev-server` and `make dev-web`, then open http://localhost:5173
dev-server:
	go run ./cmd/server

dev-web:
	cd web && npm run dev

test:
	go vet ./cmd/... ./internal/... && go test ./cmd/... ./internal/...
	cd web && npm run check

# Plays through every game state in Chrome and runs axe-core (WCAG 2.2 AA).
a11y:
	cd web && npm run build && npm run a11y

lint:
	cd web && npm run lint

lint-go:
	golangci-lint run ./...

# Docker Compose: the game plus a Tailscale container (see compose.yaml).
docker-up:
	docker compose up -d --build

docker-down:
	docker compose down

docker-logs:
	docker compose logs -f

# Four simulated players play a room against a stand-in judge.
e2e:
	cd web && npm run build && npm run e2e && npm run e2e:pwa
