# syntax=docker/dockerfile:1
# Penguin Karaoke: one static Go binary with the React app built in.
#
#   docker compose up -d --build      (see compose.yaml and the README)
#
# Both build stages run on the machine doing the build; Go then cross-compiles
# for the target, so building for a Raspberry Pi on a laptop stays fast:
#   docker buildx build --platform linux/arm64 -t penguin-karaoke .

# --- 1. The React app (Debian-based Node: native build tools use glibc) ------
FROM --platform=$BUILDPLATFORM node:26-trixie-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# --- 2. The Go server, with the React build compiled in -----------------------
# The Debian-based image is the one the Go project supports; the Alpine variant
# isn't. CGO_ENABLED=0 makes a fully static binary that needs no libc at all.
FROM --platform=$BUILDPLATFORM golang:1.27-trixie AS server
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY go.mod ./
COPY cmd ./cmd
COPY internal ./internal
COPY web/*.go ./web/
COPY web/src/data/decks.json ./web/src/data/decks.json
COPY --from=web /src/web/dist ./web/dist
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /out/penguin-karaoke ./cmd/server

# --- 3. Runtime: just the binary --------------------------------------------
# Distroless static: no shell, no package manager, no libc; CA certificates
# (for the OpenAI API) and a non-root user are included.
FROM gcr.io/distroless/static-debian13:nonroot
COPY --from=server /out/penguin-karaoke /penguin-karaoke
# Loopback: the Tailscale container shares this network and is the only way in.
ENV ADDR=127.0.0.1:8080
USER nonroot:nonroot
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD ["/penguin-karaoke", "healthcheck"]
ENTRYPOINT ["/penguin-karaoke"]
