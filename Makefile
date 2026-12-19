VERSION ?= 0.1.0-dev
COMMIT := $(shell git rev-parse --short HEAD 2>/dev/null || echo none)
BUILD_DATE := $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
LDFLAGS := -s -w -X bayan/internal/version.Version=$(VERSION) -X bayan/internal/version.Commit=$(COMMIT) -X bayan/internal/version.BuildDate=$(BUILD_DATE)

FRONTEND_DIST := frontend/dist/bayan/browser
EMBED_DIST := backend/internal/web/dist

.PHONY: dev-backend dev-frontend dev-desktop dev-docs build-frontend build build-desktop build-docs build-all test test-integration clean

dev-backend:
	cd backend && go run ./cmd/bayan --mode=local --addr=127.0.0.1:8080

dev-frontend:
	cd frontend && npm start

dev-desktop:
	cd desktop && wails dev

dev-docs:
	cd docs && npm run docs:dev

build-frontend:
	cd frontend && npm run build
	find $(EMBED_DIST) -mindepth 1 ! -name '.gitkeep' -delete
	cp -R $(FRONTEND_DIST)/. $(EMBED_DIST)/

build: build-frontend
	mkdir -p bin
	cd backend && CGO_ENABLED=0 go build -trimpath -ldflags="$(LDFLAGS)" -o ../bin/bayan ./cmd/bayan

build-desktop: build-frontend
	cd desktop && wails build -s -skipbindings -ldflags="$(LDFLAGS)"

build-docs:
	cd docs && npm run docs:build

build-all: build-frontend
	mkdir -p bin
	cd backend && CGO_ENABLED=0 GOOS=linux   GOARCH=amd64 go build -trimpath -ldflags="$(LDFLAGS)" -o ../bin/bayan-linux-amd64 ./cmd/bayan
	cd backend && CGO_ENABLED=0 GOOS=linux   GOARCH=arm64 go build -trimpath -ldflags="$(LDFLAGS)" -o ../bin/bayan-linux-arm64 ./cmd/bayan
	cd backend && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="$(LDFLAGS)" -o ../bin/bayan-windows-amd64.exe ./cmd/bayan
	cd backend && CGO_ENABLED=0 GOOS=darwin  GOARCH=arm64 go build -trimpath -ldflags="$(LDFLAGS)" -o ../bin/bayan-darwin-arm64 ./cmd/bayan
	cd backend && CGO_ENABLED=0 GOOS=darwin  GOARCH=amd64 go build -trimpath -ldflags="$(LDFLAGS)" -o ../bin/bayan-darwin-amd64 ./cmd/bayan

test:
	cd backend && go test -v ./...
	cd frontend && npm run build

test-integration:
	cd backend && go test -tags=integration -race -v ./internal/db/mysql/...

clean:
	rm -rf bin
	find $(EMBED_DIST) -mindepth 1 ! -name '.gitkeep' -delete
