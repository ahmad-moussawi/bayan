VERSION ?= 0.1.0-dev
COMMIT := $(shell git rev-parse --short HEAD 2>/dev/null || echo none)
BUILD_DATE := $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
LDFLAGS := -s -w -X woodb/internal/version.Version=$(VERSION) -X woodb/internal/version.Commit=$(COMMIT) -X woodb/internal/version.BuildDate=$(BUILD_DATE)

FRONTEND_DIST := frontend/dist/woodb/browser
EMBED_DIST := backend/internal/web/dist

.PHONY: dev-backend dev-frontend dev-desktop build-frontend build build-desktop build-all test test-integration clean

dev-backend:
	cd backend && go run ./cmd/woodb --mode=local --addr=127.0.0.1:8080

dev-frontend:
	cd frontend && npm start

dev-desktop:
	cd desktop && wails dev

build-frontend:
	cd frontend && npm run build
	find $(EMBED_DIST) -mindepth 1 ! -name '.gitkeep' -delete
	cp -R $(FRONTEND_DIST)/. $(EMBED_DIST)/

build: build-frontend
	mkdir -p bin
	cd backend && CGO_ENABLED=0 go build -trimpath -ldflags="$(LDFLAGS)" -o ../bin/woodb ./cmd/woodb

build-desktop: build-frontend
	cd desktop && wails build -s -skipbindings -ldflags="$(LDFLAGS)"

build-all: build-frontend
	mkdir -p bin
	cd backend && CGO_ENABLED=0 GOOS=linux   GOARCH=amd64 go build -trimpath -ldflags="$(LDFLAGS)" -o ../bin/woodb-linux-amd64 ./cmd/woodb
	cd backend && CGO_ENABLED=0 GOOS=linux   GOARCH=arm64 go build -trimpath -ldflags="$(LDFLAGS)" -o ../bin/woodb-linux-arm64 ./cmd/woodb
	cd backend && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="$(LDFLAGS)" -o ../bin/woodb-windows-amd64.exe ./cmd/woodb
	cd backend && CGO_ENABLED=0 GOOS=darwin  GOARCH=arm64 go build -trimpath -ldflags="$(LDFLAGS)" -o ../bin/woodb-darwin-arm64 ./cmd/woodb
	cd backend && CGO_ENABLED=0 GOOS=darwin  GOARCH=amd64 go build -trimpath -ldflags="$(LDFLAGS)" -o ../bin/woodb-darwin-amd64 ./cmd/woodb

test:
	cd backend && go test -v ./...
	cd frontend && npm run build

test-integration:
	cd backend && go test -tags=integration -race -v ./internal/db/mysql/...

clean:
	rm -rf bin
	find $(EMBED_DIST) -mindepth 1 ! -name '.gitkeep' -delete
