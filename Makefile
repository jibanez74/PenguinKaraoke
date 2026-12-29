.PHONY: build web server run dev-server dev-web test test-go test-web coverage e2e lint lint-go db-export-words db-reset docker-up docker-down docker-logs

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

test: test-go test-web

test-go:
	go vet ./cmd/... ./internal/... && go test -race ./cmd/... ./internal/...

test-web:
	cd web && npm run check && npm test

coverage:
	go test -coverprofile=coverage.out ./cmd/... ./internal/... && go tool cover -func=coverage.out | tail -1
	cd web && npm run test:coverage

# Full games in Chrome against real Go servers and a fake OpenAI, with axe-core on every screen.
e2e:
	cd web && npm run build && npm run e2e

lint:
	cd web && npm run lint

lint-go:
	golangci-lint run ./...

# Saves the words in the database, with your edits, as the ones a new database starts with.
db-export-words:
	go run ./cmd/server export-words > web/src/data/decks.json.new || { rm -f web/src/data/decks.json.new; exit 1; }
	mv web/src/data/decks.json.new web/src/data/decks.json

# After changing schema.sql. Stop the game first. Keeps the words; stats start again.
db-reset: db-export-words
	go run ./cmd/server retire-db

docker-up:
	docker compose up -d --build

docker-down:
	docker compose down

docker-logs:
	docker compose logs -f
