# syntax=docker/dockerfile:1
# Build stages run natively and Go cross-compiles, so building for a Pi on a laptop stays fast.

FROM --platform=$BUILDPLATFORM node:26-trixie-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# Not Alpine: the Go project doesn't support that image. CGO_ENABLED=0 needs no libc anyway.
FROM --platform=$BUILDPLATFORM golang:1.27-trixie AS server
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
COPY web/*.go ./web/
COPY web/src/data/decks.json ./web/src/data/decks.json
COPY --from=web /src/web/dist ./web/dist
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /out/penguin-karaoke ./cmd/server

# Distroless static includes the CA certificates the OpenAI API calls need.
FROM gcr.io/distroless/static-debian13:nonroot
COPY --from=server /out/penguin-karaoke /penguin-karaoke
# Loopback only: the Tailscale container shares this network and is the only way in.
ENV ADDR=127.0.0.1:8080 DB_PATH=/data/karaoke.db
USER nonroot:nonroot
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["/penguin-karaoke", "healthcheck"]
ENTRYPOINT ["/penguin-karaoke"]
