.PHONY: build web server run dev test

build: web server

web:
	cd web && npm ci && npm run build

server:
	go build -o bin/sing-the-word ./cmd/server

run: build
	./bin/sing-the-word

# Two terminals: `make dev-server` and `make dev-web`, then open http://localhost:5173
dev-server:
	go run ./cmd/server

dev-web:
	cd web && npm run dev

test:
	go vet ./... && go test ./...
	cd web && npm run typecheck
